import { nowUtcIso } from "../utils/time.js";
import { ConflictError, NotFoundError } from "../utils/errors.js";

function evaluateCondition(level, operator, threshold) {
  switch (operator) {
    case ">":
      return level > threshold;
    case ">=":
      return level >= threshold;
    case "<":
      return level < threshold;
    case "<=":
      return level <= threshold;
    case "==":
      return level === threshold;
    default:
      return false;
  }
}

function rulesOverlap(ruleA, ruleB) {
  for (let level = 0; level <= 100; level += 1) {
    const a = evaluateCondition(
      level,
      ruleA.comparison_operator,
      ruleA.battery_threshold,
    );
    const b = evaluateCondition(
      level,
      ruleB.comparison_operator,
      ruleB.battery_threshold,
    );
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

function getFreshnessStatus(
  lastReceivedAt,
  staleTimeoutSeconds,
  nowMs = Date.now(),
) {
  if (!lastReceivedAt) {
    return "no_data";
  }
  return isFresh(lastReceivedAt, staleTimeoutSeconds, nowMs)
    ? "recent"
    : "stale";
}

export function createBatteryService({
  config,
  batteryRepository,
  deviceService,
  broadcast = () => {},
}) {
  // In-memory edge-trigger tracking (never persisted, resets cleanly on restart)
  const matchedMap = new Map(); // ruleId -> boolean
  const ruleEvaluations = new Map(); // ruleId -> evaluation summary
  const staleNotifiedSet = new Set(); // mobile device_id already notified stale

  let staleCheckTimer = null;
  let commandInFlight = false;

  function buildPrimedEvaluation(rule, mobile, matched) {
    return {
      rule_id: rule.id,
      rule_name: rule.name,
      mobile_device_id: rule.mobile_device_id,
      target_device_id: rule.target_device_id,
      battery_level: mobile ? mobile.battery_level : null,
      comparison_operator: rule.comparison_operator,
      battery_threshold: rule.battery_threshold,
      action: rule.action,
      matched,
      transitioned: false,
      waiting_to_rearm: matched,
      evaluated_at: nowUtcIso(),
      triggered: false,
    };
  }

  function getCurrentMobile() {
    return batteryRepository.listBatteries()[0] || null;
  }

  function primeSingleRule(rule, settings = getSettings(), nowMs = Date.now()) {
    const mobile = getCurrentMobile();
    if (
      rule.enabled &&
      mobile &&
      isFresh(mobile.last_received_at, settings.stale_timeout_seconds, nowMs)
    ) {
      const matched = evaluateCondition(
        mobile.battery_level,
        rule.comparison_operator,
        rule.battery_threshold,
      );
      matchedMap.set(rule.id, matched);
      ruleEvaluations.set(
        rule.id,
        buildPrimedEvaluation(rule, mobile, matched),
      );
      return matched;
    }
    matchedMap.set(rule.id, false);
    if (rule.enabled) {
      ruleEvaluations.set(rule.id, buildPrimedEvaluation(rule, mobile, false));
    } else {
      ruleEvaluations.delete(rule.id);
    }
    return false;
  }

  function primeEdgeStates() {
    matchedMap.clear();
    const settings = getSettings();
    const rules = batteryRepository.findAllEnabledRules();
    const nowMs = Date.now();
    for (const rule of rules) {
      primeSingleRule(rule, settings, nowMs);
    }
  }

  function initialize() {
    const defaultTimeoutSeconds = Math.max(
      1,
      Math.round(config.battery.staleTimeoutMs / 1000),
    );
    batteryRepository.ensureSettings(defaultTimeoutSeconds, nowUtcIso());

    // Prime edge state from latest stored readings WITHOUT firing any hardware commands on restart
    primeEdgeStates();

    staleCheckTimer = setInterval(checkStaleDevices, 5000);
    staleCheckTimer.unref?.();
  }

  function decorateBattery(row) {
    if (!row) return null;
    const settings = getSettings();
    return {
      ...row,
      freshness_status: getFreshnessStatus(
        row.last_received_at,
        settings.stale_timeout_seconds,
      ),
    };
  }

  function decorateRule(rule) {
    if (!rule) return null;
    return {
      ...rule,
      evaluation: ruleEvaluations.get(rule.id) || null,
    };
  }

  function getSettings() {
    const existing = batteryRepository.getSettings();
    if (existing) return existing;
    const defaultTimeoutSeconds = Math.max(
      1,
      Math.round(config.battery.staleTimeoutMs / 1000),
    );
    return batteryRepository.ensureSettings(defaultTimeoutSeconds, nowUtcIso());
  }

  function listDevices() {
    return batteryRepository.listBatteries().map(decorateBattery);
  }

  function listRules() {
    return batteryRepository.listRules().map(decorateRule);
  }

  function getSnapshot() {
    return {
      server_time: nowUtcIso(),
      devices: listDevices(),
      rules: listRules(),
      settings: getSettings(),
    };
  }

  function checkStaleDevices() {
    const settings = getSettings();
    const nowMs = Date.now();
    const rows = batteryRepository.listBatteries();

    for (const row of rows) {
      const fresh = isFresh(
        row.last_received_at,
        settings.stale_timeout_seconds,
        nowMs,
      );
      if (!fresh && !staleNotifiedSet.has(row.device_id)) {
        staleNotifiedSet.add(row.device_id);
        broadcast("battery_data_stale", {
          device: {
            ...row,
            freshness_status: "stale",
          },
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
    // Single active mobile model: check conflicts across all enabled rules for the same target ESP32
    const siblings = batteryRepository.findRulesByTarget(
      candidate.targetDeviceId,
    );

    const candidateFormatted = {
      comparison_operator: candidate.comparisonOperator,
      battery_threshold: candidate.batteryThreshold,
      action: candidate.action ? 1 : 0,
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
          `Rule conflicts with "${other.name}" (${other.comparison_operator} ${other.battery_threshold}% → ${other.action === 1 ? "ON" : "OFF"}) at ${overlapAt}%.`,
          "BATTERY_RULE_CONFLICT",
        );
      }
    }
  }

  async function executeHardwareAction(rule, desiredState) {
    if (commandInFlight) {
      broadcast("battery_automation_failed", {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        error: "Another battery automation command is already in flight",
      });
      return false;
    }

    if (!deviceService.isDeviceOnline(rule.target_device_id)) {
      broadcast("battery_automation_failed", {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        error: "Target ESP32 device is offline (command not queued)",
      });
      return false;
    }

    let device;
    try {
      device = deviceService.getDevice(rule.target_device_id);
    } catch (err) {
      broadcast("battery_automation_failed", {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        error: err.message,
      });
      return false;
    }

    if (device.pending_command) {
      broadcast("battery_automation_failed", {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        error: "A switch command is already pending acknowledgement",
      });
      return false;
    }

    // Do not send duplicate commands when hardware is already in the requested state
    if (Number(device.last_confirmed_state) === desiredState) {
      return false;
    }

    commandInFlight = true;
    try {
      await deviceService.requestSwitchState(
        rule.target_device_id,
        desiredState,
        {
          source: "Battery Automation",
          skipActivityLog: true,
        },
      );
      return true;
    } catch (err) {
      broadcast("battery_automation_failed", {
        rule_id: rule.id,
        rule_name: rule.name,
        target_device_id: rule.target_device_id,
        desired_state: desiredState,
        error: err.message,
      });
      return false;
    } finally {
      commandInFlight = false;
    }
  }

  async function evaluateRulesForReading(
    mobileDeviceId,
    batteryLevel,
    isDataFresh = true,
  ) {
    const settings = getSettings();
    // Apply all enabled rules to the current active mobile device
    const rules = batteryRepository.findAllEnabledRules();
    const nowIso = nowUtcIso();
    const evalResults = [];

    for (const rule of rules) {
      const matched = evaluateCondition(
        batteryLevel,
        rule.comparison_operator,
        rule.battery_threshold,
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
        waiting_to_rearm: matched && !transitionedToTrue,
        evaluated_at: nowIso,
        triggered: false,
      };

      if (settings.enabled && isDataFresh && transitionedToTrue) {
        const triggered = await executeHardwareAction(rule, rule.action);
        evalEntry.triggered = triggered;
      }

      ruleEvaluations.set(rule.id, evalEntry);
      evalResults.push(evalEntry);
    }

    broadcast("battery_rule_evaluated", {
      mobile_device_id: mobileDeviceId,
      battery_level: batteryLevel,
      automation_enabled: settings.enabled,
      evaluations: evalResults,
    });

    return evalResults;
  }

  // ---- Real Mobile Battery Update (MacroDroid) ----
  async function ingestBatteryUpdate({
    device_id,
    device_name,
    battery_level,
    is_charging,
  }) {
    const nowIso = nowUtcIso();
    const record = batteryRepository.upsertBattery({
      deviceId: device_id,
      deviceName: device_name || device_id,
      batteryLevel: battery_level,
      isCharging: is_charging,
      lastReceivedAt: nowIso,
      nowIso,
    });

    staleNotifiedSet.delete(device_id);
    const decorated = decorateBattery(record);

    broadcast("battery_updated", { device: decorated });
    await evaluateRulesForReading(device_id, battery_level, true);

    return decorated;
  }

  // ---- Rule CRUD ----
  function createRule(input) {
    deviceService.getDevice(input.target_device_id);

    assertNoConflictingRule({
      mobileDeviceId: input.mobile_device_id,
      targetDeviceId: input.target_device_id,
      comparisonOperator: input.comparison_operator,
      batteryThreshold: input.battery_threshold,
      action: input.action,
      enabled: input.enabled,
    });

    const created = batteryRepository.createRule({
      name: input.name,
      mobileDeviceId: input.mobile_device_id || "*",
      targetDeviceId: input.target_device_id,
      comparisonOperator: input.comparison_operator,
      batteryThreshold: input.battery_threshold,
      action: input.action,
      enabled: input.enabled,
      nowIso: nowUtcIso(),
    });

    // Prime edge state & evaluation summary without unexpectedly firing hardware
    primeSingleRule(created);

    const decorated = decorateRule(created);
    broadcast("battery_rule_created", { rule: decorated });
    return decorated;
  }

  function updateRule(id, input) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError(
        "Battery automation rule not found",
        "BATTERY_RULE_NOT_FOUND",
      );
    }

    deviceService.getDevice(input.target_device_id);

    assertNoConflictingRule(
      {
        mobileDeviceId: input.mobile_device_id,
        targetDeviceId: input.target_device_id,
        comparisonOperator: input.comparison_operator,
        batteryThreshold: input.battery_threshold,
        action: input.action,
        enabled: input.enabled,
      },
      id,
    );

    const updated = batteryRepository.updateRule(
      id,
      {
        name: input.name,
        mobileDeviceId: input.mobile_device_id || "*",
        targetDeviceId: input.target_device_id,
        comparisonOperator: input.comparison_operator,
        batteryThreshold: input.battery_threshold,
        action: input.action,
        enabled: input.enabled,
      },
      nowUtcIso(),
    );

    primeSingleRule(updated);

    const decorated = decorateRule(updated);
    broadcast("battery_rule_updated", { rule: decorated });
    return decorated;
  }

  function toggleRule(id, desiredEnabled) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError(
        "Battery automation rule not found",
        "BATTERY_RULE_NOT_FOUND",
      );
    }
    const nextEnabled =
      desiredEnabled === undefined
        ? !existing.enabled
        : Boolean(desiredEnabled);

    if (nextEnabled) {
      assertNoConflictingRule(
        {
          mobileDeviceId: existing.mobile_device_id,
          targetDeviceId: existing.target_device_id,
          comparisonOperator: existing.comparison_operator,
          batteryThreshold: existing.battery_threshold,
          action: existing.action,
          enabled: true,
        },
        id,
      );
    }

    const updated = batteryRepository.toggleRule(id, nextEnabled, nowUtcIso());
    primeSingleRule(updated);

    const decorated = decorateRule(updated);
    broadcast("battery_rule_updated", { rule: decorated });
    return decorated;
  }

  function deleteRule(id) {
    const existing = batteryRepository.findRuleById(id);
    if (!existing) {
      throw new NotFoundError(
        "Battery automation rule not found",
        "BATTERY_RULE_NOT_FOUND",
      );
    }
    batteryRepository.deleteRule(id);
    matchedMap.delete(id);
    ruleEvaluations.delete(id);
    broadcast("battery_rule_deleted", { deleted_id: id });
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
      nowIso: nowUtcIso(),
    });

    if (!current.enabled && updated.enabled) {
      primeEdgeStates();
    }

    staleNotifiedSet.clear();
    broadcast("battery_settings_updated", { settings: updated });
    return updated;
  }

  function shutdown() {
    if (staleCheckTimer) {
      clearInterval(staleCheckTimer);
      staleCheckTimer = null;
    }
  }

  return {
    initialize,
    shutdown,
    getSnapshot,
    listDevices,
    listRules,
    getSettings,
    ingestBatteryUpdate,
    createRule,
    updateRule,
    toggleRule,
    deleteRule,
    updateSettings,
    checkStaleDevices,
  };
}
