import { api } from './api.js';
import { formatDateTime, formatRssi, formatUptime, showToast } from './ui.js';

export function renderDeviceOverview(state) {
  const device = state.device;
  const serverConnected = state.wsStatus === 'connected';
  const tz = state.timezone || 'Asia/Kolkata';

  const headerSubtitle = document.getElementById('header-device-subtitle');
  const headerDeviceBadge = document.getElementById('header-device-badge');
  const headerDeviceStatus = document.getElementById('header-device-status');
  const headerServerBadge = document.getElementById('header-server-badge');
  const headerServerStatus = document.getElementById('header-server-status');
  const serverBanner = document.getElementById('server-disconnect-banner');

  // Server WebSocket status indicator
  if (serverConnected) {
    headerServerBadge.className = 'badge badge-online';
    headerServerStatus.textContent = 'Server Connected';
    serverBanner.classList.add('hidden');
  } else {
    headerServerBadge.className = 'badge badge-offline';
    headerServerStatus.textContent =
      state.wsStatus === 'connecting' ? 'Connecting...' : 'Server Disconnected';
    serverBanner.classList.remove('hidden');
  }

  if (!device) {
    headerSubtitle.textContent = 'No device registered';
    return;
  }

  const isOnline = Boolean(device.online) && serverConnected;
  const isConfirmedOn = Number(device.last_confirmed_state) === 1;
  const pending = device.pending_command || null;

  headerSubtitle.textContent = `${device.device_name} · ${device.device_id}`;

  // Device status badge in header & overview
  const devBadgeClass = device.online && serverConnected ? 'badge badge-online' : 'badge badge-offline';
  const devStatusLabel = !serverConnected ? 'Unknown' : device.online ? 'Online' : 'Offline';

  headerDeviceBadge.className = devBadgeClass;
  headerDeviceStatus.textContent = devStatusLabel;

  const telemetryStatusBadge = document.getElementById('telemetry-status-badge');
  const telemetryStatusText = document.getElementById('telemetry-status-text');
  telemetryStatusBadge.className = devBadgeClass;
  telemetryStatusText.textContent = devStatusLabel;

  // Overview IDs and telemetry
  document.getElementById('overview-device-id-badge').textContent = device.device_id;
  document.getElementById('telemetry-device-name').textContent = device.device_name || '—';
  document.getElementById('stat-device-id').textContent = device.device_id || '—';
  document.getElementById('stat-firmware').textContent = device.firmware_version || '—';
  document.getElementById('stat-ssid').textContent = device.wifi_ssid || '—';
  document.getElementById('stat-ip').textContent = device.ip_address || '—';
  document.getElementById('stat-rssi').textContent = formatRssi(device.rssi);
  document.getElementById('stat-uptime').textContent = device.online ? formatUptime(device.uptime) : '—';
  document.getElementById('stat-last-seen').textContent = formatDateTime(device.last_seen_at, tz);
  document.getElementById('stat-pin').textContent = `GPIO${device.gpio_pin || 21}`;

  // Main switch card
  const switchBtn = document.getElementById('main-switch-btn');
  const switchBtnLabel = document.getElementById('main-switch-btn-label');
  const gpioBadge = document.getElementById('switch-gpio-badge');
  const confirmedText = document.getElementById('switch-confirmed-text');
  const availNote = document.getElementById('switch-availability-note');
  const pendingNotice = document.getElementById('switch-pending-notice');
  const pendingText = document.getElementById('switch-pending-text');
  const offlineNotice = document.getElementById('switch-offline-notice');
  const offlineText = document.getElementById('switch-offline-text');

  gpioBadge.textContent = `GPIO21 ${isConfirmedOn ? 'HIGH' : 'LOW'}`;
  gpioBadge.className = isConfirmedOn ? 'badge badge-online mono' : 'badge badge-neutral mono';

  confirmedText.textContent = isConfirmedOn ? 'Switch ON' : 'Switch OFF';
  confirmedText.className = isConfirmedOn ? 'switch-state-text on' : 'switch-state-text';

  switchBtn.setAttribute('aria-pressed', isConfirmedOn ? 'true' : 'false');
  switchBtn.disabled = !isOnline || Boolean(pending);

  if (pending) {
    switchBtn.className = 'power-button is-pending';
    switchBtnLabel.textContent = pending.desired_state === 1 ? 'TURNING ON' : 'TURNING OFF';
    pendingNotice.classList.remove('hidden');
    pendingText.textContent = `Waiting for ESP32 acknowledgement (${pending.desired_state === 1 ? 'ON' : 'OFF'} · ${pending.source || 'Manual'})...`;
    availNote.textContent = 'Command pending';
    availNote.className = 'badge badge-pending';
  } else {
    pendingNotice.classList.add('hidden');
    switchBtn.className = isConfirmedOn ? 'power-button is-on' : 'power-button is-off';
    switchBtnLabel.textContent = isConfirmedOn ? 'ON' : 'OFF';

    if (!serverConnected) {
      availNote.textContent = 'Server disconnected — controls locked';
      availNote.className = 'badge badge-offline';
    } else if (!device.online) {
      availNote.textContent = 'Last confirmed state (device offline)';
      availNote.className = 'badge badge-offline';
    } else {
      availNote.textContent = 'Confirmed by ESP32';
      availNote.className = 'badge badge-online';
    }
  }

  if (!serverConnected) {
    offlineNotice.classList.remove('hidden');
    offlineText.textContent = 'Server Disconnected. Showing last known confirmed state; controls are disabled.';
  } else if (!device.online) {
    offlineNotice.classList.remove('hidden');
    offlineText.textContent = 'ESP32 is offline. Showing last confirmed state separately from live availability.';
  } else {
    offlineNotice.classList.add('hidden');
  }

  document.getElementById('switch-last-change').textContent = formatDateTime(device.last_state_change_at, tz);
  document.getElementById('switch-last-source').textContent = device.last_command_source || '—';

  // Virtual RGB LED status indicator
  const rgbOrb = document.getElementById('rgb-orb');
  const rgbLabel = document.getElementById('rgb-status-label');
  const rgbDesc = document.getElementById('rgb-status-desc');

  if (!isOnline) {
    rgbOrb.className = 'rgb-orb led-grey';
    rgbLabel.textContent = 'Offline — LED Status Unknown';
    rgbDesc.textContent =
      'Physical red LED behavior (solid vs blinking) cannot be determined remotely while the ESP32 is offline.';
  } else if (isConfirmedOn) {
    rgbOrb.className = 'rgb-orb led-green';
    rgbLabel.textContent = 'Solid Green — ON';
    rgbDesc.textContent = 'Server connected and GPIO21 confirmed HIGH.';
  } else {
    rgbOrb.className = 'rgb-orb led-blue';
    rgbLabel.textContent = 'Solid Blue — OFF';
    rgbDesc.textContent = 'Server connected and GPIO21 confirmed LOW.';
  }
}

export function bindSwitchControl(state) {
  const switchBtn = document.getElementById('main-switch-btn');
  if (!switchBtn) {
    return;
  }

  switchBtn.addEventListener('click', async () => {
    const device = state.device;
    if (!device || state.wsStatus !== 'connected' || !device.online || device.pending_command) {
      return;
    }

    const desiredState = Number(device.last_confirmed_state) === 1 ? 0 : 1;
    switchBtn.disabled = true;

    try {
      await api.setSwitchState(device.device_id, desiredState);
      showToast(`Switch turned ${desiredState === 1 ? 'ON' : 'OFF'} (confirmed by ESP32).`, 'success');
    } catch (err) {
      showToast(err.message || 'Switch command failed.', 'error', 5000);
      // Button state will automatically reflect confirmed state from WebSocket event
      renderDeviceOverview(state);
    }
  });
}

