import { api } from './api.js';
import { el, clearChildren, formatDateTime, refreshIcons } from './ui.js';

function eventBadgeClass(eventType) {
  switch (eventType) {
    case 'device_connected':
    case 'switch_on':
    case 'timer_executed':
    case 'schedule_executed':
      return 'badge-online';
    case 'device_disconnected':
    case 'heartbeat_timeout':
    case 'command_failed':
    case 'auth_failed':
      return 'badge-offline';
    case 'timer_created':
    case 'schedule_created':
      return 'badge-info';
    default:
      return 'badge-neutral';
  }
}

export function renderRecentActivity(state) {
  const container = document.getElementById('overview-recent-activity');
  if (!container) return;

  const tz = state.timezone || 'Asia/Kolkata';
  const items = (state.recentActivity || []).slice(0, 6);
  clearChildren(container);

  if (items.length === 0) {
    container.appendChild(
      el('div', { className: 'empty-state', style: 'padding:16px;' }, [
        el('i', { 'data-lucide': 'activity' }),
        el('span', { text: 'No recent events recorded yet.' })
      ])
    );
    refreshIcons();
    return;
  }

  for (const item of items) {
    container.appendChild(
      el('div', { className: 'meta-box', style: 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;' }, [
        el('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;' }, [
          el('span', { className: `badge ${eventBadgeClass(item.event_type)}`, text: item.event_type }),
          el('span', { style: 'font-size:13px;', text: item.message })
        ]),
        el('span', {
          className: 'tabular',
          style: 'font-size:11.5px;color:var(--text-muted);',
          text: formatDateTime(item.created_at, tz)
        })
      ])
    );
  }
}

export function renderActivityTable(state) {
  const tbody = document.getElementById('activity-table-body');
  const emptyEl = document.getElementById('activity-empty');
  const infoEl = document.getElementById('activity-pagination-info');
  const prevBtn = document.getElementById('activity-prev-btn');
  const nextBtn = document.getElementById('activity-next-btn');

  if (!tbody) return;

  const tz = state.timezone || 'Asia/Kolkata';
  const items = state.activity.items || [];
  const pagination = state.activity.pagination || { page: 1, totalPages: 1, total: 0 };

  clearChildren(tbody);

  if (items.length === 0) {
    emptyEl.classList.remove('hidden');
  } else {
    emptyEl.classList.add('hidden');
    for (const item of items) {
      tbody.appendChild(
        el('tr', {}, [
          el('td', {
            dataset: { label: 'Time' },
            className: 'tabular',
            style: 'white-space:nowrap;',
            text: formatDateTime(item.created_at, tz)
          }),
          el('td', { dataset: { label: 'Event' } }, [
            el('span', {
              className: `badge ${eventBadgeClass(item.event_type)}`,
              text: item.event_type
            })
          ]),
          el('td', { dataset: { label: 'Source' } }, [
            el('span', { className: 'badge badge-neutral', text: item.source })
          ]),
          el('td', { dataset: { label: 'Message' }, text: item.message })
        ])
      );
    }
  }

  infoEl.textContent = `Page ${pagination.page} of ${pagination.totalPages} (${pagination.total} entries)`;
  prevBtn.disabled = pagination.page <= 1;
  nextBtn.disabled = pagination.page >= pagination.totalPages;
}

export async function loadActivityLogs(state, page = state.activity.filters.page) {
  state.activity.filters.page = page;
  const res = await api.getActivityLogs({
    search: state.activity.filters.search,
    event_type: state.activity.filters.event_type,
    source: state.activity.filters.source,
    page,
    limit: 20
  });
  state.activity.items = res.data || [];
  state.activity.pagination = res.meta?.pagination || { page: 1, totalPages: 1, total: 0 };

  if (
    page === 1 &&
    !state.activity.filters.search &&
    !state.activity.filters.event_type &&
    !state.activity.filters.source
  ) {
    state.recentActivity = state.activity.items.slice(0, 8);
    renderRecentActivity(state);
  }

  renderActivityTable(state);
}

export function bindActivityControls(state) {
  const searchInput = document.getElementById('activity-search');
  const eventSelect = document.getElementById('activity-event-filter');
  const sourceSelect = document.getElementById('activity-source-filter');
  const refreshBtn = document.getElementById('activity-refresh-btn');
  const prevBtn = document.getElementById('activity-prev-btn');
  const nextBtn = document.getElementById('activity-next-btn');

  if (!searchInput) return;

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.activity.filters.search = searchInput.value.trim();
      loadActivityLogs(state, 1);
    }, 250);
  });

  eventSelect.addEventListener('change', () => {
    state.activity.filters.event_type = eventSelect.value;
    loadActivityLogs(state, 1);
  });

  sourceSelect.addEventListener('change', () => {
    state.activity.filters.source = sourceSelect.value;
    loadActivityLogs(state, 1);
  });

  refreshBtn.addEventListener('click', () => loadActivityLogs(state, state.activity.filters.page));

  prevBtn.addEventListener('click', () => {
    if (state.activity.pagination.page > 1) {
      loadActivityLogs(state, state.activity.pagination.page - 1);
    }
  });

  nextBtn.addEventListener('click', () => {
    if (state.activity.pagination.page < state.activity.pagination.totalPages) {
      loadActivityLogs(state, state.activity.pagination.page + 1);
    }
  });
}

