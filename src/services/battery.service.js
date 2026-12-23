import { nowUtcIso } from '../utils/time.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError
} from '../utils/errors.js';

function evaluateCondition(level, operator, threshold) {
  switch (operator) {
    case '>':  return level > threshold;
    case '>=': return level >= threshold;
    case '<':  return level < threshold;
    case '<=': return level <= threshold;
    case '==': return level === threshold;
    default:   return false;
  }
}

function rulesOverlap(ruleA, ruleB) {
  for (let level = 0; level <= 100; level += 1) {
    const a = evaluateCondition(level, ruleA.comparison_operator, ruleA.battery_threshold);
    const b = evaluateCondition(level, ruleB.comparison_operator, ruleB.battery_threshold);
    if (a && b) {
      return level;
    }
  }
  return null;
}

function isFresh(lastReceivedAt, staleTimeoutSeconds, nowMs = Date.now()) {
  if (!lastReceivedAt) {
    return false;
  }
  const ts = new Date(lastReceivedAt).getTime();
  if (Number.isNaN(ts)) {
    return false;
  }
  return nowMs - ts <= staleTimeoutSeconds * 1000;
}

function getFreshnessStatus(lastReceivedAt, staleTimeoutSeconds, nowMs = Date.now()) {
  if (!lastReceivedAt) {
    return 'no_data';
  }
  return isFresh(lastReceivedAt, staleTimeoutSeconds, nowMs) ? 'recent' : 'stale';
}

