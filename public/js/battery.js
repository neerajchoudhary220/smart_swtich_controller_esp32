import { api } from './api.js';
import {
  el,
  clearChildren,
  formatDateTime,
  confirmAction,
  setFormError,
  showToast,
  refreshIcons
} from './ui.js';

function batteryColorClass(level) {
  if (level === null || level === undefined || Number.isNaN(Number(level))) {
    return '';
  }
  const n = Number(level);
  if (n <= 20) return 'level-red';
  if (n <= 40) return 'level-orange';
  if (n <= 60) return 'level-yellow';
  return 'level-green';
}

function freshnessLabel(status) {
  if (status === 'recent') return { text: 'Recent', cls: 'badge-online' };
  if (status === 'stale') return { text: 'Stale', cls: 'badge-offline' };
  return { text: 'No Data', cls: 'badge-neutral' };
}

function getDisplayBatterySource(state) {
  const sim = state.battery.simulator;
  if (sim?.active) {
    return {
      isSimulator: true,
      deviceName: `Simulator (${sim.mobile_device_id})`,
      deviceId: sim.mobile_device_id,
      batteryLevel: Number(sim.battery_level),
      isCharging: Boolean(sim.is_charging),
      lastReceivedAt: sim.last_evaluated_at,
      freshness: 'recent'
    };
  }
  const primary = state.battery.devices?.[0] || null;
  if (!primary) {
    return {
      isSimulator: false,
      deviceName: 'No Mobile Connected',
      deviceId: 'mobile-001',
      batteryLevel: null,
      isCharging: false,
      lastReceivedAt: null,
      freshness: 'no_data'
    };
  }
  return {
    isSimulator: false,
    deviceName: primary.device_name || primary.device_id,
    deviceId: primary.device_id,
    batteryLevel: Number(primary.battery_level),
    isCharging: Boolean(primary.is_charging),
    lastReceivedAt: primary.last_received_at,
    freshness: primary.freshness_status || 'no_data'
  };
}

