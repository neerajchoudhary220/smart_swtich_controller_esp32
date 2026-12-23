import { WebSocketServer } from 'ws';
import { constantTimeEqual } from '../utils/crypto.js';
import {
  esp32RegisterSchema,
  esp32HeartbeatSchema,
  esp32StateChangedSchema,
  browserWsMessageSchema
} from '../validators/ws.validator.js';

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return result;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) {
      continue;
    }
    const key = pair.slice(0, idx).trim();
    const rawValue = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

function isOriginAllowed(origin, hostHeader, allowedOrigins) {
  if (!origin) {
    return true;
  }
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (allowedOrigins && allowedOrigins.length > 0) {
    return allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === parsedOrigin.origin;
      } catch {
        return allowed === origin;
      }
    });
  }

  // Default: strictly same host (scheme-agnostic for dev HTTP vs proxy HTTPS)
  if (!hostHeader) {
    return false;
  }
  return parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase();
}

export function createWebSocketService({
  config,
  authService,
  deviceService,
  batteryService,
  activityService,
  logger
}) {
  let wss = null;
  const browserClients = new Set();

  function sendJson(ws, payload) {
    if (!ws || ws.readyState !== 1) {
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (err) {
      logger.error('WebSocket send failed', { error: err.message });
      return false;
    }
  }

  function broadcastToBrowsers(type, data = {}) {
    const message = JSON.stringify({
      type,
      ...data,
      timestamp: new Date().toISOString()
    });
    for (const client of browserClients) {
      if (client.readyState === 1) {
        try {
          client.send(message);
        } catch (err) {
          logger.debug('Failed to broadcast to browser client', { error: err.message });
        }
      }
    }
  }

  function getBrowserClientCount() {
    return browserClients.size;
  }

  function attach(httpServer) {
    wss = new WebSocketServer({
      noServer: true,
      maxPayload: config.ws.maxPayloadBytes,
      perMessageDeflate: false
    });

    httpServer.on('upgrade', (req, socket, head) => {
      // Prevent mid-upgrade TCP resets (e.g., ESP32 brownout) from throwing unhandled socket errors
      socket.on('error', (err) => {
        logger.debug('WebSocket upgrade socket error', { error: err.message });
      });

      let pathname = '/';
      try {
        pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
      } catch {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      if (pathname !== config.ws.path) {
        logger.debug('Rejected WebSocket upgrade for unknown path', { pathname });
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const origin = req.headers.origin;
      const hostHeader = req.headers.host;
      const remoteIp = req.socket?.remoteAddress || null;
      const requestedProtocol = req.headers['sec-websocket-protocol'] || null;
      const cookies = parseCookies(req.headers.cookie);
      const rawSessionToken = cookies[config.session.cookieName];
      const session = rawSessionToken ? authService.validateSession(rawSessionToken) : null;

      // Links2004/arduinoWebSockets (ESP32) sends "Origin: file://" by default.
      // Permit it ONLY as an unauthenticated device connection (must still pass register + DEVICE_TOKEN).
      const isEsp32DefaultOrigin = !session && typeof origin === 'string' && origin.toLowerCase() === 'file://';

      if (origin && !isEsp32DefaultOrigin && !isOriginAllowed(origin, hostHeader, config.allowedOrigins)) {
        logger.warn('Rejected WebSocket upgrade due to disallowed Origin', { origin, host: hostHeader, remoteIp });
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      // If browser sent an Origin header, require a valid authenticated session cookie
      if (origin && !isEsp32DefaultOrigin && !session) {
        logger.warn('Rejected unauthenticated browser WebSocket upgrade', { origin, remoteIp });
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      if (!session) {
        logger.debug('Upgrading potential device WebSocket connection', {
          remoteIp,
          origin: origin || null,
          requestedProtocol
        });
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, { session, hasOrigin: Boolean(origin), requestedProtocol });
      });
    });

    wss.on('connection', (ws, req, meta) => {
      const remoteIp = req.socket?.remoteAddress || null;

      if (meta.session) {
        handleBrowserConnection(ws, meta.session);
      } else {
        handlePotentialDeviceConnection(ws, remoteIp);
      }
    });

    logger.info(`WebSocket server attached at ${config.ws.path}`);
    return wss;
  }

  function handleBrowserConnection(ws, session) {
    ws.__role = 'browser';
    ws.__session = session;
    browserClients.add(ws);

    logger.debug(`Browser WebSocket connected (user: ${session.username}, active: ${browserClients.size})`);

    // Immediately send complete live snapshots
    sendJson(ws, {
      type: 'device_snapshot',
      ...deviceService.getSnapshot()
    });
    if (batteryService) {
      sendJson(ws, {
        type: 'battery_snapshot',
        ...batteryService.getSnapshot()
      });
    }

    ws.on('message', (rawBuffer) => {
      let parsed;
      try {
        parsed = JSON.parse(rawBuffer.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON payload' });
        return;
      }

      const validated = browserWsMessageSchema.safeParse(parsed);
      if (!validated.success) {
        sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Unsupported client message' });
        return;
      }

      if (validated.data.type === 'request_snapshot') {
        sendJson(ws, {
          type: 'device_snapshot',
          ...deviceService.getSnapshot()
        });
        if (batteryService) {
          sendJson(ws, {
            type: 'battery_snapshot',
            ...batteryService.getSnapshot()
          });
        }
      } else if (validated.data.type === 'ping') {
        sendJson(ws, { type: 'pong', server_time: new Date().toISOString() });
      }
    });

    ws.on('close', () => {
      browserClients.delete(ws);
      logger.debug(`Browser WebSocket disconnected (active: ${browserClients.size})`);
    });

    ws.on('error', (err) => {
      logger.debug('Browser WebSocket error', { error: err.message });
      browserClients.delete(ws);
    });
  }

  function handlePotentialDeviceConnection(ws, remoteIp) {
    ws.__role = 'unauthenticated';
    ws.__deviceId = null;
    ws.__connectedAtMs = Date.now();

    const authTimer = setTimeout(() => {
      if (ws.__role !== 'device') {
        logger.warn('Closing unauthenticated WebSocket client after registration timeout', { remoteIp });
        try {
          sendJson(ws, { type: 'error', code: 'AUTH_TIMEOUT', message: 'Registration timed out' });
          ws.close(4001, 'Registration timeout');
        } catch {
          ws.terminate();
        }
      }
    }, config.ws.registerTimeoutMs);
    authTimer.unref?.();

    ws.on('message', (rawBuffer) => {
      let parsed;
      try {
        parsed = JSON.parse(rawBuffer.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON payload' });
        return;
      }

      if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
        sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Message type is required' });
        return;
      }

      if (ws.__role !== 'device') {
        if (parsed.type !== 'register') {
          activityService.record({
            deviceId: null,
            eventType: 'auth_failed',
            message: `Rejected unauthenticated WebSocket message (${parsed.type})`,
            source: 'Device',
            metadata: { ip: remoteIp }
          });
          sendJson(ws, { type: 'error', code: 'NOT_REGISTERED', message: 'Device must register first' });
          ws.close(4001, 'Authentication required');
          return;
        }

        const regResult = esp32RegisterSchema.safeParse(parsed);
        if (!regResult.success) {
          activityService.record({
            deviceId: null,
            eventType: 'auth_failed',
            message: 'Rejected malformed ESP32 registration payload',
            source: 'Device',
            metadata: { ip: remoteIp }
          });
          sendJson(ws, { type: 'error', code: 'INVALID_REGISTER', message: 'Invalid registration payload' });
          ws.close(4002, 'Invalid registration');
          return;
        }

        const reg = regResult.data;
        const idMatches = constantTimeEqual(reg.device_id, config.device.id);
        const tokenMatches = constantTimeEqual(reg.token, config.device.token);

        if (!idMatches || !tokenMatches) {
          activityService.record({
            deviceId: null,
            eventType: 'auth_failed',
            message: `ESP32 authentication failed for device ID "${reg.device_id}"`,
            source: 'Device',
            metadata: { ip: remoteIp, device_id: reg.device_id }
          });
          sendJson(ws, {
            type: 'registered',
            device_id: reg.device_id,
            success: false,
            error: 'Invalid device credentials'
          });
          ws.close(4003, 'Invalid credentials');
          return;
        }

        clearTimeout(authTimer);
        // Bind authenticated device identity to socket (never trust subsequent device_id values)
        ws.__role = 'device';
        ws.__deviceId = config.device.id;

        deviceService.handleDeviceRegistered(ws, {
          ...reg,
          device_id: config.device.id
        });

        sendJson(ws, {
          type: 'registered',
          device_id: config.device.id,
          success: true
        });

        // Synchronize actual GPIO21 state after reconnection without overriding hardware
        deviceService.requestGetState(config.device.id).catch(() => {});
        return;
      }

      // Already authenticated device: enforce bound device identity
      const boundDeviceId = ws.__deviceId;
      if (parsed.device_id && parsed.device_id !== boundDeviceId) {
        logger.warn('Rejected message with mismatched device_id', {
          boundDeviceId,
          suppliedDeviceId: parsed.device_id,
          type: parsed.type
        });
        sendJson(ws, { type: 'error', code: 'DEVICE_ID_MISMATCH', message: 'Device ID mismatch' });
        return;
      }

      if (parsed.type === 'heartbeat') {
        const hbResult = esp32HeartbeatSchema.safeParse(parsed);
        if (!hbResult.success) {
          sendJson(ws, { type: 'error', code: 'INVALID_HEARTBEAT', message: 'Invalid heartbeat payload' });
          return;
        }
        // Respond immediately to ESP32
        sendJson(ws, {
          type: 'heartbeat_ack',
          device_id: boundDeviceId
        });
        deviceService.handleHeartbeat(boundDeviceId, hbResult.data);
        return;
      }

      if (parsed.type === 'state_changed') {
        const scResult = esp32StateChangedSchema.safeParse(parsed);
        if (!scResult.success) {
          sendJson(ws, { type: 'error', code: 'INVALID_STATE', message: 'Invalid state_changed payload' });
          return;
        }
        deviceService.handleStateChanged(boundDeviceId, scResult.data);
        return;
      }

      sendJson(ws, { type: 'error', code: 'UNKNOWN_TYPE', message: `Unsupported message type: ${parsed.type}` });
    });

    ws.on('ping', () => {
      if (ws.__role === 'device' && ws.__deviceId) {
        deviceService.touchHeartbeat(ws.__deviceId, ws);
      }
    });

    ws.on('pong', () => {
      if (ws.__role === 'device' && ws.__deviceId) {
        deviceService.touchHeartbeat(ws.__deviceId, ws);
      }
    });

    ws.on('close', (code, reasonBuf) => {
      clearTimeout(authTimer);
      const sessionDurationMs = Date.now() - (ws.__connectedAtMs || Date.now());
      if (ws.__role === 'device' && ws.__deviceId) {
        if (ws.__replacedByNewConnection) {
          logger.info('Closed superseded device socket (newer session remains online)', {
            deviceId: ws.__deviceId,
            code,
            sessionDurationMs
          });
          return;
        }
        const reason = reasonBuf?.toString('utf8') || `Socket closed (${code})`;
        logger.info('Device WebSocket closed', {
          deviceId: ws.__deviceId,
          code,
          reason,
          remoteIp,
          sessionDurationMs
        });
        deviceService.handleDeviceDisconnected(ws.__deviceId, ws, {
          reason,
          eventType: 'device_disconnected'
        });
      }
    });

    ws.on('error', (err) => {
      logger.warn('Device WebSocket transport error', {
        deviceId: ws.__deviceId,
        remoteIp,
        error: err.message
      });
    });
  }

  function close() {
    for (const client of browserClients) {
      try {
        client.close(1001, 'Server shutting down');
      } catch {
        // Ignore close errors
      }
    }
    browserClients.clear();
    if (wss) {
      wss.close();
      wss = null;
    }
  }

  return {
    attach,
    broadcastToBrowsers,
    getBrowserClientCount,
    close
  };
}

