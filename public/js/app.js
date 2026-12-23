import { api, setCsrfToken } from './api.js';
import { createWebSocketClient } from './websocket.js';
import { renderDeviceOverview, bindSwitchControl } from './device.js';
import { renderTimers, loadTimers, bindTimerForm, tickTimerCountdowns } from './timers.js';
import { renderSchedules, loadSchedules, bindScheduleForm } from './schedules.js';
import { renderRecentActivity, loadActivityLogs, bindActivityControls } from './activity.js';
import { renderSettings, loadSettings } from './settings.js';
import {
  renderBatteryMonitor,
  renderBatterySimulator,
  renderBatteryRules,
  renderBatterySection,
  loadBatteryData,
  bindBatteryControls
} from './battery.js';
import { formatClock, showToast, refreshIcons } from './ui.js';

// Centralized application state
const state = {
  user: null,
  sessionExpiresAt: null,
  timezone: 'Asia/Kolkata',
  wsStatus: 'connecting',
  device: null,
  devices: [],
  timers: [],
  schedules: [],
  recentActivity: [],
  activity: {
    items: [],
    pagination: { page: 1, totalPages: 1, total: 0 },
    filters: { search: '', event_type: '', source: '', page: 1 }
  },
  settings: null,
  battery: {
    devices: [],
    rules: [],
    settings: null,
    simulator: null
  },
  activeView: 'overview'
};

function updateDeviceInState(updatedDevice) {
  if (!updatedDevice) return;
  state.device = updatedDevice;
  const idx = state.devices.findIndex((d) => d.device_id === updatedDevice.device_id);
  if (idx >= 0) {
    state.devices[idx] = updatedDevice;
  } else {
    state.devices.push(updatedDevice);
  }
  renderDeviceOverview(state);
  renderBatteryMonitor(state);
  renderBatterySimulator(state);
}

function upsertTimerInState(timer) {
  if (!timer) return;
  const idx = state.timers.findIndex((t) => t.id === timer.id);
  if (idx >= 0) {
    state.timers[idx] = timer;
  } else {
    state.timers.unshift(timer);
  }
  renderTimers(state);
}

function upsertScheduleInState(schedule, deletedId) {
  if (deletedId) {
    state.schedules = state.schedules.filter((s) => s.id !== deletedId);
    renderSchedules(state);
    return;
  }
  if (!schedule) return;
  const idx = state.schedules.findIndex((s) => s.id === schedule.id);
  if (idx >= 0) {
    state.schedules[idx] = schedule;
  } else {
    state.schedules.push(schedule);
  }
  renderSchedules(state);
}

function handleWsEvent(event) {
  switch (event.type) {
    case 'device_snapshot':
      state.timezone = event.timezone || state.timezone;
      state.devices = event.devices || [];
      state.device = state.devices[0] || null;
      renderDeviceOverview(state);
      break;

    case 'device_online':
      updateDeviceInState(event.device);
      showToast(`Device ${event.device?.device_id || ''} is now online.`, 'success');
      break;

    case 'device_offline':
      updateDeviceInState(event.device);
      showToast(`Device ${event.device?.device_id || ''} went offline.`, 'warning');
      break;

    case 'device_updated':
      updateDeviceInState(event.device);
      break;

    case 'switch_pending':
      if (state.device && state.device.device_id === event.device_id) {
        state.device = {
          ...state.device,
          pending_command: {
            request_id: event.request_id,
            desired_state: event.desired_state,
            pin: event.pin,
            source: event.source,
            sent_at: event.sent_at
          }
        };
        renderDeviceOverview(state);
      }
      break;

    case 'state_changed':
      updateDeviceInState(event.device);
      break;

    case 'command_failed':
      if (state.device && state.device.device_id === event.device_id) {
        state.device = {
          ...state.device,
          pending_command: null
        };
        renderDeviceOverview(state);
      }
      showToast(`Command failed: ${event.error || 'No acknowledgement from ESP32'}`, 'error', 5000);
      break;

    case 'timer_created':
    case 'timer_updated':
      upsertTimerInState(event.timer);
      break;

    case 'schedule_updated':
      upsertScheduleInState(event.schedule, event.deleted_id);
      break;

    case 'activity_created':
      if (event.activity) {
        state.recentActivity.unshift(event.activity);
        state.recentActivity = state.recentActivity.slice(0, 8);
        renderRecentActivity(state);
        if (state.activeView === 'activity' && state.activity.filters.page === 1) {
          loadActivityLogs(state, 1).catch(() => {});
        }
      }
      break;

    case 'activity_deleted':
      if (event.cleared_all) {
        state.recentActivity = [];
        renderRecentActivity(state);
      } else if (event.deleted_id) {
        state.recentActivity = state.recentActivity.filter((item) => item.id !== event.deleted_id);
        renderRecentActivity(state);
      } else {
        api.getActivityLogs({ page: 1, limit: 8 })
          .then((res) => {
            state.recentActivity = res.data || [];
            renderRecentActivity(state);
          })
          .catch(() => {});
      }
      if (state.activeView === 'activity') {
        loadActivityLogs(state, state.activity.filters.page).catch(() => {});
      }
      break;

    case 'battery_snapshot':
      state.battery.devices = event.devices || [];
      state.battery.rules = event.rules || [];
      state.battery.settings = event.settings || null;
      state.battery.simulator = event.simulator || null;
      renderBatterySection(state);
      break;

    case 'battery_updated':
    case 'battery_data_stale':
      if (event.device) {
        const idx = state.battery.devices.findIndex((d) => d.device_id === event.device.device_id);
        if (idx >= 0) {
          state.battery.devices[idx] = event.device;
        } else {
          state.battery.devices.unshift(event.device);
        }
        renderBatteryMonitor(state);
      }
      break;

    case 'battery_rule_created':
    case 'battery_rule_updated':
      if (event.rule) {
        const idx = state.battery.rules.findIndex((r) => r.id === event.rule.id);
        if (idx >= 0) {
          state.battery.rules[idx] = event.rule;
        } else {
          state.battery.rules.push(event.rule);
        }
        renderBatteryRules(state);
      }
      break;

    case 'battery_rule_deleted':
      state.battery.rules = state.battery.rules.filter((r) => r.id !== event.deleted_id);
      renderBatteryRules(state);
      break;

    case 'battery_rule_evaluated':
      if (Array.isArray(event.evaluations)) {
        for (const ev of event.evaluations) {
          const rule = state.battery.rules.find((r) => r.id === ev.rule_id);
          if (rule) {
            rule.evaluation = ev;
          }
        }
        renderBatteryRules(state);
      }
      break;

    case 'battery_settings_updated':
      state.battery.settings = event.settings || null;
      renderBatteryMonitor(state);
      break;

    case 'battery_simulator_updated':
    case 'battery_simulator_started':
    case 'battery_simulator_stopped':
      if (event.simulator) {
        state.battery.simulator = event.simulator;
        renderBatteryMonitor(state);
        renderBatterySimulator(state);
      }
      break;

    case 'battery_automation_failed':
      showToast(
        `Battery automation (${event.rule_name || 'Rule'}): ${event.error || 'Command skipped/failed'}`,
        'warning',
        5000
      );
      break;

    default:
      break;
  }
}

