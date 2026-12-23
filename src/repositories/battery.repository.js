export function createBatteryRepository(db) {
  // mobile_batteries
  const findAllBatteriesStmt = db.prepare(`
    SELECT * FROM mobile_batteries ORDER BY last_received_at DESC, id ASC
  `);
  const findBatteryByDeviceIdStmt = db.prepare(`
    SELECT * FROM mobile_batteries WHERE device_id = ?
  `);
  const upsertBatteryStmt = db.prepare(`
    INSERT INTO mobile_batteries (
      device_id, device_name, battery_level, is_charging, last_received_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      device_name = excluded.device_name,
      battery_level = excluded.battery_level,
      is_charging = excluded.is_charging,
      last_received_at = excluded.last_received_at,
      updated_at = excluded.updated_at
  `);

  // battery_automation_rules
  const findAllRulesStmt = db.prepare(`
    SELECT * FROM battery_automation_rules ORDER BY enabled DESC, id ASC
  `);
  const findRuleByIdStmt = db.prepare(`
    SELECT * FROM battery_automation_rules WHERE id = ?
  `);
  const findRulesByPairStmt = db.prepare(`
    SELECT * FROM battery_automation_rules
    WHERE mobile_device_id = ? AND target_device_id = ?
  `);
  const findEnabledRulesForMobileStmt = db.prepare(`
    SELECT * FROM battery_automation_rules
    WHERE enabled = 1 AND mobile_device_id = ?
    ORDER BY id ASC
  `);
  const findAllEnabledRulesStmt = db.prepare(`
    SELECT * FROM battery_automation_rules
    WHERE enabled = 1
    ORDER BY id ASC
  `);
  const insertRuleStmt = db.prepare(`
    INSERT INTO battery_automation_rules (
      name, mobile_device_id, target_device_id, comparison_operator,
      battery_threshold, action, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateRuleStmt = db.prepare(`
    UPDATE battery_automation_rules
    SET name = ?,
        mobile_device_id = ?,
        target_device_id = ?,
        comparison_operator = ?,
        battery_threshold = ?,
        action = ?,
        enabled = ?,
        updated_at = ?
    WHERE id = ?
  `);
  const toggleRuleStmt = db.prepare(`
    UPDATE battery_automation_rules
    SET enabled = ?, updated_at = ?
    WHERE id = ?
  `);
  const deleteRuleStmt = db.prepare(`
    DELETE FROM battery_automation_rules WHERE id = ?
  `);

  // battery_automation_settings
  const findSettingsStmt = db.prepare(`
    SELECT * FROM battery_automation_settings WHERE id = 1
  `);
  const seedSettingsStmt = db.prepare(`
    INSERT OR IGNORE INTO battery_automation_settings (id, enabled, stale_timeout_seconds, updated_at)
    VALUES (1, 1, ?, ?)
  `);
  const updateSettingsStmt = db.prepare(`
    UPDATE battery_automation_settings
    SET enabled = ?, stale_timeout_seconds = ?, updated_at = ?
    WHERE id = 1
  `);

  function formatBattery(row) {
    if (!row) return null;
    return {
      ...row,
      battery_level: Number(row.battery_level),
      is_charging: Boolean(row.is_charging)
    };
  }

  function formatRule(row) {
    if (!row) return null;
    return {
      ...row,
      battery_threshold: Number(row.battery_threshold),
      action: Number(row.action),
      enabled: Boolean(row.enabled)
    };
  }

  function formatSettings(row) {
    if (!row) return null;
    return {
      id: row.id,
      enabled: Boolean(row.enabled),
      stale_timeout_seconds: Number(row.stale_timeout_seconds),
      updated_at: row.updated_at
    };
  }

  return {
    // mobile_batteries
    listBatteries() {
      return findAllBatteriesStmt.all().map(formatBattery);
    },

    findBatteryByDeviceId(deviceId) {
      return formatBattery(findBatteryByDeviceIdStmt.get(deviceId));
    },

    upsertBattery({ deviceId, deviceName, batteryLevel, isCharging, lastReceivedAt, nowIso }) {
      upsertBatteryStmt.run(
        deviceId,
        deviceName,
        batteryLevel,
        isCharging ? 1 : 0,
        lastReceivedAt,
        nowIso,
        nowIso
      );
      return formatBattery(findBatteryByDeviceIdStmt.get(deviceId));
    },

    // battery_automation_rules
    listRules() {
      return findAllRulesStmt.all().map(formatRule);
    },

    findRuleById(id) {
      return formatRule(findRuleByIdStmt.get(id));
    },

    findRulesByPair(mobileDeviceId, targetDeviceId) {
      return findRulesByPairStmt.all(mobileDeviceId, targetDeviceId).map(formatRule);
    },

    findEnabledRulesForMobile(mobileDeviceId) {
      return findEnabledRulesForMobileStmt.all(mobileDeviceId).map(formatRule);
    },

    findAllEnabledRules() {
      return findAllEnabledRulesStmt.all().map(formatRule);
    },

    createRule({
      name,
      mobileDeviceId,
      targetDeviceId,
      comparisonOperator,
      batteryThreshold,
      action,
      enabled,
      nowIso
    }) {
      const info = insertRuleStmt.run(
        name,
        mobileDeviceId,
        targetDeviceId,
        comparisonOperator,
        batteryThreshold,
        action ? 1 : 0,
        enabled ? 1 : 0,
        nowIso,
        nowIso
      );
      return formatRule(findRuleByIdStmt.get(info.lastInsertRowid));
    },

    updateRule(id, fields, nowIso) {
      updateRuleStmt.run(
        fields.name,
        fields.mobileDeviceId,
        fields.targetDeviceId,
        fields.comparisonOperator,
        fields.batteryThreshold,
        fields.action ? 1 : 0,
        fields.enabled ? 1 : 0,
        nowIso,
        id
      );
      return formatRule(findRuleByIdStmt.get(id));
    },

    toggleRule(id, enabled, nowIso) {
      toggleRuleStmt.run(enabled ? 1 : 0, nowIso, id);
      return formatRule(findRuleByIdStmt.get(id));
    },

    deleteRule(id) {
      return deleteRuleStmt.run(id).changes > 0;
    },

    // battery_automation_settings
    ensureSettings(defaultStaleTimeoutSeconds, nowIso) {
      seedSettingsStmt.run(defaultStaleTimeoutSeconds, nowIso);
      return formatSettings(findSettingsStmt.get());
    },

    getSettings() {
      return formatSettings(findSettingsStmt.get());
    },

    updateSettings({ enabled, staleTimeoutSeconds, nowIso }) {
      updateSettingsStmt.run(enabled ? 1 : 0, staleTimeoutSeconds, nowIso);
      return formatSettings(findSettingsStmt.get());
    }
  };
}

