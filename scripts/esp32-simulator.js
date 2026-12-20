import WebSocket from 'ws';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config({ override: false });

/**
 * Create a reusable ESP32 simulator client using the exact firmware WebSocket protocol.
 */
export function createEsp32Simulator(options = {}) {
  const url = options.url || process.env.WS_URL || `ws://127.0.0.1:${process.env.PORT || 3000}/ws`;
  const deviceId = options.deviceId || process.env.DEVICE_ID || 'ESP32-001';
  const deviceName = options.deviceName || process.env.DEVICE_NAME || 'IoT Smart Switch Controller';
  const token = options.token || process.env.DEVICE_TOKEN || 'change-this-device-token';
  const ip = options.ip || '192.168.1.110';
  const ssid = options.ssid || 'Home-wifi';
  const rssi = options.rssi ?? -55;
  const firmware = options.firmware || '1.0.0';
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 5000;
  const autoAckState = options.autoAckState ?? true;
  const autoHeartbeat = options.autoHeartbeat ?? true;

  let ws = null;
  let state = options.initialState === 1 ? 1 : 0;
  let uptime = 0;
  let heartbeatTimer = null;
  let uptimeTimer = null;
  let registered = false;

  const listeners = new Map();

  function emit(event, data) {
    const fns = listeners.get(event) || [];
    for (const fn of fns) {
      fn(data);
    }
  }

  function on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
    return () => {
      const list = listeners.get(event) || [];
      listeners.set(event, list.filter((f) => f !== fn));
    };
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function sendHeartbeat() {
    send({
      type: 'heartbeat',
      device_id: deviceId,
      state,
      rssi,
      uptime,
      ssid,
      ip
    });
  }

  function sendStateChanged(requestId, newState = state) {
    send({
      type: 'state_changed',
      device_id: deviceId,
      request_id: requestId,
      pin: 21,
      state: newState
    });
  }

  function stopTimers() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (uptimeTimer) {
      clearInterval(uptimeTimer);
      uptimeTimer = null;
    }
  }

  function startTimers() {
    stopTimers();
    uptimeTimer = setInterval(() => {
      uptime += 1;
    }, 1000);
    uptimeTimer.unref?.();

    if (autoHeartbeat) {
      heartbeatTimer = setInterval(() => {
        sendHeartbeat();
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();
    }
  }

  function connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      ws = new WebSocket(url);

      ws.on('open', () => {
        emit('open');
        send({
          type: 'register',
          role: 'device',
          device_id: deviceId,
          device_name: deviceName,
          token,
          state,
          pin: 21,
          ip,
          ssid,
          rssi,
          firmware
        });
      });

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString('utf8'));
        } catch {
          return;
        }
        emit('message', msg);

        if (msg.type === 'registered') {
          if (msg.success) {
            registered = true;
            startTimers();
            emit('registered', msg);
            if (!settled) {
              settled = true;
              resolve(msg);
            }
          } else {
            emit('auth_failed', msg);
            if (!settled) {
              settled = true;
              reject(new Error(msg.error || 'Registration rejected'));
            }
          }
          return;
        }

        if (msg.type === 'heartbeat_ack') {
          emit('heartbeat_ack', msg);
          return;
        }

        if (msg.type === 'set_state') {
          emit('set_state', msg);
          if (autoAckState && msg.pin === 21) {
            state = msg.state === 1 ? 1 : 0;
            sendStateChanged(msg.request_id, state);
          }
          return;
        }

        if (msg.type === 'get_state') {
          emit('get_state', msg);
          sendStateChanged(msg.request_id, state);
        }
      });

      ws.on('close', (code, reason) => {
        registered = false;
        stopTimers();
        const reasonStr = reason?.toString('utf8') || '';
        emit('close', { code, reason: reasonStr });
        if (!settled) {
          settled = true;
          reject(new Error(`Socket closed (${code}): ${reasonStr}`));
        }
      });

      ws.on('error', (err) => {
        emit('error', err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });
  }

  function disconnect() {
    stopTimers();
    if (ws) {
      try {
        ws.close(1000, 'Simulator disconnect');
      } catch {
        ws.terminate();
      }
      ws = null;
    }
  }

  function terminate() {
    stopTimers();
    if (ws) {
      ws.terminate();
      ws = null;
    }
  }

  return {
    connect,
    disconnect,
    terminate,
    sendHeartbeat,
    sendStateChanged,
    on,
    getState: () => state,
    setStateLocal: (next) => {
      state = next ? 1 : 0;
    },
    isRegistered: () => registered
  };
}

// Run standalone CLI when executed directly
const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  const urlArg = args.find((a) => a.startsWith('--url='))?.slice(6);
  const tokenArg = args.find((a) => a.startsWith('--token='))?.slice(8);
  const idArg = args.find((a) => a.startsWith('--id='))?.slice(5);
  const stateArg = args.find((a) => a.startsWith('--state='))?.slice(8);
  const noAck = args.includes('--no-ack');

  const sim = createEsp32Simulator({
    url: urlArg,
    token: tokenArg,
    deviceId: idArg,
    initialState: stateArg === '1' ? 1 : 0,
    autoAckState: !noAck
  });

  sim.on('registered', (msg) => {
    console.log(`[ESP32-SIM] Registered as ${msg.device_id} (GPIO21=${sim.getState() === 1 ? 'HIGH' : 'LOW'})`);
  });

  sim.on('set_state', (msg) => {
    console.log(
      `[ESP32-SIM] Received set_state -> pin=${msg.pin}, state=${msg.state}, req=${msg.request_id}`
    );
  });

  sim.on('get_state', (msg) => {
    console.log(`[ESP32-SIM] Received get_state -> replying state=${sim.getState()}`);
  });

  sim.on('heartbeat_ack', () => {
    console.log(`[ESP32-SIM] heartbeat_ack received (GPIO21=${sim.getState() === 1 ? 'HIGH' : 'LOW'})`);
  });

  sim.on('close', ({ code, reason }) => {
    console.log(`[ESP32-SIM] Disconnected (code=${code}, reason=${reason || 'none'})`);
  });

  sim.connect().catch((err) => {
    console.error('[ESP32-SIM] Connection failed:', err.message);
    process.exit(1);
  });

  process.on('SIGINT', () => {
    console.log('\n[ESP32-SIM] Stopping...');
    sim.disconnect();
    process.exit(0);
  });
}