function switchView(viewName) {
  const validViews = new Set(['overview', 'timers', 'schedules', 'battery', 'activity', 'settings']);
  if (!validViews.has(viewName)) return;

  state.activeView = viewName;

  for (const section of document.querySelectorAll('.section-view')) {
    section.classList.toggle('active', section.id === `view-${viewName}`);
  }

  for (const btn of document.querySelectorAll('[data-nav]')) {
    const isMatch = btn.dataset.nav === viewName;
    if (btn.classList.contains('nav-item') || btn.classList.contains('mobile-nav-item')) {
      btn.classList.toggle('active', isMatch);
    }
  }

  if (viewName === 'activity') {
    loadActivityLogs(state, state.activity.filters.page).catch(() => {});
  } else if (viewName === 'settings') {
    loadSettings(state).catch(() => {});
  } else if (viewName === 'timers') {
    loadTimers(state).catch(() => {});
  } else if (viewName === 'schedules') {
    loadSchedules(state).catch(() => {});
  } else if (viewName === 'battery') {
    loadBatteryData(state).catch(() => {});
  }

  refreshIcons();
}

function bindNavigation() {
  for (const btn of document.querySelectorAll('[data-nav]')) {
    btn.addEventListener('click', () => switchView(btn.dataset.nav));
  }
}

function bindLogout() {
  async function performLogout() {
    try {
      await api.logout();
    } catch {
      // Redirect regardless
    }
    window.location.href = '/login.html';
  }

  document.getElementById('sidebar-logout-btn')?.addEventListener('click', performLogout);
  document.getElementById('settings-logout-btn')?.addEventListener('click', performLogout);
}

function startClocks() {
  const clockEl = document.getElementById('header-clock');
  function update() {
    if (clockEl) {
      clockEl.textContent = formatClock(new Date(), state.timezone);
    }
    tickTimerCountdowns();
  }
  update();
  setInterval(update, 1000);
}

async function bootstrap() {
  refreshIcons();
  bindNavigation();
  bindLogout();
  bindSwitchControl(state);
  bindTimerForm(state);
  bindScheduleForm(state);
  bindBatteryControls(state);
  bindActivityControls(state);

  // Verify authenticated session & acquire CSRF token
  try {
    const meRes = await api.me();
    state.user = meRes.data.user;
    state.sessionExpiresAt = meRes.data.expires_at;
    setCsrfToken(meRes.data.csrf_token);

    const usernameEl = document.getElementById('sidebar-username');
    const avatarEl = document.getElementById('sidebar-avatar');
    if (usernameEl) usernameEl.textContent = state.user.username;
    if (avatarEl) avatarEl.textContent = String(state.user.username || 'A').charAt(0).toUpperCase();
  } catch {
    window.location.href = '/login.html';
    return;
  }

  startClocks();

  // Load initial data in parallel
  await Promise.allSettled([
    loadSettings(state),
    loadTimers(state),
    loadSchedules(state),
    loadBatteryData(state),
    loadActivityLogs(state, 1)
  ]);

  // Connect native WebSocket for realtime updates
  const wsClient = createWebSocketClient({
    onEvent: handleWsEvent,
    onStatusChange: (status) => {
      state.wsStatus = status;
      renderDeviceOverview(state);
    }
  });
  wsClient.connect();

  window.addEventListener('beforeunload', () => wsClient.disconnect());
}

bootstrap();

