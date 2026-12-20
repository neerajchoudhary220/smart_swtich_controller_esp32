import { api } from './api.js';
import {
  el,
  clearChildren,
  formatDateTime,
  confirmAction,
  setFormError,
  showToast,
  statusBadgeClass,
  refreshIcons
} from './ui.js';

const WEEKDAY_NAMES = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun'
};

function describeSchedule(schedule) {
  const timeShort = String(schedule.scheduled_time || '').slice(0, 5);
  if (schedule.type === 'once') {
    return `Once on ${schedule.scheduled_date} at ${timeShort}`;
  }
  if (schedule.type === 'daily') {
    return `Daily at ${timeShort}`;
  }
  if (schedule.type === 'weekdays') {
    const names = (schedule.weekdays || []).map((d) => WEEKDAY_NAMES[d] || d).join(', ');
    return `${names || 'Weekdays'} at ${timeShort}`;
  }
  return timeShort;
}

function updateScheduleTypeFields() {
  const type = document.getElementById('schedule-type').value;
  document.getElementById('schedule-date-group').classList.toggle('hidden', type !== 'once');
  document.getElementById('schedule-weekdays-group').classList.toggle('hidden', type !== 'weekdays');
}

function resetScheduleForm() {
  const form = document.getElementById('schedule-form');
  form.reset();
  document.getElementById('schedule-edit-id').value = '';
  document.getElementById('schedule-form-heading').textContent = 'Create Schedule';
  document.getElementById('schedule-submit-label').textContent = 'Save Schedule';
  document.getElementById('schedule-cancel-edit-btn').classList.add('hidden');
  document.getElementById('schedule-time').value = '06:00';
  document.getElementById('schedule-enabled').checked = true;
  for (const cb of document.querySelectorAll('#schedule-weekdays-group input[type="checkbox"]')) {
    cb.checked = false;
  }
  setFormError('schedule-form-error', '');
  updateScheduleTypeFields();
}

function populateScheduleForm(schedule) {
  document.getElementById('schedule-edit-id').value = String(schedule.id);
  document.getElementById('schedule-name').value = schedule.name;
  document.getElementById('schedule-type').value = schedule.type;
  document.getElementById('schedule-action').value = String(schedule.action);
  document.getElementById('schedule-time').value = String(schedule.scheduled_time || '').slice(0, 5);
  document.getElementById('schedule-date').value = schedule.scheduled_date || '';
  document.getElementById('schedule-enabled').checked = Boolean(schedule.enabled);

  const selected = new Set(schedule.weekdays || []);
  for (const cb of document.querySelectorAll('#schedule-weekdays-group input[type="checkbox"]')) {
    cb.checked = selected.has(Number(cb.value));
  }

  document.getElementById('schedule-form-heading').textContent = 'Edit Schedule';
  document.getElementById('schedule-submit-label').textContent = 'Update Schedule';
  document.getElementById('schedule-cancel-edit-btn').classList.remove('hidden');
  setFormError('schedule-form-error', '');
  updateScheduleTypeFields();
  document.getElementById('schedule-name').focus();
}