export function renderBatteryMonitor(state) {
  const tz = state.timezone || 'Asia/Kolkata';
  const src = getDisplayBatterySource(state);
  const sim = state.battery.simulator;
  const settings = state.battery.settings;
  const espDevice = state.device;

  const sourceBadge = document.getElementById('battery-source-badge');
  const deviceNameEl = document.getElementById('battery-device-name');
  const fillEl = document.getElementById('battery-indicator-fill');
  const overlayEl = document.getElementById('battery-overlay-percent');
  const percentBigEl = document.getElementById('battery-percent-big');
  const chargeBadge = document.getElementById('battery-charging-badge');
  const freshnessBadge = document.getElementById('battery-freshness-badge');
  const lastSeenEl = document.getElementById('battery-last-received');
  const espStateEl = document.getElementById('battery-esp-switch-state');
  const autoStatusEl = document.getElementById('battery-automation-status');
  const masterToggle = document.getElementById('battery-master-toggle');
  const staleInput = document.getElementById('battery-stale-timeout');

  if (!fillEl) return;

  if (sourceBadge) {
    if (src.isSimulator) {
      sourceBadge.textContent =
        sim.mode === 'hardware' ? 'SIMULATOR · HARDWARE TEST' : 'SIMULATOR · PREVIEW';
      sourceBadge.className = sim.mode === 'hardware' ? 'badge badge-pending' : 'badge badge-info';
    } else {
      sourceBadge.textContent = 'LIVE MOBILE';
      sourceBadge.className = 'badge badge-neutral';
    }
  }

  deviceNameEl.textContent = src.deviceName;

  if (src.batteryLevel === null) {
    fillEl.style.width = '0%';
    fillEl.className = 'battery-fill';
    overlayEl.textContent = '--%';
    percentBigEl.textContent = 'No Data';
  } else {
    const lvl = Math.max(0, Math.min(100, src.batteryLevel));
    fillEl.style.width = `${lvl}%`;
    fillEl.className = `battery-fill ${batteryColorClass(lvl)}${src.isCharging ? ' is-charging' : ''}`;
    overlayEl.textContent = `${lvl}%`;
    percentBigEl.textContent = `${lvl}%`;
  }

  if (src.batteryLevel === null) {
    chargeBadge.textContent = 'Unknown';
    chargeBadge.className = 'badge badge-neutral';
  } else if (src.isCharging) {
    chargeBadge.textContent = 'Charging';
    chargeBadge.className = 'badge badge-online';
  } else {
    chargeBadge.textContent = 'Discharging';
    chargeBadge.className = 'badge badge-neutral';
  }

  const fresh = freshnessLabel(src.freshness);
  freshnessBadge.textContent = src.isSimulator ? 'Simulated (Live)' : fresh.text;
  freshnessBadge.className = `badge ${src.isSimulator ? 'badge-info' : fresh.cls}`;

  lastSeenEl.textContent = src.lastReceivedAt ? formatDateTime(src.lastReceivedAt, tz) : '—';

  if (!espDevice) {
    espStateEl.textContent = 'Unknown';
  } else if (!espDevice.online) {
    espStateEl.textContent = `Offline (Last: ${Number(espDevice.last_confirmed_state) === 1 ? 'ON' : 'OFF'})`;
  } else {
    espStateEl.textContent = Number(espDevice.last_confirmed_state) === 1 ? 'ON (GPIO21 HIGH)' : 'OFF (GPIO21 LOW)';
  }

  if (settings) {
    if (masterToggle) masterToggle.checked = Boolean(settings.enabled);
    if (autoStatusEl) {
      autoStatusEl.textContent = settings.enabled ? 'Enabled' : 'Disabled';
      autoStatusEl.className = settings.enabled ? 'badge badge-online' : 'badge badge-offline';
    }
    if (staleInput && document.activeElement !== staleInput) {
      staleInput.value = String(settings.stale_timeout_seconds);
    }
  }
}

export function renderBatterySimulator(state) {
  const sim = state.battery.simulator;
  if (!sim) return;

  const activeToggle = document.getElementById('sim-active-toggle');
  const modePreviewBtn = document.getElementById('sim-mode-preview-btn');
  const modeHardwareBtn = document.getElementById('sim-mode-hardware-btn');
  const hwWarning = document.getElementById('sim-hardware-warning');
  const slider = document.getElementById('sim-level-slider');
  const numInput = document.getElementById('sim-level-input');
  const chargeToggle = document.getElementById('sim-charging-toggle');
  const directionSelect = document.getElementById('sim-direction-select');
  const intervalInput = document.getElementById('sim-interval-input');
  const startBtn = document.getElementById('sim-start-btn');
  const pauseBtn = document.getElementById('sim-pause-btn');
  const statusBadge = document.getElementById('sim-status-badge');
  const virtualSwitchEl = document.getElementById('sim-virtual-switch');
  const lastSummaryEl = document.getElementById('sim-last-summary');

  if (!activeToggle) return;

  activeToggle.checked = Boolean(sim.active);
  modePreviewBtn.className = `btn btn-sm sim-mode-btn${sim.mode === 'preview' ? ' active-preview' : ''}`;
  modeHardwareBtn.className = `btn btn-sm sim-mode-btn${sim.mode === 'hardware' ? ' active-hardware' : ''}`;
  hwWarning.classList.toggle('hidden', sim.mode !== 'hardware');

  if (document.activeElement !== slider) {
    slider.value = String(sim.battery_level);
  }
  if (document.activeElement !== numInput) {
    numInput.value = String(sim.battery_level);
  }
  chargeToggle.checked = Boolean(sim.is_charging);
  directionSelect.value = sim.direction || 'charge';
  if (document.activeElement !== intervalInput) {
    intervalInput.value = String(sim.interval_ms || 1000);
  }

  if (!sim.active) {
    statusBadge.textContent = 'OFF';
    statusBadge.className = 'badge badge-neutral';
  } else if (sim.running) {
    statusBadge.textContent = sim.direction === 'charge' ? 'Auto Charging' : 'Auto Discharging';
    statusBadge.className = 'badge badge-online';
  } else if (sim.paused) {
    statusBadge.textContent = 'Paused';
    statusBadge.className = 'badge badge-pending';
  } else {
    statusBadge.textContent = 'Active (Manual)';
    statusBadge.className = 'badge badge-info';
  }

  startBtn.disabled = Boolean(sim.running);
  pauseBtn.disabled = !sim.active || !sim.running;

  if (sim.mode === 'hardware') {
    const dev = state.device;
    virtualSwitchEl.textContent = dev?.online
      ? `Actual Hardware: ${Number(dev.last_confirmed_state) === 1 ? 'ON' : 'OFF'}`
      : 'Actual Hardware: Offline';
  } else {
    virtualSwitchEl.textContent =
      sim.virtual_switch_state === null
        ? 'No rule triggered yet'
        : `Virtual Switch: ${sim.virtual_switch_state === 1 ? 'ON' : 'OFF'}`;
  }

  lastSummaryEl.textContent = sim.last_action_summary || '—';
}

