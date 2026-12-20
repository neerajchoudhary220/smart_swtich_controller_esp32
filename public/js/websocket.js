/* Native Browser WebSocket client with dynamic URL & exponential backoff */

export function createWebSocketClient({ onEvent, onStatusChange }) {
  let socket = null;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  const maxDelayMs = 15000;
  const baseDelayMs = 1000;

  function buildWsUrl() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleReconnect() {
    if (stopped) {
      return;
    }
    clearReconnectTimer();
    const exp = Math.min(reconnectAttempt, 5);
    const delay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, exp));
    reconnectAttempt += 1;

    reconnectTimer = setTimeout(() => {
      connect();
    }, delay);
  }

  function connect() {
    if (stopped) {
      return;
    }
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    onStatusChange?.('connecting');

    try {
      socket = new WebSocket(buildWsUrl());
    } catch {
      onStatusChange?.('disconnected');
      scheduleReconnect();
      return;
    }

    socket.addEventListener('open', () => {
      reconnectAttempt = 0;
      onStatusChange?.('connected');
      // Request fresh snapshot immediately after connecting/reconnecting
      send({ type: 'request_snapshot' });
    });

    socket.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data && typeof data.type === 'string') {
        onEvent?.(data);
      }
    });

    socket.addEventListener('close', () => {
      socket = null;
      onStatusChange?.('disconnected');
      scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // Close event will handle state update & reconnect
    });
  }

  function send(payload) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function disconnect() {
    stopped = true;
    clearReconnectTimer();
    if (socket) {
      try {
        socket.close(1000, 'Client closing');
      } catch {
        // Ignore close errors
      }
      socket = null;
    }
  }

  return {
    connect,
    send,
    disconnect
  };
}

