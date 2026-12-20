import { api } from './api.js';
import {
  el,
  clearChildren,
  formatCountdown,
  formatDateTime,
  confirmAction,
  setFormError,
  showToast,
  statusBadgeClass,
  refreshIcons
} from './ui.js';

export function renderTimers(state) {
  const listEl = document.getElementById('timers-list');
  const countBadge = document.getElementById('timers-count-badge');
  const overviewList = document.getElementById('overview-active-timers');
  const tz = state.timezone || 'Asia/Kolkata';

  const timers = state.timers || [];
  if (countBadge) {
    countBadge.textContent = String(timers.length);
  }

  // Overview preview (pending/executing timers only)
  if (overviewList) {
    clearChildren(overviewList);
    const activeTimers = timers.filter((t) => t.status === 'pending' || t.status === 'executing').slice(0, 3);
    if (activeTimers.length === 0) {
      overviewList.appendChild(
        el('div', {
          style: 'font-size: 12.5px; color: var(--text-muted); padding: 8px 0;',
          text: 'No active countdown timers.'
        })
      );
    } else {
      for (const timer of activeTimers) {
        overviewList.appendChild(
          el('div', { className: 'meta-box', style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;' }, [
            el('div', { style: 'min-width:0;' }, [
              el('div', { className: 'meta-value', text: timer.name }),
              el('div', {
                style: 'font-size:11px;color:var(--text-muted);',
                text: `Turn ${Number(timer.action) === 1 ? 'ON' : 'OFF'}`
              })
            ]),
            el('span', {
              className: 'tabular mono',
              style: 'font-weight:700;color:var(--accent);font-size:13px;',
              dataset: { countdownTarget: timer.execute_at },
              text: formatCountdown(timer.execute_at)
            })
          ])
        );
      }
    }
  }

  if (!listEl) {
    return;
  }

  clearChildren(listEl);

  if (timers.length === 0) {
    listEl.appendChild(
      el('div', { className: 'empty-state' }, [
        el('i', { 'data-lucide': 'timer' }),
        el('span', { text: 'No countdown timers yet. Create one to schedule an ON/OFF action.' })
      ])
    );
    refreshIcons();
    return;
  }

  for (const timer of timers) {
    const isPending = timer.status === 'pending';
    const isExecuting = timer.status === 'executing';
    const actionLabel = Number(timer.action) === 1 ? 'Turn ON' : 'Turn OFF';

    const metaChildren = [
      el('span', { className: `badge ${statusBadgeClass(timer.status)}`, text: timer.status }),
      el('span', { className: Number(timer.action) === 1 ? 'badge badge-online' : 'badge badge-neutral', text: actionLabel }),
      el('span', { className: 'tabular', text: `Executes: ${formatDateTime(timer.execute_at, tz)}` })
    ];

    if (timer.error_message) {
      metaChildren.push(
        el('span', { style: 'color: var(--danger);', text: timer.error_message })
      );
    }

    const actions = [];
    if (isPending || isExecuting) {
      actions.push(
        el('div', {
          className: 'countdown-display',
          dataset: { countdownTarget: timer.execute_at },
          text: isExecuting ? 'Executing...' : formatCountdown(timer.execute_at)
        })
      );
    }

    if (isPending) {
      actions.push(
        el('button', {
          type: 'button',
          className: 'btn btn-danger btn-sm',
          text: 'Cancel',
          onClick: async () => {
            const ok = await confirmAction({
              title: 'Cancel Timer',
              message: `Cancel countdown timer "${timer.name}"?`,
              confirmLabel: 'Cancel Timer',
              danger: true
            });
            if (!ok) return;
            try {
              await api.cancelTimer(timer.id);
              showToast(`Timer "${timer.name}" cancelled.`, 'info');
            } catch (err) {
              showToast(err.message || 'Could not cancel timer.', 'error');
            }
          }
        })
      );
    }

    listEl.appendChild(
      el('div', { className: 'list-card' }, [
        el('div', { className: 'list-card-main' }, [
          el('div', { className: 'list-card-title', text: timer.name }),
          el('div', { className: 'list-card-meta', style: 'margin-top:6px;' }, metaChildren)
        ]),
        el('div', { className: 'list-card-actions' }, actions)
      ])
    );
  }
}

export function tickTimerCountdowns() {
  const nowMs = Date.now();
  const nodes = document.querySelectorAll('[data-countdown-target]');
  for (const node of nodes) {
    const target = node.dataset.countdownTarget;
    if (!target) continue;
    node.textContent = formatCountdown(target, nowMs);
  }
}

export async function loadTimers(state) {
  const res = await api.getTimers();
  state.timers = res.data || [];
  renderTimers(state);
}

export function bindTimerForm(state) {
  const form = document.getElementById('timer-form');
  if (!form) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError('timer-form-error', '');

    const name = document.getElementById('timer-name').value.trim();
    const hours = Number(document.getElementById('timer-hours').value || 0);
    const minutes = Number(document.getElementById('timer-minutes').value || 0);
    const seconds = Number(document.getElementById('timer-seconds').value || 0);
    const action = Number(document.getElementById('timer-action').value);

    if (!name) {
      setFormError('timer-form-error', 'Please enter a timer name.');
      return;
    }

    if (hours * 3600 + minutes * 60 + seconds < 1) {
      setFormError('timer-form-error', 'Duration must be at least 1 second.');
      return;
    }

    const submitBtn = document.getElementById('timer-submit-btn');
    submitBtn.disabled = true;

    try {
      await api.createTimer({
        name,
        hours,
        minutes,
        seconds,
        action
      });
      form.reset();
      document.getElementById('timer-hours').value = '0';
      document.getElementById('timer-minutes').value = '30';
      document.getElementById('timer-seconds').value = '0';
      showToast(`Timer "${name}" created.`, 'success');
    } catch (err) {
      setFormError('timer-form-error', err.message || 'Failed to create timer.');
    } finally {
      submitBtn.disabled = false;
    }
  });
}

