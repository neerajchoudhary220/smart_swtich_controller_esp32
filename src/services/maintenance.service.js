import fs from 'node:fs';
import { nowUtcIso } from '../utils/time.js';

function getDatabaseFileSizeBytes(dbPath) {
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      const stat = fs.statSync(`${dbPath}${suffix}`);
      total += stat.size;
    } catch {
      // File may not exist
    }
  }
  return total;
}

export function createMaintenanceService({
  db,
  config,
  deviceService,
  batteryService,
  broadcast = () => {}
}) {
  function getStorageStats() {
    const nowIso = nowUtcIso();
    const count = (sql, ...params) => Number(db.prepare(sql).get(...params)?.count ?? 0);

    const dbSizeBytes = getDatabaseFileSizeBytes(config.databasePath);

    return {
      database_size_bytes: dbSizeBytes,
      counts: {
        finished_timers: count("SELECT COUNT(*) AS count FROM timers WHERE status IN ('executed', 'failed', 'cancelled')"),
        all_timers: count('SELECT COUNT(*) AS count FROM timers'),
        schedule_executions: count("SELECT COUNT(*) AS count FROM schedule_executions WHERE status != 'executing'"),
        inactive_schedules: count("SELECT COUNT(*) AS count FROM schedules WHERE enabled = 0 OR (type = 'once' AND next_run_at IS NULL)"),
        all_schedules: count('SELECT COUNT(*) AS count FROM schedules'),
        mobile_batteries: count('SELECT COUNT(*) AS count FROM mobile_batteries'),
        disabled_battery_rules: count('SELECT COUNT(*) AS count FROM battery_automation_rules WHERE enabled = 0'),
        all_battery_rules: count('SELECT COUNT(*) AS count FROM battery_automation_rules'),
        activity_logs: count('SELECT COUNT(*) AS count FROM activity_logs'),
        expired_sessions: count('SELECT COUNT(*) AS count FROM sessions WHERE expires_at <= ?', nowIso),
        old_esp_devices: count('SELECT COUNT(*) AS count FROM devices WHERE device_id != ?', config.device.id)
      }
    };
  }

  function cleanupData(options = {}) {
    const nowIso = nowUtcIso();
    const deleted = {};
    let totalDeleted = 0;

    const runTxn = db.transaction(() => {
      // Timers
      if (options.all_timers) {
        deleted.all_timers = db
          .prepare("DELETE FROM timers WHERE status != 'executing'")
          .run().changes;
        totalDeleted += deleted.all_timers;
      } else if (options.finished_timers) {
        deleted.finished_timers = db
          .prepare("DELETE FROM timers WHERE status IN ('executed', 'failed', 'cancelled')")
          .run().changes;
        totalDeleted += deleted.finished_timers;
      }

      // Schedules & Execution Records
      if (options.all_schedules) {
        deleted.all_schedules = db.prepare('DELETE FROM schedules').run().changes;
        totalDeleted += deleted.all_schedules;
      } else {
        if (options.schedule_executions) {
          deleted.schedule_executions = db
            .prepare("DELETE FROM schedule_executions WHERE status != 'executing'")
            .run().changes;
          totalDeleted += deleted.schedule_executions;
        }
        if (options.inactive_schedules) {
          deleted.inactive_schedules = db
            .prepare("DELETE FROM schedules WHERE enabled = 0 OR (type = 'once' AND next_run_at IS NULL)")
            .run().changes;
          totalDeleted += deleted.inactive_schedules;
        }
      }

      // Battery Rules
      if (options.all_battery_rules) {
        deleted.all_battery_rules = db.prepare('DELETE FROM battery_automation_rules').run().changes;
        totalDeleted += deleted.all_battery_rules;
      } else if (options.disabled_battery_rules) {
        deleted.disabled_battery_rules = db
          .prepare('DELETE FROM battery_automation_rules WHERE enabled = 0')
          .run().changes;
        totalDeleted += deleted.disabled_battery_rules;
      }

      // Mobile Battery Rows
      if (options.mobile_batteries) {
        deleted.mobile_batteries = db.prepare('DELETE FROM mobile_batteries').run().changes;
        totalDeleted += deleted.mobile_batteries;
      }

      // Activity Logs
      if (options.activity_logs) {
        deleted.activity_logs = db.prepare('DELETE FROM activity_logs').run().changes;
        totalDeleted += deleted.activity_logs;
      }

      // Expired Sessions (never touches active user session!)
      if (options.expired_sessions) {
        deleted.expired_sessions = db
          .prepare('DELETE FROM sessions WHERE expires_at <= ?')
          .run(nowIso).changes;
        totalDeleted += deleted.expired_sessions;
      }

      // Unused/Old ESP32 Device Entries (never deletes configured active DEVICE_ID or online device)
      if (options.old_esp_devices) {
        const candidates = db
          .prepare('SELECT device_id FROM devices WHERE device_id != ?')
          .all(config.device.id);
        let removedDevices = 0;
        const delDevStmt = db.prepare('DELETE FROM devices WHERE device_id = ?');
        for (const row of candidates) {
          if (!deviceService.isDeviceOnline(row.device_id)) {
            removedDevices += delDevStmt.run(row.device_id).changes;
          }
        }
        deleted.old_esp_devices = removedDevices;
        totalDeleted += removedDevices;
      }
    });

    runTxn();

    // Always reclaim disk space after cleanup
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.exec('VACUUM');
    } catch {
      // Ignore if DB is momentarily busy
    }

    // Reset battery in-memory rule evaluation state if battery tables were touched
    if (options.mobile_batteries || options.disabled_battery_rules || options.all_battery_rules) {
      batteryService.clearRuntimeState();
      broadcast('battery_snapshot', batteryService.getSnapshot());
    }

    if (options.activity_logs) {
      broadcast('activity_deleted', { cleared_all: true, deleted_count: deleted.activity_logs || 0 });
    }

    if (options.old_esp_devices) {
      broadcast('device_snapshot', deviceService.getSnapshot());
    }

    if (options.finished_timers || options.all_timers) {
      broadcast('timers_bulk_cleared', {});
    }

    if (options.inactive_schedules || options.all_schedules || options.schedule_executions) {
      broadcast('schedule_updated', {});
    }

    return {
      deleted,
      total_deleted: totalDeleted,
      storage: getStorageStats()
    };
  }

  return {
    getStorageStats,
    cleanupData
  };
}

