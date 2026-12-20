import path from 'node:path';
import { sendSuccess } from '../utils/response.js';
import { nowUtcIso } from '../utils/time.js';

export function createSettingsController({ config, wsService }) {
  return {
    get(_req, res) {
      return sendSuccess(res, {
        app_name: config.appName,
        timezone: config.timezone,
        environment: config.nodeEnv,
        device_id: config.device.id,
        device_name: config.device.name,
        gpio_pin: config.device.gpioPin,
        heartbeat_timeout_ms: config.heartbeatTimeoutMs,
        command_timeout_ms: config.commandTimeoutMs,
        session_ttl_hours: config.session.ttlHours,
        active_browser_clients: wsService.getBrowserClientCount(),
        server_time: nowUtcIso(),
        server_uptime_seconds: Math.floor(process.uptime()),
        node_version: process.version,
        database_file: path.basename(config.databasePath),
        ws_path: config.ws.path
      });
    }
  };
}

