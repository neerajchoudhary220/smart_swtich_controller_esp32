export function createHeartbeatService({ config, deviceService, logger }) {
  let intervalId = null;

  function checkTimeouts() {
    const now = Date.now();
    const liveDevices = deviceService.getLiveConnections();

    for (const [deviceId, entry] of [...liveDevices.entries()]) {
      const elapsed = now - entry.lastHeartbeatAt;
      if (elapsed > config.heartbeatTimeoutMs) {
        logger.warn(
          `Heartbeat timeout for device ${deviceId} (${elapsed}ms elapsed, limit ${config.heartbeatTimeoutMs}ms)`
        );
        const staleWs = entry.ws;
        deviceService.handleDeviceDisconnected(deviceId, staleWs, {
          reason: `Heartbeat timeout (${Math.round(elapsed / 1000)}s)`,
          eventType: 'heartbeat_timeout'
        });
        try {
          staleWs.terminate();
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

