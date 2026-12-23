-- Additive migration for Realtime Mobile Battery Monitoring & Smart Switch Automation
-- NOTE: Intentionally stores only latest state and rules (no battery history or automation logs).

CREATE TABLE IF NOT EXISTS mobile_batteries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL UNIQUE,
  device_name TEXT NOT NULL,
  battery_level INTEGER NOT NULL CHECK (battery_level >= 0 AND battery_level <= 100),
  is_charging INTEGER NOT NULL DEFAULT 0 CHECK (is_charging IN (0, 1)),
  last_received_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS battery_automation_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  mobile_device_id TEXT NOT NULL,
  target_device_id TEXT NOT NULL,
  comparison_operator TEXT NOT NULL CHECK (comparison_operator IN ('>', '>=', '<', '<=', '==')),
  battery_threshold INTEGER NOT NULL CHECK (battery_threshold >= 0 AND battery_threshold <= 100),
  action INTEGER NOT NULL CHECK (action IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (target_device_id) REFERENCES devices(device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_battery_rules_mobile_target
  ON battery_automation_rules(mobile_device_id, target_device_id);
CREATE INDEX IF NOT EXISTS idx_battery_rules_enabled
  ON battery_automation_rules(enabled);

CREATE TABLE IF NOT EXISTS battery_automation_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  stale_timeout_seconds INTEGER NOT NULL DEFAULT 300 CHECK (stale_timeout_seconds >= 1 AND stale_timeout_seconds <= 86400),
  updated_at TEXT NOT NULL
);