function resetBatteryRuleForm() {
  const form = document.getElementById('battery-rule-form');
  if (!form) return;
  form.reset();
  document.getElementById('battery-rule-edit-id').value = '';
  document.getElementById('battery-rule-form-heading').textContent = 'Create Automation Rule';
  document.getElementById('battery-rule-submit-label').textContent = 'Save Rule';
  document.getElementById('battery-rule-cancel-edit').classList.add('hidden');
  document.getElementById('battery-rule-mobile-id').value = 'mobile-001';
  document.getElementById('battery-rule-operator').value = '>=';
  document.getElementById('battery-rule-threshold').value = '90';
  document.getElementById('battery-rule-action').value = '0';
  document.getElementById('battery-rule-enabled').checked = true;
  setFormError('battery-rule-error', '');
}

function populateBatteryRuleForm(rule) {
  document.getElementById('battery-rule-edit-id').value = String(rule.id);
  document.getElementById('battery-rule-name').value = rule.name;
  document.getElementById('battery-rule-mobile-id').value = rule.mobile_device_id;
  document.getElementById('battery-rule-target-id').value = rule.target_device_id;
  document.getElementById('battery-rule-operator').value = rule.comparison_operator;
  document.getElementById('battery-rule-threshold').value = String(rule.battery_threshold);
  document.getElementById('battery-rule-action').value = String(rule.action);
  document.getElementById('battery-rule-enabled').checked = Boolean(rule.enabled);

  document.getElementById('battery-rule-form-heading').textContent = 'Edit Automation Rule';
  document.getElementById('battery-rule-submit-label').textContent = 'Update Rule';
  document.getElementById('battery-rule-cancel-edit').classList.remove('hidden');
  setFormError('battery-rule-error', '');
  document.getElementById('battery-rule-name').focus();
}

