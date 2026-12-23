import { api } from './api.js';
import { el, clearChildren, formatDateTime, formatUptime, confirmAction, showToast } from './ui.js';

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const CLEANUP_CATEGORIES = [
  {
    key: 'activity_logs',
    label: 'Activity Logs',
    desc: 'All audit history entries',
    safeBulk: true
  },
  {
    key: 'finished_timers',
    label: 'Finished Timers',
    desc: 'Executed, failed, and cancelled timers (keeps pending)',
    safeBulk: true
  },
  {
    key: 'all_timers',
    label: 'All Timers',
    desc: 'Includes pending timers (skips currently executing)',
    safeBulk: false
  },
  {
    key: 'schedule_executions',
    label: 'Schedule History',
    desc: 'Old schedule execution records',
    safeBulk: true
  },
  {
    key: 'inactive_schedules',
    label: 'Inactive / Past Schedules',
    desc: 'Disabled schedules and completed one-time schedules',
    safeBulk: true
  },
  {
    key: 'all_schedules',
    label: 'All Schedules',
    desc: 'Removes all configured schedules',
    safeBulk: false
  },
  {
    key: 'mobile_batteries',
    label: 'Stored Mobile Devices',
    desc: 'Clears saved mobile battery entries (re-created on next MacroDroid ping)',
    safeBulk: true
  },
  {
    key: 'disabled_battery_rules',
    label: 'Disabled Battery Rules',
    desc: 'Removes only disabled battery automation rules',
    safeBulk: true
  },
  {
    key: 'all_battery_rules',
    label: 'All Battery Rules',
    desc: 'Removes all battery automation rules',
    safeBulk: false
  },
  {
    key: 'old_esp_devices',
    label: 'Old Offline ESP32 Devices',
    desc: 'Removes unused device records (keeps active configured ESP32)',
    safeBulk: true
  },
  {
    key: 'expired_sessions',
    label: 'Expired Login Sessions',
    desc: 'Removes expired cookies (keeps current login active)',
    safeBulk: true
  }
];

export function renderSettings(state) {
  const listEl = document.getElementById('settings-system-list');
  if (!listEl) return;

  const s = state.settings;
  clearChildren(listEl);

  if (!s) {
    listEl.appendChild(el('div', { className: 'kv-row' }, [el('span', { className: 'kv-key', text: 'Loading settings...' })]));
    return;
  }

  const rows = [
    ['Application Name', s.app_name],
    ['Environment', s.environment],
    ['Default Timezone', s.timezone],
    ['Configured Device ID', s.device_id],
    ['Device Name', s.device_name],
    ['Controlled GPIO Pin', `GPIO${s.gpio_pin}`],
    ['Heartbeat Timeout', `${Math.round(s.heartbeat_timeout_ms / 1000)} seconds`],
    ['Command Timeout', `${Math.round(s.command_timeout_ms / 1000)} seconds`],
    ['WebSocket Path', s.ws_path],
    ['Active Dashboard Clients', String(s.active_browser_clients)],
    ['Server Uptime', formatUptime(s.server_uptime_seconds)],
    ['Node.js Version', s.node_version],
    ['Database File', s.database_file]
  ];

  for (const [key, val] of rows) {
    listEl.appendChild(
      el('div', { className: 'kv-row' }, [
        el('span', { className: 'kv-key', text: key }),
        el('span', { className: 'kv-val mono', text: val })
      ])
    );
  }

  if (state.user) {
    document.getElementById('settings-username').textContent = state.user.username;
    document.getElementById('settings-session-expires').textContent = formatDateTime(
      state.sessionExpiresAt,
      state.timezone
    );
  }
}

