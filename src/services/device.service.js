import { SUPPORTED_GPIO_PIN } from '../config/index.js';
import { nowUtcIso } from '../utils/time.js';
import { generateRequestId } from '../utils/crypto.js';
import {
  NotFoundError,
  ServiceUnavailableError,
  GatewayTimeoutError,
  ConflictError
} from '../utils/errors.js';

export function createDeviceService({
  config,
  deviceRepository,
  activityService,
  logger
}) {
  // Active runtime state ONLY lives in memory (never derived from DB cached online flags)
  // deviceId -> { ws, connectedAt, lastHeartbeatAt, reportedState, pendingCommand }
  const liveDevices = new Map();
  // requestId -> { deviceId, desiredState, source, resolve, reject, timer, isGetState }
  const pendingCommands = new Map();

  let broadcaster = () => {};

  function setBroadcaster(fn) {
    broadcaster = fn;
  }

  function seedDefaultDevice() {
    deviceRepository.ensureSeeded(config.device.id, config.device.name, nowUtcIso());
  }

  function buildDeviceView(dbRow) {
    if (!dbRow) {
      return null;
    }
    const live = liveDevices.get(dbRow.device_id);
    const online = Boolean(live && live.ws && live.ws.readyState === 1);
    const confirmedState = Number(dbRow.last_confirmed_state) === 1 ? 1 : 0;
    const pendingCommand = live?.pendingCommand || null;

    // Virtual RGB LED status (honest about offline uncertainty)
    let rgbStatus = 'offline_unknown';
    if (online) {
      rgbStatus = confirmedState === 1 ? 'green' : 'blue';
    }

    return {
      device_id: dbRow.device_id,
      device_name: dbRow.device_name,
      gpio_pin: SUPPORTED_GPIO_PIN,
      online,
      state: confirmedState,
      gpio_level: confirmedState === 1 ? 'HIGH' : 'LOW',
      last_confirmed_state: confirmedState,
      reported_state: online && live.reportedState !== undefined ? live.reportedState : null,
      last_state_change_at: dbRow.last_state_change_at,
      last_command_source: dbRow.last_command_source,
      firmware_version: dbRow.firmware_version,
      ip_address: dbRow.ip_address,
      wifi_ssid: dbRow.wifi_ssid,
      rssi: dbRow.rssi,
      uptime: dbRow.uptime,
      last_seen_at: dbRow.last_seen_at,
      connected_at: online ? live.connectedAt : null,
      pending_command: pendingCommand,
      rgb_status: rgbStatus,
      updated_at: dbRow.updated_at
    };
  }

  function listDevices() {
    return deviceRepository.findAll().map(buildDeviceView);
  }

  function getDevice(deviceId) {
    const row = deviceRepository.findByDeviceId(deviceId);
    if (!row) {
      throw new NotFoundError(`Device "${deviceId}" not found`, 'DEVICE_NOT_FOUND');
    }
    return buildDeviceView(row);
  }

  function getSnapshot() {
    return {
      server_time: nowUtcIso(),
      timezone: config.timezone,
      app_name: config.appName,
      devices: listDevices()
    };
  }

  function isDeviceOnline(deviceId) {
    const live = liveDevices.get(deviceId);
    return Boolean(live && live.ws && live.ws.readyState === 1);
  }

  function getLiveConnections() {
    return liveDevices;
  }

  function failPendingCommandsForDevice(deviceId, reason) {
    for (const [reqId, pending] of pendingCommands.entries()) {
      if (pending.deviceId !== deviceId) {
        continue;
      }
      clearTimeout(pending.timer);
      pendingCommands.delete(reqId);
      const live = liveDevices.get(deviceId);
      if (live?.pendingCommand?.request_id === reqId) {
        live.pendingCommand = null;
      }
      if (!pending.isGetState) {
        broadcaster('command_failed', {
          device_id: deviceId,
          request_id: reqId,
          desired_state: pending.desiredState,
          source: pending.source,
          error: reason
        });
      }
      pending.reject(new ServiceUnavailableError(reason, 'DEVICE_DISCONNECTED'));
    }
  }

  function handleDeviceRegistered(ws, payload) {
    const deviceId = payload.device_id;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    deviceRepository.ensureSeeded(deviceId, payload.device_name || config.device.name, nowIso);
    const updatedRow = deviceRepository.updateOnRegister(deviceId, payload, nowIso);

    // Handle duplicate connection cleanly: replace map entry BEFORE closing old socket
    const existing = liveDevices.get(deviceId);
    const replacedPrevious = Boolean(existing && existing.ws && existing.ws !== ws);
    if (replacedPrevious) {
      logger.warn(`Replacing duplicate active connection for device ${deviceId}`);
      existing.ws.__replacedByNewConnection = true;
      // Fail any pending commands on the old socket
      failPendingCommandsForDevice(deviceId, 'Device reconnected before acknowledgement');
      try {
        existing.ws.terminate();
      } catch {
        // Ignore termination error
      }
    }

    const reportedState = typeof payload.state === 'number' ? (payload.state === 1 ? 1 : 0) : undefined;
    liveDevices.set(deviceId, {
      ws,
      connectedAt: nowIso,
      lastHeartbeatAt: nowMs,
      reportedState,
      pendingCommand: null
    });

    // Record reported state from registration ONLY if valid, keeping track of actual hardware
    if (reportedState !== undefined && reportedState !== Number(updatedRow.last_confirmed_state)) {
      deviceRepository.updateConfirmedState(deviceId, reportedState, {
        changedAt: nowIso,
        source: updatedRow.last_command_source || 'Device',
        seenAt: nowIso,
        nowIso
      });
    }

    logger.info('Device registered and marked online', {
      deviceId,
      ip: payload.ip || null,
      ssid: payload.ssid || null,
      rssi: payload.rssi ?? null,
      firmware: payload.firmware || null,
      state: reportedState ?? null,
      replacedPrevious
    });

    activityService.record({
      deviceId,
      eventType: 'device_connected',
      message: `Device ${deviceId} connected (${payload.ip || 'unknown IP'}, ${payload.ssid || 'unknown Wi-Fi'})`,
      source: 'Device',
      metadata: {
        ip: payload.ip || null,
        ssid: payload.ssid || null,
        rssi: payload.rssi ?? null,
        firmware: payload.firmware || null,
        state: reportedState ?? null,
        replaced_previous: replacedPrevious
      }
    });

    const view = getDevice(deviceId);
    broadcaster('device_online', { device: view });

    return view;
  }

  function handleDeviceDisconnected(deviceId, ws, { reason = 'Connection closed', eventType = 'device_disconnected' } = {}) {
    const live = liveDevices.get(deviceId);
    // CRITICAL: closing an older/replaced socket must NEVER mark the newer connection offline
    if (!live || live.ws !== ws) {
      return false;
    }

    liveDevices.delete(deviceId);
    failPendingCommandsForDevice(deviceId, `Device disconnected: ${reason}`);

    activityService.record({
      deviceId,
      eventType,
      message:
        eventType === 'heartbeat_timeout'
          ? `Device ${deviceId} marked offline (heartbeat timeout)`
          : `Device ${deviceId} disconnected (${reason})`,
      source: 'Device'
    });

    const row = deviceRepository.findByDeviceId(deviceId);
    const view = row ? buildDeviceView(row) : { device_id: deviceId, online: false };
    broadcaster('device_offline', { device: view, reason });
    return true;
  }

  function touchHeartbeat(deviceId, ws) {
    const live = liveDevices.get(deviceId);
    if (!live || (ws && live.ws !== ws)) {
      return false;
    }
    live.lastHeartbeatAt = Date.now();
    return true;
  }

  function handleHeartbeat(deviceId, payload) {
    const live = liveDevices.get(deviceId);
    if (!live) {
      return null;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    live.lastHeartbeatAt = nowMs;

    if (typeof payload.state === 'number') {
      live.reportedState = payload.state === 1 ? 1 : 0;
    }

    const existingRow = deviceRepository.findByDeviceId(deviceId);
    const prevConfirmed = Number(existingRow?.last_confirmed_state ?? 0);

    deviceRepository.updateHeartbeat(deviceId, payload, nowIso);

    // Reconcile if reported GPIO state changed externally on the ESP32
    if (live.reportedState !== undefined && live.reportedState !== prevConfirmed && !live.pendingCommand) {
      deviceRepository.updateConfirmedState(deviceId, live.reportedState, {
        changedAt: nowIso,
        source: 'Device',
        seenAt: nowIso,
        nowIso
      });
    }

    // Broadcast updated telemetry (do NOT create an activity log for heartbeats!)
    const view = getDevice(deviceId);
    broadcaster('device_updated', { device: view });
    return view;
  }

  function handleStateChanged(deviceId, payload) {
    const live = liveDevices.get(deviceId);
    const nowIso = nowUtcIso();
    const state = payload.state === 1 ? 1 : 0;
    const reqId = payload.request_id || null;

    if (live) {
      live.lastHeartbeatAt = Date.now();
      live.reportedState = state;
    }

    const pending = reqId ? pendingCommands.get(reqId) : null;
    let source = 'Device';

    if (pending && pending.deviceId === deviceId) {
      clearTimeout(pending.timer);
      pendingCommands.delete(reqId);
      if (live?.pendingCommand?.request_id === reqId) {
        live.pendingCommand = null;
      }
      source = pending.isGetState ? (deviceRepository.findByDeviceId(deviceId)?.last_command_source || 'Sync') : pending.source;
    }

    const existingRow = deviceRepository.findByDeviceId(deviceId);
    const changed = Number(existingRow?.last_confirmed_state ?? -1) !== state;

    deviceRepository.updateConfirmedState(deviceId, state, {
      changedAt: pending && !pending.isGetState ? nowIso : (changed ? nowIso : null),
      source: pending && !pending.isGetState ? pending.source : (changed ? source : null),
      seenAt: nowIso,
      nowIso
    });

    const view = getDevice(deviceId);

    if (pending) {
      if (!pending.isGetState && !pending.skipActivityLog) {
        activityService.record({
          deviceId,
          eventType: state === 1 ? 'switch_on' : 'switch_off',
          message: `Switch turned ${state === 1 ? 'ON' : 'OFF'} (GPIO21 ${state === 1 ? 'HIGH' : 'LOW'}) via ${pending.source}`,
          source: pending.source,
          requestId: reqId,
          metadata: { pin: SUPPORTED_GPIO_PIN, state }
        });
      }
      broadcaster('state_changed', {
        device: view,
        request_id: reqId,
        pin: SUPPORTED_GPIO_PIN,
        state,
        source: pending.isGetState ? 'Sync' : pending.source
      });
      pending.resolve({
        device: view,
        request_id: reqId,
        pin: SUPPORTED_GPIO_PIN,
        state
      });
    } else {
      if (changed) {
        activityService.record({
          deviceId,
          eventType: state === 1 ? 'switch_on' : 'switch_off',
          message: `Switch state synced to ${state === 1 ? 'ON' : 'OFF'} (GPIO21 ${state === 1 ? 'HIGH' : 'LOW'})`,
          source: 'Device',
          requestId: reqId,
          metadata: { pin: SUPPORTED_GPIO_PIN, state }
        });
      }
      broadcaster('state_changed', {
        device: view,
        request_id: reqId,
        pin: SUPPORTED_GPIO_PIN,
        state,
        source: 'Device'
      });
    }

    return view;
  }

  function sendRawJson(ws, message) {
    if (!ws || ws.readyState !== 1) {
      return false;
    }
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch (err) {
      logger.error('Failed to send WebSocket message to device', { error: err.message });
      return false;
    }
  }

  function requestSwitchState(
    deviceId,
    desiredState,
    { source = 'Manual', requestId = null, skipActivityLog = false } = {}
  ) {
    const row = deviceRepository.findByDeviceId(deviceId);
    if (!row) {
      return Promise.reject(new NotFoundError(`Device "${deviceId}" not found`, 'DEVICE_NOT_FOUND'));
    }

    const live = liveDevices.get(deviceId);
    if (!live || !live.ws || live.ws.readyState !== 1) {
      return Promise.reject(new ServiceUnavailableError('ESP32 device is currently offline', 'DEVICE_OFFLINE'));
    }

    if (live.pendingCommand) {
      return Promise.reject(new ConflictError('Another switch command is already pending acknowledgement', 'COMMAND_PENDING'));
    }

    const state = desiredState === 1 || desiredState === true ? 1 : 0;
    const reqId = requestId || generateRequestId();
    const sentAt = nowUtcIso();

    live.pendingCommand = {
      request_id: reqId,
      desired_state: state,
      pin: SUPPORTED_GPIO_PIN,
      source,
      sent_at: sentAt
    };

    const commandPayload = {
      type: 'set_state',
      device_id: deviceId,
      request_id: reqId,
      pin: SUPPORTED_GPIO_PIN,
      state
    };

    broadcaster('switch_pending', {
      device_id: deviceId,
      request_id: reqId,
      pin: SUPPORTED_GPIO_PIN,
      desired_state: state,
      source,
      sent_at: sentAt
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = pendingCommands.get(reqId);
        if (!entry) {
          return;
        }
        pendingCommands.delete(reqId);
        const currentLive = liveDevices.get(deviceId);
        if (currentLive?.pendingCommand?.request_id === reqId) {
          currentLive.pendingCommand = null;
        }

        const errorMsg = `Device did not acknowledge command within ${config.commandTimeoutMs}ms`;
        if (!skipActivityLog) {
          activityService.record({
            deviceId,
            eventType: 'command_failed',
            message: `Switch ${state === 1 ? 'ON' : 'OFF'} command timed out (${source})`,
            source,
            requestId: reqId,
            metadata: { pin: SUPPORTED_GPIO_PIN, desired_state: state, timeout_ms: config.commandTimeoutMs }
          });
        }

        broadcaster('command_failed', {
          device_id: deviceId,
          request_id: reqId,
          desired_state: state,
          source,
          error: errorMsg
        });

        reject(new GatewayTimeoutError(errorMsg, 'COMMAND_TIMEOUT'));
      }, config.commandTimeoutMs);

      pendingCommands.set(reqId, {
        deviceId,
        desiredState: state,
        source,
        resolve,
        reject,
        timer,
        isGetState: false,
        skipActivityLog
      });

      const sent = sendRawJson(live.ws, commandPayload);
      if (!sent) {
        clearTimeout(timer);
        pendingCommands.delete(reqId);
        live.pendingCommand = null;
        const err = new ServiceUnavailableError('Failed to transmit command to ESP32', 'SEND_FAILED');
        broadcaster('command_failed', {
          device_id: deviceId,
          request_id: reqId,
          desired_state: state,
          source,
          error: err.message
        });
        reject(err);
      }
    });
  }

  function requestGetState(deviceId) {
    const live = liveDevices.get(deviceId);
    if (!live || !live.ws || live.ws.readyState !== 1) {
      return Promise.resolve(null);
    }

    const reqId = generateRequestId();
    const payload = {
      type: 'get_state',
      device_id: deviceId,
      request_id: reqId
    };

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingCommands.delete(reqId);
        resolve(null);
      }, config.commandTimeoutMs);

      pendingCommands.set(reqId, {
        deviceId,
        desiredState: null,
        source: 'Sync',
        resolve,
        reject: () => resolve(null),
        timer,
        isGetState: true
      });

      if (!sendRawJson(live.ws, payload)) {
        clearTimeout(timer);
        pendingCommands.delete(reqId);
        resolve(null);
      }
    });
  }

  function shutdown() {
    for (const [reqId, pending] of pendingCommands.entries()) {
      clearTimeout(pending.timer);
      pendingCommands.delete(reqId);
      pending.reject(new ServiceUnavailableError('Server shutting down', 'SERVER_SHUTDOWN'));
    }
    for (const [deviceId, live] of liveDevices.entries()) {
      liveDevices.delete(deviceId);
      try {
        live.ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore close errors
      }
    }
  }

  return {
    setBroadcaster,
    seedDefaultDevice,
    listDevices,
    getDevice,
    getSnapshot,
    isDeviceOnline,
    getLiveConnections,
    handleDeviceRegistered,
    handleDeviceDisconnected,
    touchHeartbeat,
    handleHeartbeat,
    handleStateChanged,
    requestSwitchState,
    requestGetState,
    shutdown
  };
}

