export function createHeartbeatService({ config, deviceService, logger }) {
  let intervalId = null;

  function checkTimeouts() {
    const now = Date.now();
    const liveDevices = deviceService.getLiveConnections();

    for (const [deviceId, entry] of [...liveDevices.entries()]) {
      const ws = entry.ws;

      // Immediately evict stale sockets that are already closing/closed
      if (!ws || ws.readyState !== 1) {
        logger.warn(`Evicting non-open socket for device ${deviceId} (readyState=${ws?.readyState ?? 'none'})`);
        deviceService.handleDeviceDisconnected(deviceId, ws, {
          reason: `Stale socket state (${ws?.readyState ?? 'none'})`,
          eventType: 'device_disconnected'
        });
        continue;
      }

      const elapsed = now - entry.lastHeartbeatAt;
      if (elapsed > config.heartbeatTimeoutMs) {
        logger.warn(
          `Heartbeat timeout for device ${deviceId} (${elapsed}ms elapsed, limit ${config.heartbeatTimeoutMs}ms)`
        );
        deviceService.handleDeviceDisconnected(deviceId, ws, {
          reason: `Heartbeat timeout (${Math.round(elapsed / 1000)}s)`,
          eventType: 'heartbeat_timeout'
        });
        try {
          ws.terminate();
        } catch {
          // Ignore terminate error
        }
      }
    }
  }

  function start() {
    if (intervalId) {
      return;
    }
    intervalId = setInterval(checkTimeouts, config.heartbeatCheckIntervalMs);
    intervalId.unref?.();
    logger.debug('Heartbeat monitor started', {
      checkIntervalMs: config.heartbeatCheckIntervalMs,
      timeoutMs: config.heartbeatTimeoutMs
    });
  }

  function stop() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  return {
    start,
    stop,
    checkTimeouts
  };
}

