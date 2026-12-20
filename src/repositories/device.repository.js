export function createDeviceRepository(db) {
  const findByDeviceIdStmt = db.prepare('SELECT * FROM devices WHERE device_id = ?');
  const findAllStmt = db.prepare('SELECT * FROM devices ORDER BY id ASC');

  const insertOrIgnoreStmt = db.prepare(`
    INSERT OR IGNORE INTO devices (
      device_id, device_name, last_confirmed_state, created_at, updated_at
    ) VALUES (?, ?, 0, ?, ?)
  `);

  const updateOnRegisterStmt = db.prepare(`
    UPDATE devices
    SET device_name = COALESCE(?, device_name),
        firmware_version = COALESCE(?, firmware_version),
        ip_address = COALESCE(?, ip_address),
        wifi_ssid = COALESCE(?, wifi_ssid),
        rssi = COALESCE(?, rssi),
        last_seen_at = ?,
        updated_at = ?
    WHERE device_id = ?
  `);

  const updateHeartbeatStmt = db.prepare(`
    UPDATE devices
    SET ip_address = COALESCE(?, ip_address),
        wifi_ssid = COALESCE(?, wifi_ssid),
        rssi = COALESCE(?, rssi),
        uptime = COALESCE(?, uptime),
        last_seen_at = ?,
        updated_at = ?
    WHERE device_id = ?
  `);

  const updateConfirmedStateStmt = db.prepare(`
    UPDATE devices
    SET last_confirmed_state = ?,
        last_state_change_at = COALESCE(?, last_state_change_at),
        last_command_source = COALESCE(?, last_command_source),
        last_seen_at = COALESCE(?, last_seen_at),
        updated_at = ?
    WHERE device_id = ?
  `);

  return {
    ensureSeeded(deviceId, deviceName, nowIso) {
      insertOrIgnoreStmt.run(deviceId, deviceName, nowIso, nowIso);
      return findByDeviceIdStmt.get(deviceId);
    },

    findByDeviceId(deviceId) {
      return findByDeviceIdStmt.get(deviceId) || null;
    },

    findAll() {
      return findAllStmt.all();
    },

    updateOnRegister(deviceId, info, nowIso) {
      updateOnRegisterStmt.run(
        info.device_name ?? null,
        info.firmware ?? null,
        info.ip ?? null,
        info.ssid ?? null,
        info.rssi ?? null,
        nowIso,
        nowIso,
        deviceId
      );
      return findByDeviceIdStmt.get(deviceId);
    },

    updateHeartbeat(deviceId, info, nowIso) {
      updateHeartbeatStmt.run(
        info.ip ?? null,
        info.ssid ?? null,
        info.rssi ?? null,
        info.uptime ?? null,
        nowIso,
        nowIso,
        deviceId
      );
      return findByDeviceIdStmt.get(deviceId);
    },

    updateConfirmedState(deviceId, state, { changedAt = null, source = null, seenAt = null, nowIso }) {
      updateConfirmedStateStmt.run(
        state ? 1 : 0,
        changedAt,
        source,
        seenAt,
        nowIso,
        deviceId
      );
      return findByDeviceIdStmt.get(deviceId);
    }
  };
}