export function renderBatteryRules(state) {
  const listEl = document.getElementById('battery-rules-list');
  const countBadge = document.getElementById('battery-rules-count');
  const targetSelect = document.getElementById('battery-rule-target-id');

  if (targetSelect && state.devices?.length) {
    const prevVal = targetSelect.value;
    clearChildren(targetSelect);
    for (const dev of state.devices) {
      targetSelect.appendChild(
        el('option', { value: dev.device_id, text: `${dev.device_name} (${dev.device_id})` })
      );
    }
    if (prevVal && state.devices.some((d) => d.device_id === prevVal)) {
      targetSelect.value = prevVal;
    }
  }

  const rules = state.battery.rules || [];
  if (countBadge) countBadge.textContent = String(rules.length);
  if (!listEl) return;

  clearChildren(listEl);

  if (rules.length === 0) {
    listEl.appendChild(
      el('div', { className: 'empty-state' }, [
        el('i', { 'data-lucide': 'battery-charging' }),
        el('span', { text: 'No battery automation rules yet. Add a rule like Battery >= 90% → OFF.' })
      ])
    );
    refreshIcons();
    return;
  }

  for (const rule of rules) {
    const isOn = Number(rule.action) === 1;
    const evalState = rule.evaluation;
    const matched = Boolean(evalState?.matched);

    const toggleInput = el('input', {
      type: 'checkbox',
      checked: Boolean(rule.enabled),
      'aria-label': `Toggle rule ${rule.name}`,
      onChange: async (e) => {
        const nextEnabled = e.target.checked;
        try {
          await api.toggleBatteryRule(rule.id, nextEnabled);
          showToast(`Rule "${rule.name}" ${nextEnabled ? 'enabled' : 'disabled'}.`, 'info');
        } catch (err) {
          e.target.checked = !nextEnabled;
          showToast(err.message || 'Could not update rule.', 'error', 5000);
        }
      }
    });

    listEl.appendChild(
      el('div', { className: 'list-card' }, [
        el('div', { className: 'list-card-main' }, [
          el('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
            el('span', { className: 'list-card-title', text: rule.name }),
            el('span', {
              className: `rule-eval-badge ${matched ? 'matched' : 'idle'}`,
              text: matched ? 'Satisfied' : 'Not matched'
            })
          ]),
          el('div', { className: 'list-card-meta', style: 'margin-top:6px;' }, [
            el('span', {
              className: 'badge badge-info mono',
              text: `Battery ${rule.comparison_operator} ${rule.battery_threshold}%`
            }),
            el('span', {
              className: isOn ? 'badge badge-online' : 'badge badge-neutral',
              text: isOn ? 'Switch ON' : 'Switch OFF'
            }),
            el('span', { className: 'mono', text: `${rule.mobile_device_id} → ${rule.target_device_id}` })
          ])
        ]),
        el('div', { className: 'list-card-actions' }, [
          el('label', { className: 'toggle-switch', title: rule.enabled ? 'Enabled' : 'Disabled' }, [
            toggleInput,
            el('span', { className: 'toggle-slider' })
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Edit',
            onClick: () => populateBatteryRuleForm(rule)
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: 'Delete',
            onClick: async () => {
              const ok = await confirmAction({
                title: 'Delete Automation Rule',
                message: `Delete battery rule "${rule.name}"?`,
                confirmLabel: 'Delete',
                danger: true
              });
              if (!ok) return;
              try {
                await api.deleteBatteryRule(rule.id);
                if (document.getElementById('battery-rule-edit-id').value === String(rule.id)) {
                  resetBatteryRuleForm();
                }
                showToast(`Rule "${rule.name}" deleted.`, 'info');
              } catch (err) {
                showToast(err.message || 'Could not delete rule.', 'error');
              }
            }
          })
        ])
      ])
    );
  }
}

export function renderBatterySection(state) {
  renderBatteryMonitor(state);
  renderBatterySimulator(state);
  renderBatteryRules(state);
}

export async function loadBatteryData(state) {
  const [devicesRes, rulesRes, settingsRes, simRes] = await Promise.all([
    api.getBatteryDevices(),
    api.getBatteryRules(),
    api.getBatterySettings(),
    api.getBatterySimulator()
  ]);
  state.battery.devices = devicesRes.data || [];
  state.battery.rules = rulesRes.data || [];
  state.battery.settings = settingsRes.data || null;
  state.battery.simulator = simRes.data || null;
  renderBatterySection(state);
}

