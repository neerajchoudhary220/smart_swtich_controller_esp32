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
  if (status === 'recent') return { text: 'Active (Recent)', cls: 'badge-online' };
  if (status === 'stale') return { text: 'Stale', cls: 'badge-offline' };
  return { text: 'No Data', cls: 'badge-neutral' };
}

function formatTimeAgo(isoString, nowMs = Date.now()) {
  if (!isoString) return 'No request received yet';
  const ts = new Date(isoString).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  if (m < 60) return `${m}m ${s}s ago`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return `${h}h ${rm}m ago`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h ago`;
}

function computeFreshness(isoString, staleTimeoutSeconds, nowMs = Date.now()) {
  if (!isoString) return 'no_data';
  const ts = new Date(isoString).getTime();
  if (Number.isNaN(ts)) return 'no_data';
  return nowMs - ts <= (staleTimeoutSeconds || 300) * 1000 ? 'recent' : 'stale';
}

export function renderBatteryMonitor(state) {
  const tz = state.timezone || 'Asia/Kolkata';
  const devices = state.battery.devices || [];
  const mobile = devices[0] || null;
  const settings = state.battery.settings;
  const espDevice = state.device;

  const deviceNameEl = document.getElementById('battery-device-name');
  const deviceSubEl = document.getElementById('battery-device-subtitle');
  const fillEl = document.getElementById('battery-indicator-fill');
  const overlayEl = document.getElementById('battery-overlay-percent');
  const percentBigEl = document.getElementById('battery-percent-big');
  const chargeBadge = document.getElementById('battery-charging-badge');
  const lastSeenEl = document.getElementById('battery-last-received');
  const espStateEl = document.getElementById('battery-esp-switch-state');
  const autoStatusEl = document.getElementById('battery-automation-status');
  const masterToggle = document.getElementById('battery-master-toggle');
  const staleInput = document.getElementById('battery-stale-timeout');
  const multiDevicesEl = document.getElementById('battery-all-devices-list');

  if (!fillEl) return;

  if (!mobile) {
    deviceNameEl.textContent = 'No Mobile Connected';
    if (deviceSubEl) {
      deviceSubEl.textContent = 'Waiting for MacroDroid POST /api/battery/update request';
    }
    fillEl.style.width = '0%';
    fillEl.className = 'battery-fill';
    overlayEl.textContent = '--%';
    percentBigEl.textContent = 'No Data';
    chargeBadge.textContent = 'Unknown';
    chargeBadge.className = 'badge badge-neutral';
    lastSeenEl.textContent = '—';
  } else {
    const lvl = Math.max(0, Math.min(100, Number(mobile.battery_level)));
    const isCharging = Boolean(mobile.is_charging);

    deviceNameEl.textContent = mobile.device_name || mobile.device_id;
    if (deviceSubEl) {
      deviceSubEl.textContent = `Device ID: ${mobile.device_id} · Live via MacroDroid`;
    }
    fillEl.style.width = `${lvl}%`;
    fillEl.className = `battery-fill ${batteryColorClass(lvl)}${isCharging ? ' is-charging' : ''}`;
    overlayEl.textContent = `${lvl}%`;
    percentBigEl.textContent = `${lvl}%`;

    chargeBadge.textContent = isCharging ? 'Charging' : 'Discharging';
    chargeBadge.className = isCharging ? 'badge badge-online' : 'badge badge-neutral';
    lastSeenEl.textContent = formatDateTime(mobile.last_received_at, tz);
  }

  // Show all known mobile device IDs when more than one row exists (helps catch ID mismatches!)
  if (multiDevicesEl) {
    clearChildren(multiDevicesEl);
    multiDevicesEl.classList.toggle('hidden', devices.length <= 1);
    if (devices.length > 1) {
      for (const dev of devices) {
        const fresh = freshnessLabel(dev.freshness_status);
        multiDevicesEl.appendChild(
          el('div', { className: 'meta-box', style: 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;' }, [
            el('div', {}, [
              el('span', { className: 'mono', style: 'font-weight:700;font-size:12.5px;', text: dev.device_id }),
              el('span', { style: 'font-size:12px;color:var(--text-muted);margin-left:8px;', text: `${dev.battery_level}% · ${formatTimeAgo(dev.last_received_at)}` })
            ]),
            el('span', { className: `badge ${fresh.cls}`, text: fresh.text })
          ])
        );
      }
    }
  }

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

  tickBatteryFreshness(state);
}

/**
 * Updates live "time ago" and Active/Stale freshness badges every second without polling.
 */
export function tickBatteryFreshness(state) {
  const nowMs = Date.now();
  const tz = state.timezone || 'Asia/Kolkata';
  const staleSec = state.battery.settings?.stale_timeout_seconds || 300;
  const devices = state.battery.devices || [];
  let anyStatusChanged = false;

  for (const dev of devices) {
    const nextStatus = computeFreshness(dev.last_received_at, staleSec, nowMs);
    if (dev.freshness_status !== nextStatus) {
      dev.freshness_status = nextStatus;
      anyStatusChanged = true;
    }
  }

  const mobile = devices[0] || null;
  const status = mobile ? mobile.freshness_status : 'no_data';

  // Keep rule badges synced if any mobile transitioned between Active and Stale
  if (anyStatusChanged) {
    renderBatteryRules(state);
  }

  // Overview compact tile
  const overviewVal = document.getElementById('stat-mobile-battery');
  const overviewAge = document.getElementById('stat-mobile-battery-age');
  if (overviewVal && overviewAge) {
    if (!mobile) {
      overviewVal.textContent = 'No Data';
      overviewAge.textContent = 'Waiting for MacroDroid';
    } else {
      const label = status === 'recent' ? 'Active' : 'Stale';
      const charge = mobile.is_charging ? ' ⚡' : '';
      overviewVal.textContent = `${mobile.battery_level}%${charge} · ${label}`;
      overviewAge.textContent = `${formatTimeAgo(mobile.last_received_at, nowMs)} (${formatDateTime(mobile.last_received_at, tz)})`;
    }
  }

  // Battery Monitor live age & badge
  const agoEl = document.getElementById('battery-last-received-ago');
  const freshnessBadge = document.getElementById('battery-freshness-badge');
  if (agoEl) {
    if (!mobile) {
      agoEl.textContent = 'No MacroDroid request received yet';
    } else {
      const ageText = formatTimeAgo(mobile.last_received_at, nowMs);
      agoEl.textContent =
        status === 'recent'
          ? `Active · ${ageText}`
          : `Stale · ${ageText} (limit ${staleSec}s)`;
    }
  }

  if (freshnessBadge) {
    const fresh = freshnessLabel(status);
    freshnessBadge.textContent = fresh.text;
    freshnessBadge.className = `badge ${fresh.cls}`;
  }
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
  const mobileDatalist = document.getElementById('battery-mobile-ids-list');

  if (mobileDatalist) {
    clearChildren(mobileDatalist);
    for (const mob of state.battery.devices || []) {
      mobileDatalist.appendChild(
        el('option', { value: mob.device_id, text: `${mob.device_name || mob.device_id} (${mob.device_id})` })
      );
    }
  }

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
    const matchingMobile = (state.battery.devices || []).find((d) => d.device_id === rule.mobile_device_id);
    const activeOtherMobile = (state.battery.devices || []).find(
      (d) => d.device_id !== rule.mobile_device_id && d.freshness_status === 'recent'
    );

    let evalBadgeText = 'Not matched';
    let evalBadgeClass = 'rule-eval-badge idle';
    let mismatchHint = '';

    if (!rule.enabled) {
      evalBadgeText = 'Disabled';
    } else if (!matchingMobile) {
      evalBadgeText = `No data (${rule.mobile_device_id})`;
      if (activeOtherMobile) {
        mismatchHint = `Active phone ID is "${activeOtherMobile.device_id}" (${activeOtherMobile.battery_level}%). Update Mobile Device ID to match.`;
      }
    } else if (matchingMobile.freshness_status === 'stale') {
      evalBadgeText = `Stale (${rule.mobile_device_id} · ${formatTimeAgo(matchingMobile.last_received_at)})`;
      if (activeOtherMobile) {
        mismatchHint = `Active phone ID is "${activeOtherMobile.device_id}" (${activeOtherMobile.battery_level}%). This rule points to stale ID "${rule.mobile_device_id}".`;
      }
    } else if (matched && evalState?.triggered) {
      evalBadgeText = 'Satisfied · Triggered';
      evalBadgeClass = 'rule-eval-badge matched';
    } else if (matched && evalState?.waiting_to_rearm) {
      evalBadgeText = 'Satisfied · Waiting to re-arm';
      evalBadgeClass = 'rule-eval-badge matched';
    } else if (matched) {
      evalBadgeText = 'Satisfied';
      evalBadgeClass = 'rule-eval-badge matched';
    }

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
            el('span', { className: evalBadgeClass, text: evalBadgeText })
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
          ]),
          mismatchHint
            ? el('div', {
                style: 'font-size:11.5px;color:var(--warning);font-weight:600;margin-top:6px;',
                text: mismatchHint
              })
            : null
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
  renderBatteryRules(state);
}

export async function loadBatteryData(state) {
  const [devicesRes, rulesRes, settingsRes] = await Promise.all([
    api.getBatteryDevices(),
    api.getBatteryRules(),
    api.getBatterySettings()
  ]);
  state.battery.devices = devicesRes.data || [];
  state.battery.rules = rulesRes.data || [];
  state.battery.settings = settingsRes.data || null;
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
      tickBatteryFreshness(state);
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
      const res = editId
        ? await api.updateBatteryRule(editId, payload)
        : await api.createBatteryRule(payload);
      const saved = res.data;
      if (saved?.evaluation?.waiting_to_rearm) {
        showToast(
          `Rule "${payload.name}" saved — battery already matches condition (re-arms once it drops/changes past threshold).`,
          'info',
          5500
        );
      } else {
        showToast(`Rule "${payload.name}" ${editId ? 'updated' : 'created'}.`, 'success');
      }
      resetBatteryRuleForm();
    } catch (err) {
      setFormError('battery-rule-error', err.message || 'Failed to save rule.');
    } finally {
      btn.disabled = false;
    }
  });
}
