import { api } from './api.js';
import { el, clearChildren, formatDateTime, formatUptime } from './ui.js';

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

export async function loadSettings(state) {
  const res = await api.getSettings();
  state.settings = res.data || null;
  if (state.settings?.timezone) {
    state.timezone = state.settings.timezone;
  }
  renderSettings(state);
}