export function renderSchedules(state) {
  const listEl = document.getElementById('schedules-list');
  const countBadge = document.getElementById('schedules-count-badge');
  const tz = state.timezone || 'Asia/Kolkata';

  const schedules = state.schedules || [];
  if (countBadge) {
    countBadge.textContent = String(schedules.length);
  }
  if (!listEl) {
    return;
  }

  clearChildren(listEl);

  if (schedules.length === 0) {
    listEl.appendChild(
      el('div', { className: 'empty-state' }, [
        el('i', { 'data-lucide': 'calendar-clock' }),
        el('span', { text: 'No schedules configured yet. Add a daily, weekday, or one-time schedule.' })
      ])
    );
    refreshIcons();
    return;
  }

  for (const schedule of schedules) {
    const isOnAction = Number(schedule.action) === 1;
    const toggleInput = el('input', {
      type: 'checkbox',
      checked: Boolean(schedule.enabled),
      'aria-label': `Toggle schedule ${schedule.name}`,
      onChange: async (e) => {
        const nextEnabled = e.target.checked;
        try {
          await api.toggleSchedule(schedule.id, nextEnabled);
          showToast(
            `Schedule "${schedule.name}" ${nextEnabled ? 'enabled' : 'disabled'}.`,
            'info'
          );
        } catch (err) {
          e.target.checked = !nextEnabled;
          showToast(err.message || 'Could not update schedule.', 'error');
        }
      }
    });

    const metaNodes = [
      el('span', {
        className: isOnAction ? 'badge badge-online' : 'badge badge-neutral',
        text: isOnAction ? 'Turn ON' : 'Turn OFF'
      }),
      el('span', { text: describeSchedule(schedule) }),
      el('span', {
        className: 'tabular',
        text: schedule.next_run_at
          ? `Next: ${formatDateTime(schedule.next_run_at, schedule.timezone || tz)}`
          : 'No upcoming run'
      })
    ];

    if (schedule.last_execution_status) {
      metaNodes.push(
        el('span', {
          className: `badge ${statusBadgeClass(schedule.last_execution_status)}`,
          text: `Last: ${schedule.last_execution_status}`
        })
      );
    }

    listEl.appendChild(
      el('div', { className: 'list-card' }, [
        el('div', { className: 'list-card-main' }, [
          el('div', { className: 'list-card-title', text: schedule.name }),
          el('div', { className: 'list-card-meta', style: 'margin-top:6px;' }, metaNodes)
        ]),
        el('div', { className: 'list-card-actions' }, [
          el('label', { className: 'toggle-switch', title: schedule.enabled ? 'Enabled' : 'Disabled' }, [
            toggleInput,
            el('span', { className: 'toggle-slider' })
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Edit',
            onClick: () => populateScheduleForm(schedule)
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: 'Delete',
            onClick: async () => {
              const ok = await confirmAction({
                title: 'Delete Schedule',
                message: `Delete schedule "${schedule.name}"? This cannot be undone.`,
                confirmLabel: 'Delete',
                danger: true
              });
              if (!ok) return;
              try {
                await api.deleteSchedule(schedule.id);
                if (document.getElementById('schedule-edit-id').value === String(schedule.id)) {
                  resetScheduleForm();
                }
                showToast(`Schedule "${schedule.name}" deleted.`, 'info');
              } catch (err) {
                showToast(err.message || 'Could not delete schedule.', 'error');
              }
            }
          })
        ])
      ])
    );
  }
}

export async function loadSchedules(state) {
  const res = await api.getSchedules();
  state.schedules = res.data || [];
  renderSchedules(state);
}

export function bindScheduleForm(state) {
  const form = document.getElementById('schedule-form');
  const typeSelect = document.getElementById('schedule-type');
  const cancelEditBtn = document.getElementById('schedule-cancel-edit-btn');

  if (!form) return;

  typeSelect.addEventListener('change', updateScheduleTypeFields);
  cancelEditBtn.addEventListener('click', resetScheduleForm);
  updateScheduleTypeFields();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError('schedule-form-error', '');

    const editId = document.getElementById('schedule-edit-id').value;
    const name = document.getElementById('schedule-name').value.trim();
    const type = typeSelect.value;
    const action = Number(document.getElementById('schedule-action').value);
    const scheduledTime = document.getElementById('schedule-time').value;
    const scheduledDate = document.getElementById('schedule-date').value || null;
    const enabled = document.getElementById('schedule-enabled').checked;

    const weekdays =
      type === 'weekdays'
        ? [...document.querySelectorAll('#schedule-weekdays-group input[type="checkbox"]:checked')].map(
            (cb) => Number(cb.value)
          )
        : null;

    if (!name) {
      setFormError('schedule-form-error', 'Please enter a schedule name.');
      return;
    }
    if (!scheduledTime) {
      setFormError('schedule-form-error', 'Please choose an execution time.');
      return;
    }
    if (type === 'once' && !scheduledDate) {
      setFormError('schedule-form-error', 'Please choose a date for a one-time schedule.');
      return;
    }
    if (type === 'weekdays' && (!weekdays || weekdays.length === 0)) {
      setFormError('schedule-form-error', 'Select at least one weekday.');
      return;
    }

    const payload = {
      name,
      type,
      action,
      timezone: state.timezone || 'Asia/Kolkata',
      scheduled_time: scheduledTime,
      scheduled_date: type === 'once' ? scheduledDate : null,
      weekdays,
      enabled
    };

    const submitBtn = document.getElementById('schedule-submit-btn');
    submitBtn.disabled = true;

    try {
      if (editId) {
        await api.updateSchedule(editId, payload);
        showToast(`Schedule "${name}" updated.`, 'success');
      } else {
        await api.createSchedule(payload);
        showToast(`Schedule "${name}" created.`, 'success');
      }
      resetScheduleForm();
      await loadSchedules(state);
    } catch (err) {
      setFormError('schedule-form-error', err.message || 'Failed to save schedule.');
    } finally {
      submitBtn.disabled = false;
    }
  });
}