export function bindBatteryControls(state) {
  // Master automation toggle
  const masterToggle = document.getElementById('battery-master-toggle');
  masterToggle?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    try {
      const res = await api.updateBatterySettings({ enabled });
      state.battery.settings = res.data;
      renderBatteryMonitor(state);
      showToast(`Battery automation ${enabled ? 'enabled' : 'disabled'}.`, 'info');
    } catch (err) {
      e.target.checked = !enabled;
      showToast(err.message || 'Could not update automation setting.', 'error');
    }
  });

  // Stale timeout save
  const saveStaleBtn = document.getElementById('battery-save-stale-btn');
  saveStaleBtn?.addEventListener('click', async () => {
    const seconds = Number(document.getElementById('battery-stale-timeout').value);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) {
      showToast('Stale timeout must be between 1 and 86400 seconds.', 'error');
      return;
    }
    try {
      const res = await api.updateBatterySettings({ stale_timeout_seconds: seconds });
      state.battery.settings = res.data;
      showToast('Stale timeout updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update timeout.', 'error');
    }
  });

  // Rule form
  const ruleForm = document.getElementById('battery-rule-form');
  document.getElementById('battery-rule-cancel-edit')?.addEventListener('click', resetBatteryRuleForm);

  ruleForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError('battery-rule-error', '');

    const editId = document.getElementById('battery-rule-edit-id').value;
    const payload = {
      name: document.getElementById('battery-rule-name').value.trim(),
      mobile_device_id: document.getElementById('battery-rule-mobile-id').value.trim(),
      target_device_id: document.getElementById('battery-rule-target-id').value || state.device?.device_id || 'ESP32-001',
      comparison_operator: document.getElementById('battery-rule-operator').value,
      battery_threshold: Number(document.getElementById('battery-rule-threshold').value),
      action: Number(document.getElementById('battery-rule-action').value),
      enabled: document.getElementById('battery-rule-enabled').checked
    };

    if (!payload.name) {
      setFormError('battery-rule-error', 'Please enter a rule name.');
      return;
    }
    if (!payload.mobile_device_id) {
      setFormError('battery-rule-error', 'Please enter a mobile device ID.');
      return;
    }
    if (Number.isNaN(payload.battery_threshold) || payload.battery_threshold < 0 || payload.battery_threshold > 100) {
      setFormError('battery-rule-error', 'Threshold must be between 0 and 100.');
      return;
    }

    const btn = document.getElementById('battery-rule-submit-btn');
    btn.disabled = true;
    try {
      if (editId) {
        await api.updateBatteryRule(editId, payload);
        showToast(`Rule "${payload.name}" updated.`, 'success');
      } else {
        await api.createBatteryRule(payload);
        showToast(`Rule "${payload.name}" created.`, 'success');
      }
      resetBatteryRuleForm();
    } catch (err) {
      setFormError('battery-rule-error', err.message || 'Failed to save rule.');
    } finally {
      btn.disabled = false;
    }
  });

  // ---- Simulator Controls ----
  const activeToggle = document.getElementById('sim-active-toggle');
  activeToggle?.addEventListener('change', async (e) => {
    const active = e.target.checked;
    try {
      if (active) {
        await api.patchBatterySimulator({ active: true });
        showToast('Battery simulator enabled (Preview Mode).', 'info');
      } else {
        await api.stopBatterySimulator();
        showToast('Battery simulator disabled. Real mobile monitoring restored.', 'info');
      }
    } catch (err) {
      e.target.checked = !active;
      showToast(err.message || 'Simulator toggle failed.', 'error');
    }
  });

  document.getElementById('sim-mode-preview-btn')?.addEventListener('click', async () => {
    try {
      await api.patchBatterySimulator({ mode: 'preview' });
      showToast('Simulator switched to Preview Mode (no physical commands).', 'info');
    } catch (err) {
      showToast(err.message || 'Could not switch mode.', 'error');
    }
  });

  document.getElementById('sim-mode-hardware-btn')?.addEventListener('click', async () => {
    if (state.battery.simulator?.mode === 'hardware') return;
    const ok = await confirmAction({
      title: 'Enable Hardware Test Mode?',
      message:
        'WARNING: Simulated battery values will send REAL ON/OFF commands to your physical ESP32 switch (GPIO21). Continue?',
      confirmLabel: 'Enable Hardware Test Mode',
      danger: true
    });
    if (!ok) return;
    try {
      await api.patchBatterySimulator({ mode: 'hardware', confirm_hardware_mode: true });
      showToast('Hardware Test Mode enabled! Physical ESP32 control is active.', 'warning', 5000);
    } catch (err) {
      showToast(err.message || 'Could not enable Hardware Test Mode.', 'error');
    }
  });

  async function applySimLevel(nextLevel) {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(nextLevel))));
    try {
      await api.patchBatterySimulator({ active: true, battery_level: clamped });
    } catch (err) {
      showToast(err.message || 'Could not update simulated level.', 'error');
    }
  }

  let sliderDebounce = null;
  document.getElementById('sim-level-slider')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    const numInput = document.getElementById('sim-level-input');
    if (numInput) numInput.value = String(val);
    clearTimeout(sliderDebounce);
    sliderDebounce = setTimeout(() => applySimLevel(val), 80);
  });

  document.getElementById('sim-level-input')?.addEventListener('change', (e) => {
    applySimLevel(e.target.value);
  });

  document.getElementById('sim-dec-btn')?.addEventListener('click', () => {
    const current = state.battery.simulator?.battery_level ?? 50;
    applySimLevel(current - 1);
  });

  document.getElementById('sim-inc-btn')?.addEventListener('click', () => {
    const current = state.battery.simulator?.battery_level ?? 50;
    applySimLevel(current + 1);
  });

  document.getElementById('sim-charging-toggle')?.addEventListener('change', async (e) => {
    try {
      await api.patchBatterySimulator({ is_charging: e.target.checked });
    } catch (err) {
      e.target.checked = !e.target.checked;
      showToast(err.message || 'Could not update charging toggle.', 'error');
    }
  });

  document.getElementById('sim-direction-select')?.addEventListener('change', async (e) => {
    try {
      await api.patchBatterySimulator({ direction: e.target.value });
    } catch (err) {
      showToast(err.message || 'Could not update simulation direction.', 'error');
    }
  });

  document.getElementById('sim-interval-input')?.addEventListener('change', async (e) => {
    const intervalMs = Number(e.target.value);
    if (!Number.isInteger(intervalMs) || intervalMs < 200 || intervalMs > 60000) {
      showToast('Interval must be between 200 and 60000 ms.', 'error');
      return;
    }
    try {
      await api.patchBatterySimulator({ interval_ms: intervalMs });
    } catch (err) {
      showToast(err.message || 'Could not update interval.', 'error');
    }
  });

  document.getElementById('sim-start-btn')?.addEventListener('click', async () => {
    const direction = document.getElementById('sim-direction-select').value;
    const intervalMs = Number(document.getElementById('sim-interval-input').value || 1000);
    const level = Number(document.getElementById('sim-level-input').value ?? 50);
    const mode = state.battery.simulator?.mode || 'preview';

    try {
      await api.startBatterySimulator({
        mode,
        confirm_hardware_mode: mode === 'hardware',
        direction,
        interval_ms: intervalMs,
        battery_level: level,
        auto_run: true
      });
      showToast(`Auto ${direction === 'charge' ? 'charging' : 'discharging'} started.`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not start simulator.', 'error');
    }
  });

  document.getElementById('sim-pause-btn')?.addEventListener('click', async () => {
    try {
      await api.pauseBatterySimulator();
      showToast('Simulator paused.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not pause simulator.', 'error');
    }
  });

  document.getElementById('sim-reset-btn')?.addEventListener('click', async () => {
    try {
      await api.resetBatterySimulator();
      showToast('Simulator reset to 50%.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not reset simulator.', 'error');
    }
  });
}