export function renderStorageCleanup(state) {
  const sizeBadge = document.getElementById('storage-db-size-badge');
  const listEl = document.getElementById('storage-cleanup-list');
  if (!listEl) return;

  const storage = state.storage;
  clearChildren(listEl);

  if (!storage) {
    if (sizeBadge) sizeBadge.textContent = 'DB: —';
    listEl.appendChild(el('div', { className: 'kv-row' }, [el('span', { className: 'kv-key', text: 'Loading storage stats...' })]));
    return;
  }

  if (sizeBadge) {
    sizeBadge.textContent = `DB Size: ${formatBytes(storage.database_size_bytes)}`;
  }

  const counts = storage.counts || {};

  for (const cat of CLEANUP_CATEGORIES) {
    const count = Number(counts[cat.key] || 0);
    const btn = el('button', {
      type: 'button',
      className: cat.safeBulk ? 'btn btn-sm' : 'btn btn-danger btn-sm',
      disabled: count === 0,
      text: 'Clear',
      onClick: async () => {
        const ok = await confirmAction({
          title: `Clear ${cat.label}`,
          message: `Permanently delete ${count} record${count === 1 ? '' : 's'} from "${cat.label}" and vacuum SQLite storage?`,
          confirmLabel: 'Clear',
          danger: true
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          const res = await api.cleanupData({ [cat.key]: true });
          const removed = res.data?.total_deleted ?? 0;
          state.storage = res.data?.storage || state.storage;
          renderStorageCleanup(state);
          showToast(
            `Cleared ${removed} record${removed === 1 ? '' : 's'} from ${cat.label}.`,
            removed > 0 ? 'success' : 'info'
          );
        } catch (err) {
          showToast(err.message || `Could not clear ${cat.label}.`, 'error');
          btn.disabled = count === 0;
        }
      }
    });

    listEl.appendChild(
      el('div', { className: 'kv-row' }, [
        el('div', { style: 'min-width:0;flex:1;' }, [
          el('div', { style: 'font-weight:600;font-size:13px;', text: cat.label }),
          el('div', { style: 'font-size:11.5px;color:var(--text-muted);', text: cat.desc })
        ]),
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-shrink:0;' }, [
          el('span', { className: 'badge badge-neutral tabular', text: String(count) }),
          btn
        ])
      ])
    );
  }
}

export async function loadSettings(state) {
  const [settingsRes, storageRes] = await Promise.all([
    api.getSettings(),
    api.getStorageStats()
  ]);
  state.settings = settingsRes.data || null;
  state.storage = storageRes.data || null;
  if (state.settings?.timezone) {
    state.timezone = state.settings.timezone;
  }
  renderSettings(state);
  renderStorageCleanup(state);
}

export function bindSettingsControls(state) {
  const refreshBtn = document.getElementById('storage-refresh-btn');
  const clearAllOldBtn = document.getElementById('cleanup-all-old-btn');

  refreshBtn?.addEventListener('click', async () => {
    try {
      const res = await api.getStorageStats();
      state.storage = res.data;
      renderStorageCleanup(state);
      showToast('Storage stats refreshed.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not load storage stats.', 'error');
    }
  });

  clearAllOldBtn?.addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Clear All Old Data (Safe)',
      message:
        'Clears activity logs, finished timers, schedule history, inactive/past schedules, stored mobile entries, disabled battery rules, old offline ESP32 entries, and expired sessions. Active ESP32, pending timers, enabled schedules, and enabled battery rules are kept safe.',
      confirmLabel: 'Clear Old Data',
      danger: true
    });
    if (!ok) return;

    const payload = {};
    for (const cat of CLEANUP_CATEGORIES) {
      if (cat.safeBulk) payload[cat.key] = true;
    }

    clearAllOldBtn.disabled = true;
    try {
      const res = await api.cleanupData(payload);
      const removed = res.data?.total_deleted ?? 0;
      state.storage = res.data?.storage || state.storage;
      renderStorageCleanup(state);
      showToast(
        `Cleanup complete: removed ${removed} old record${removed === 1 ? '' : 's'} and vacuumed DB.`,
        removed > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showToast(err.message || 'Cleanup failed.', 'error');
    } finally {
      clearAllOldBtn.disabled = false;
    }
  });
}