export function createBatteryService({
  config,
  batteryRepository,
  deviceService,
  logger,
  broadcast = () => {}
}) {
  // In-memory edge-trigger tracking (never persisted, resets cleanly on restart)
  const realMatchedMap = new Map(); // ruleId -> boolean
  const simMatchedMap = new Map();  // ruleId -> boolean
  const ruleEvaluations = new Map(); // ruleId -> evaluation summary
  const staleNotifiedSet = new Set(); // mobile device_id already notified stale

  // Temporary simulator state kept strictly in memory (always disabled on restart)
  const simulator = {
    active: false,
    mode: 'preview', // 'preview' | 'hardware'
    mobile_device_id: 'mobile-001',
    battery_level: 50,
    is_charging: false,
    direction: 'charge', // 'charge' | 'discharge'
    interval_ms: config.battery.simulatorIntervalMs,
    running: false,
    paused: false,
    virtual_switch_state: null, // null | 0 | 1 (Preview Mode only)
    last_evaluated_at: null,
    last_action_summary: null
  };

  let simTimer = null;
  let staleCheckTimer = null;
  let commandInFlight = false;

  function initialize() {
    const defaultTimeoutSeconds = Math.max(1, Math.round(config.battery.staleTimeoutMs / 1000));
    batteryRepository.ensureSettings(defaultTimeoutSeconds, nowUtcIso());

    // Prime realMatchedMap from latest stored battery state WITHOUT firing any hardware commands!
    primeEdgeStatesFromRealDevices();

    // Check freshness transitions every 5 seconds
    staleCheckTimer = setInterval(checkStaleDevices, 5000);
    staleCheckTimer.unref?.();
  }

  function primeEdgeStatesFromRealDevices() {
    realMatchedMap.clear();
    const settings = getSettings();
    const rules = batteryRepository.findAllEnabledRules();
    const nowMs = Date.now();

    for (const rule of rules) {
      const mobile = batteryRepository.findBatteryByDeviceId(rule.mobile_device_id);
      if (mobile && isFresh(mobile.last_received_at, settings.stale_timeout_seconds, nowMs)) {
        realMatchedMap.set(
          rule.id,
          evaluateCondition(mobile.battery_level, rule.comparison_operator, rule.battery_threshold)
        );
      } else {
        realMatchedMap.set(rule.id, false);
      }
    }
  }

  function primeSimulatorEdgeStates() {
    simMatchedMap.clear();
    const rules = batteryRepository.findAllEnabledRules();
    for (const rule of rules) {
      if (rule.mobile_device_id === simulator.mobile_device_id) {
        simMatchedMap.set(
          rule.id,
          evaluateCondition(simulator.battery_level, rule.comparison_operator, rule.battery_threshold)
        );
      } else {
        simMatchedMap.set(rule.id, false);
      }
    }
  }

  function decorateBattery(row) {
    if (!row) return null;
    const settings = getSettings();
    return {
      ...row,
      freshness_status: getFreshnessStatus(row.last_received_at, settings.stale_timeout_seconds)
    };
  }

  function decorateRule(rule) {
    if (!rule) return null;
    const evaluation = ruleEvaluations.get(rule.id) || null;
    return {
      ...rule,
      evaluation
    };
  }

  function getSettings() {
    const existing = batteryRepository.getSettings();
    if (existing) return existing;
    const defaultTimeoutSeconds = Math.max(1, Math.round(config.battery.staleTimeoutMs / 1000));
    return batteryRepository.ensureSettings(defaultTimeoutSeconds, nowUtcIso());
  }

  function listDevices() {
    return batteryRepository.listBatteries().map(decorateBattery);
  }

  function listRules() {
    return batteryRepository.listRules().map(decorateRule);
  }

  function getSimulatorState() {
    return { ...simulator };
  }

  function getSnapshot() {
    return {
      server_time: nowUtcIso(),
      devices: listDevices(),
      rules: listRules(),
      settings: getSettings(),
      simulator: getSimulatorState()
    };
  }

  function checkStaleDevices() {
    const settings = getSettings();
    const nowMs = Date.now();
    const rows = batteryRepository.listBatteries();

    for (const row of rows) {
      const fresh = isFresh(row.last_received_at, settings.stale_timeout_seconds, nowMs);
      if (!fresh && !staleNotifiedSet.has(row.device_id)) {
        staleNotifiedSet.add(row.device_id);
        broadcast('battery_data_stale', {
          device: {
            ...row,
            freshness_status: 'stale'
          }
        });
      } else if (fresh && staleNotifiedSet.has(row.device_id)) {
        staleNotifiedSet.delete(row.device_id);
      }
    }
  }

  function assertNoConflictingRule(candidate, excludeRuleId = null) {
    if (!candidate.enabled) {
      return;
    }
    const siblings = batteryRepository.findRulesByPair(
      candidate.mobileDeviceId,
      candidate.targetDeviceId
    );

    const candidateFormatted = {
      comparison_operator: candidate.comparisonOperator,
      battery_threshold: candidate.batteryThreshold,
      action: candidate.action ? 1 : 0
    };

    for (const other of siblings) {
      if (excludeRuleId !== null && other.id === excludeRuleId) {
        continue;
      }
      if (!other.enabled) {
        continue;
      }
      if (Number(other.action) === candidateFormatted.action) {
        continue;
      }
      const overlapAt = rulesOverlap(candidateFormatted, other);
      if (overlapAt !== null) {
        throw new ConflictError(
          `Rule conflicts with "${other.name}" (${other.comparison_operator} ${other.battery_threshold}% → ${other.action === 1 ? 'ON' : 'OFF'}) at ${overlapAt}%.`,
          'BATTERY_RULE_CONFLICT'
        );
      }
    }
  }

  async function executeHardwareAction(rule, desiredState, sourceLabel) {
    if (commandInFlight) {
      broadcast('battery_automation_failed', {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        source: sourceLabel,
        error: 'Another battery automation command is already in flight'
      });
      return false;
    }

    // Check target ESP32 online
    if (!deviceService.isDeviceOnline(rule.target_device_id)) {
      broadcast('battery_automation_failed', {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        source: sourceLabel,
        error: 'Target ESP32 device is offline (command not queued)'
      });
      return false;
    }

    let device;
    try {
      device = deviceService.getDevice(rule.target_device_id);
    } catch (err) {
      broadcast('battery_automation_failed', {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        source: sourceLabel,
        error: err.message
      });
      return false;
    }

    // Do not send if another switch command is already pending
    if (device.pending_command) {
      broadcast('battery_automation_failed', {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        source: sourceLabel,
        error: 'A switch command is already pending acknowledgement'
      });
      return false;
    }

    // Skip duplicate command when hardware is already in the requested state
    if (Number(device.last_confirmed_state) === desiredState) {
      return false;
    }

    commandInFlight = true;
    try {
      await deviceService.requestSwitchState(rule.target_device_id, desiredState, {
        source: sourceLabel,
        skipActivityLog: true
      });
      return true;
    } catch (err) {
      broadcast('battery_automation_failed', {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        source: sourceLabel,
        error: err.message
      });
      return false;
    } finally {
      commandInFlight = false;
    }
  }

  async function evaluateRulesForReading({
    mobileDeviceId,
    batteryLevel,
    sourceMode, // 'real' | 'sim_preview' | 'sim_hardware'
    isDataFresh = true
  }) {
    const settings = getSettings();
    const rules = batteryRepository.findEnabledRulesForMobile(mobileDeviceId);
    const matchedMap = sourceMode === 'real' ? realMatchedMap : simMatchedMap;
    const nowIso = nowUtcIso();
    const evalResults = [];

    for (const rule of rules) {
      const matched = evaluateCondition(
        batteryLevel,
        rule.comparison_operator,
        rule.battery_threshold
      );
      const previouslyMatched = Boolean(matchedMap.get(rule.id));
      matchedMap.set(rule.id, matched);

      const transitionedToTrue = !previouslyMatched && matched;
      const evalEntry = {
        rule_id: rule.id,
        rule_name: rule.name,
        mobile_device_id: mobileDeviceId,
        target_device_id: rule.target_device_id,
        battery_level: batteryLevel,
        comparison_operator: rule.comparison_operator,
        battery_threshold: rule.battery_threshold,
        action: rule.action,
        matched,
        transitioned: transitionedToTrue,
        source_mode: sourceMode,
        evaluated_at: nowIso,
        triggered: false
      };

      if (settings.enabled && isDataFresh && transitionedToTrue) {
        if (sourceMode === 'sim_preview') {
          simulator.virtual_switch_state = rule.action;
          simulator.last_evaluated_at = nowIso;
          simulator.last_action_summary = `Preview: "${rule.name}" → Switch ${rule.action === 1 ? 'ON' : 'OFF'}`;
          evalEntry.triggered = true;
        } else {
          const triggered = await executeHardwareAction(
            rule,
            rule.action,
            sourceMode === 'sim_hardware' ? 'Battery Simulator' : 'Battery Automation'
          );
          evalEntry.triggered = triggered;
          if (sourceMode === 'sim_hardware') {
            simulator.last_evaluated_at = nowIso;
            simulator.last_action_summary = triggered
              ? `Hardware: "${rule.name}" → Switch ${rule.action === 1 ? 'ON' : 'OFF'}`
              : `Hardware: "${rule.name}" satisfied (no command sent)`;
          }
        }
      }

      ruleEvaluations.set(rule.id, evalEntry);
      evalResults.push(evalEntry);
    }

    // Re-arm disabled or unrelated rules isn't needed; broadcast evaluations
    broadcast('battery_rule_evaluated', {
      mobile_device_id: mobileDeviceId,
      battery_level: batteryLevel,
      source_mode: sourceMode,
      automation_enabled: settings.enabled,
      evaluations: evalResults
    });

    if (sourceMode === 'sim_preview' || sourceMode === 'sim_hardware') {
      simulator.last_evaluated_at = nowIso;
      broadcast('battery_simulator_updated', { simulator: getSimulatorState() });
    }

    return evalResults;
  }

  // ---- Real Mobile Battery Update (MacroDroid) ----
  async function ingestBatteryUpdate({ device_id, device_name, battery_level, is_charging }) {
    const nowIso = nowUtcIso();
    const record = batteryRepository.upsertBattery({
      deviceId: device_id,
      deviceName: device_name || device_id,
      batteryLevel: battery_level,
      isCharging: is_charging,
      lastReceivedAt: nowIso,
      nowIso
    });

    staleNotifiedSet.delete(device_id);
    const decorated = decorateBattery(record);

    broadcast('battery_updated', { device: decorated });

    // When simulator mode is active, keep real mobile data stored separately
    // without interfering with simulator rule evaluation.
    if (!simulator.active) {
      await evaluateRulesForReading({
        mobileDeviceId: device_id,
        batteryLevel: battery_level,
        sourceMode: 'real',
        isDataFresh: true
      });
    }

    return decorated;
  }

  // ---- Rule CRUD ----
  function createRule(input) {
    // Ensure target ESP32 device exists
    deviceService.getDevice(input.target_device_id);

    assertNoConflictingRule({
      mobileDeviceId: input.mobile_device_id,
      targetDeviceId: input.target_device_id,
      comparisonOperator: input.comparison_operator,
      batteryThreshold: input.battery_threshold,
      action: input.action,
      enabled: input.enabled
    });

    const created = batteryRepository.createRule({
      name: input.name,
      mobileDeviceId: input.mobile_device_id,
      targetDeviceId: input.target_device_id,
      comparisonOperator: input.comparison_operator,
      batteryThreshold: input.battery_threshold,
      action: input.action,
      enabled: input.enabled,
      nowIso: nowUtcIso()
    });

    // Prime edge state without immediately executing hardware
    const settings = getSettings();
    const mobile = batteryRepository.findBatteryByDeviceId(created.mobile_device_id);
    if (mobile && isFresh(mobile.last_received_at, settings.stale_timeout_seconds)) {
      realMatchedMap.set(
        created.id,
        evaluateCondition(mobile.battery_level, created.comparison_operator, created.battery_threshold)
      );
    } else {
      realMatchedMap.set(created.id, false);
    }
    simMatchedMap.set(
      created.id,
      simulator.active && created.mobile_device_id === simulator.mobile_device_id
        ? evaluateCondition(simulator.battery_level, created.comparison_operator, created.battery_threshold)
        : false
    );

    const decorated = decorateRule(created);
    broadcast('battery_rule_created', { rule: decorated });
    return decorated;
  }

  function updateRule(id, input) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError('Battery automation rule not found', 'BATTERY_RULE_NOT_FOUND');
    }

    deviceService.getDevice(input.target_device_id);

    assertNoConflictingRule(
      {
        mobileDeviceId: input.mobile_device_id,
        targetDeviceId: input.target_device_id,
        comparisonOperator: input.comparison_operator,
        batteryThreshold: input.battery_threshold,
        action: input.action,
        enabled: input.enabled
      },
      id
    );

    const updated = batteryRepository.updateRule(
      id,
      {
        name: input.name,
        mobileDeviceId: input.mobile_device_id,
        targetDeviceId: input.target_device_id,
        comparisonOperator: input.comparison_operator,
        batteryThreshold: input.battery_threshold,
        action: input.action,
        enabled: input.enabled
      },
      nowUtcIso()
    );

    // Reset edge state safely (never auto-fire just from editing a rule)
    realMatchedMap.delete(id);
    simMatchedMap.delete(id);
    ruleEvaluations.delete(id);

    const decorated = decorateRule(updated);
    broadcast('battery_rule_updated', { rule: decorated });
    return decorated;
  }

  function toggleRule(id, desiredEnabled) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError('Battery automation rule not found', 'BATTERY_RULE_NOT_FOUND');
    }
    const nextEnabled = desiredEnabled === undefined ? !existing.enabled : Boolean(desiredEnabled);

    if (nextEnabled) {
      assertNoConflictingRule(
        {
          mobileDeviceId: existing.mobile_device_id,
          targetDeviceId: existing.target_device_id,
          comparisonOperator: existing.comparison_operator,
          batteryThreshold: existing.battery_threshold,
          action: existing.action,
          enabled: true
        },
        id
      );
    }

    const updated = batteryRepository.toggleRule(id, nextEnabled, nowUtcIso());
    // Re-prime edge state without unexpectedly switching hardware
    const settings = getSettings();
    const mobile = batteryRepository.findBatteryByDeviceId(updated.mobile_device_id);
    if (nextEnabled && mobile && isFresh(mobile.last_received_at, settings.stale_timeout_seconds)) {
      realMatchedMap.set(
        id,
        evaluateCondition(mobile.battery_level, updated.comparison_operator, updated.battery_threshold)
      );
    } else {
      realMatchedMap.set(id, false);
    }
    simMatchedMap.set(id, false);

    const decorated = decorateRule(updated);
    broadcast('battery_rule_updated', { rule: decorated });
    return decorated;
  }

  function deleteRule(id) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError('Battery automation rule not found', 'BATTERY_RULE_NOT_FOUND');
    }
    batteryRepository.deleteRule(id);
    realMatchedMap.delete(id);
    simMatchedMap.delete(id);
    ruleEvaluations.delete(id);
    broadcast('battery_rule_deleted', { deleted_id: id });
    return { deleted_id: id };
  }

  // ---- Master Settings ----
  function updateSettings({ enabled, stale_timeout_seconds }) {
    const current = getSettings();
    const updated = batteryRepository.updateSettings({
      enabled: enabled === undefined ? current.enabled : Boolean(enabled),
      staleTimeoutSeconds:
        stale_timeout_seconds === undefined
          ? current.stale_timeout_seconds
          : stale_timeout_seconds,
      nowIso: nowUtcIso()
    });

    // When re-enabling automation, prime edge states so already-true rules do not surprise-toggle
    if (!current.enabled && updated.enabled) {
      primeEdgeStatesFromRealDevices();
      if (simulator.active) {
        primeSimulatorEdgeStates();
      }
    }

    staleNotifiedSet.clear();
    broadcast('battery_settings_updated', { settings: updated });
    return updated;
  }

  // ---- Backend Battery Simulator ----
  function stopSimInterval() {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
  }

  function startSimInterval() {
    stopSimInterval();
    simTimer = setInterval(() => {
      tickSimulator();
    }, simulator.interval_ms);
    simTimer.unref?.();
  }

  async function tickSimulator() {
    if (!simulator.active || !simulator.running || simulator.paused) {
      stopSimInterval();
      return;
    }

    const delta = simulator.direction === 'charge' ? 1 : -1;
    const nextLevel = Math.max(0, Math.min(100, simulator.battery_level + delta));
    simulator.battery_level = nextLevel;
    simulator.is_charging = simulator.direction === 'charge';

    const hitLimit =
      (simulator.direction === 'charge' && nextLevel >= 100) ||
      (simulator.direction === 'discharge' && nextLevel <= 0);

    if (hitLimit) {
      simulator.running = false;
      simulator.paused = false;
      stopSimInterval();
    }

    broadcast('battery_simulator_updated', { simulator: getSimulatorState() });

    await evaluateRulesForReading({
      mobileDeviceId: simulator.mobile_device_id,
      batteryLevel: simulator.battery_level,
      sourceMode: simulator.mode === 'hardware' ? 'sim_hardware' : 'sim_preview',
      isDataFresh: true
    });
  }

  function resolveDefaultMobileDeviceId() {
    const devices = batteryRepository.listBatteries();
    return devices[0]?.device_id || 'mobile-001';
  }

  async function startSimulator(input = {}) {
    const nextMode = input.mode || simulator.mode || 'preview';
    if (nextMode === 'hardware' && input.confirm_hardware_mode !== true && simulator.mode !== 'hardware') {
      throw new BadRequestError(
        'Explicit confirmation is required before enabling Hardware Test Mode.',
        'HARDWARE_MODE_CONFIRMATION_REQUIRED'
      );
    }

    const wasActive = simulator.active;
    simulator.active = true;
    simulator.mode = nextMode;
    simulator.mobile_device_id =
      input.mobile_device_id || simulator.mobile_device_id || resolveDefaultMobileDeviceId();
    if (input.interval_ms !== undefined) {
      simulator.interval_ms = input.interval_ms;
    }
    if (input.direction !== undefined) {
      simulator.direction = input.direction;
      simulator.is_charging = input.direction === 'charge';
    }
    if (input.battery_level !== undefined) {
      simulator.battery_level = Math.max(0, Math.min(100, input.battery_level));
    }

    // Do not auto-execute an ON/OFF command solely from turning simulator on or switching modes
    if (!wasActive) {
      primeSimulatorEdgeStates();
    }

    simulator.running = input.auto_run !== false;
    simulator.paused = false;

    if (simulator.running) {
      startSimInterval();
    } else {
      stopSimInterval();
    }

    const state = getSimulatorState();
    broadcast('battery_simulator_started', { simulator: state });
    broadcast('battery_simulator_updated', { simulator: state });
    return state;
  }

  function pauseSimulator() {
    if (!simulator.active) {
      return getSimulatorState();
    }
    simulator.paused = true;
    simulator.running = false;
    stopSimInterval();
    const state = getSimulatorState();
    broadcast('battery_simulator_updated', { simulator: state });
    return state;
  }

  function stopSimulator() {
    stopSimInterval();
    simulator.active = false;
    simulator.running = false;
    simulator.paused = false;
    simulator.mode = 'preview';
    simulator.virtual_switch_state = null;
    simulator.last_action_summary = null;

    // Restore real mobile monitoring cleanly WITHOUT auto-executing an ON/OFF command
    primeEdgeStatesFromRealDevices();
    simMatchedMap.clear();

    const state = getSimulatorState();
    broadcast('battery_simulator_stopped', { simulator: state });
    broadcast('battery_simulator_updated', { simulator: state });
    return state;
  }

  function resetSimulator() {
    stopSimInterval();
    simulator.running = false;
    simulator.paused = false;
    simulator.battery_level = 50;
    simulator.is_charging = false;
    simulator.direction = 'charge';
    simulator.virtual_switch_state = null;
    simulator.last_action_summary = null;
    simulator.last_evaluated_at = null;
    primeSimulatorEdgeStates();

    const state = getSimulatorState();
    broadcast('battery_simulator_updated', { simulator: state });
    return state;
  }

  async function patchSimulator(input = {}) {
    if (input.mode === 'hardware' && input.confirm_hardware_mode !== true && simulator.mode !== 'hardware') {
      throw new BadRequestError(
        'Explicit confirmation is required before enabling Hardware Test Mode.',
        'HARDWARE_MODE_CONFIRMATION_REQUIRED'
      );
    }

    const modeChanged = input.mode !== undefined && input.mode !== simulator.mode;
    const activeChanged = input.active !== undefined && input.active !== simulator.active;
    const levelChanged = input.battery_level !== undefined && input.battery_level !== simulator.battery_level;

    if (input.active !== undefined) {
      simulator.active = Boolean(input.active);
      if (!simulator.active) {
        return stopSimulator();
      }
    }

    if (input.mode !== undefined) {
      simulator.mode = input.mode;
    }
    if (input.mobile_device_id !== undefined) {
      simulator.mobile_device_id = input.mobile_device_id;
    }
    if (input.interval_ms !== undefined) {
      simulator.interval_ms = input.interval_ms;
      if (simulator.running && !simulator.paused) {
        startSimInterval();
      }
    }
    if (input.direction !== undefined) {
      simulator.direction = input.direction;
      simulator.is_charging = input.direction === 'charge';
    }
    if (input.is_charging !== undefined) {
      simulator.is_charging = Boolean(input.is_charging);
    }
    if (input.battery_level !== undefined) {
      simulator.battery_level = Math.max(0, Math.min(100, input.battery_level));
    }

    // Re-prime without firing if mode or activation toggled
    if (modeChanged || activeChanged) {
      primeSimulatorEdgeStates();
    }

    const state = getSimulatorState();
    broadcast('battery_simulator_updated', { simulator: state });

    // Evaluate immediately only when simulator is active AND battery_level explicitly changed
    if (simulator.active && levelChanged && !modeChanged && !activeChanged) {
      await evaluateRulesForReading({
        mobileDeviceId: simulator.mobile_device_id,
        batteryLevel: simulator.battery_level,
        sourceMode: simulator.mode === 'hardware' ? 'sim_hardware' : 'sim_preview',
        isDataFresh: true
      });
    }

    return getSimulatorState();
  }

  function shutdown() {
    stopSimInterval();
    if (staleCheckTimer) {
      clearInterval(staleCheckTimer);
      staleCheckTimer = null;
    }
    simulator.active = false;
    simulator.running = false;
    simulator.mode = 'preview';
  }

  return {
    initialize,
    shutdown,
    getSnapshot,
    listDevices,
    listRules,
    getSettings,
    getSimulatorState,
    ingestBatteryUpdate,
    createRule,
    updateRule,
    toggleRule,
    deleteRule,
    updateSettings,
    startSimulator,
    pauseSimulator,
    stopSimulator,
    resetSimulator,
    patchSimulator,
    checkStaleDevices
  };
}

