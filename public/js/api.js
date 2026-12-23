/* Reusable Fetch API client with CSRF token & consistent error handling */

let csrfToken = '';

export function setCsrfToken(token) {
  csrfToken = token || '';
}

export function getCsrfToken() {
  return csrfToken;
}

export class ApiError extends Error {
  constructor(message, status, code, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {})
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.ok) {
    const errObj = payload?.error || {};
    const message = errObj.message || `Request failed (${response.status})`;
    const code = errObj.code || 'HTTP_ERROR';

    if (response.status === 401 && !path.startsWith('/api/auth/login')) {
      window.location.href = '/login.html';
    }

    throw new ApiError(message, response.status, code, errObj.details || null);
  }

  return payload;
}

export const api = {
  // Auth
  login: (username, password) =>
    request('/api/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  me: () => request('/api/auth/me'),

  // Devices
  getDevices: () => request('/api/devices'),
  getDevice: (deviceId) => request(`/api/devices/${encodeURIComponent(deviceId)}`),
  setSwitchState: (deviceId, state) =>
    request(`/api/devices/${encodeURIComponent(deviceId)}/switch`, {
      method: 'POST',
      body: { state: Number(state) ? 1 : 0, pin: 21 }
    }),

  // Timers
  getTimers: () => request('/api/timers'),
  createTimer: (payload) => request('/api/timers', { method: 'POST', body: payload }),
  cancelTimer: (id) => request(`/api/timers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Schedules
  getSchedules: () => request('/api/schedules'),
  createSchedule: (payload) => request('/api/schedules', { method: 'POST', body: payload }),
  updateSchedule: (id, payload) =>
    request(`/api/schedules/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }),
  toggleSchedule: (id, enabled) =>
    request(`/api/schedules/${encodeURIComponent(id)}/toggle`, {
      method: 'PATCH',
      body: { enabled }
    }),
  deleteSchedule: (id) => request(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Activity Logs
  getActivityLogs: (params = {}) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        query.set(k, String(v));
      }
    }
    const qs = query.toString();
    return request(`/api/activity-logs${qs ? `?${qs}` : ''}`);
  },
  deleteActivityLog: (id) =>
    request(`/api/activity-logs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearActivityLogs: (params = {}) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        query.set(k, String(v));
      }
    }
    const qs = query.toString();
    return request(`/api/activity-logs${qs ? `?${qs}` : ''}`, { method: 'DELETE' });
  },

  // Settings
  getSettings: () => request('/api/settings'),

  // Battery Automation
  getBatteryDevices: () => request('/api/battery/devices'),
  getBatteryRules: () => request('/api/battery/rules'),
  createBatteryRule: (payload) => request('/api/battery/rules', { method: 'POST', body: payload }),
  updateBatteryRule: (id, payload) =>
    request(`/api/battery/rules/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }),
  toggleBatteryRule: (id, enabled) =>
    request(`/api/battery/rules/${encodeURIComponent(id)}/toggle`, {
      method: 'PATCH',
      body: { enabled }
    }),
  deleteBatteryRule: (id) =>
    request(`/api/battery/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getBatterySettings: () => request('/api/battery/settings'),
  updateBatterySettings: (payload) =>
    request('/api/battery/settings', { method: 'PATCH', body: payload }),
  getBatterySimulator: () => request('/api/battery/simulator'),
  startBatterySimulator: (payload = {}) =>
    request('/api/battery/simulator/start', { method: 'POST', body: payload }),
  stopBatterySimulator: () => request('/api/battery/simulator/stop', { method: 'POST' }),
  pauseBatterySimulator: () => request('/api/battery/simulator/pause', { method: 'POST' }),
  resetBatterySimulator: () => request('/api/battery/simulator/reset', { method: 'POST' }),
  patchBatterySimulator: (payload) =>
    request('/api/battery/simulator', { method: 'PATCH', body: payload })
};

