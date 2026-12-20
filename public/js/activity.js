import { api } from "./api.js";
import {
  el,
  clearChildren,
  formatDateTime,
  confirmAction,
  showToast,
  refreshIcons,
} from "./ui.js";

function eventBadgeClass(eventType) {
  switch (eventType) {
    case "device_connected":
    case "switch_on":
    case "timer_executed":
    case "schedule_executed":
      return "badge-online";
    case "device_disconnected":
    case "heartbeat_timeout":
    case "command_failed":
    case "auth_failed":
      return "badge-offline";
    case "timer_created":
    case "schedule_created":
      return "badge-info";
    default:
      return "badge-neutral";
  }
}

export function renderRecentActivity(state) {
  const container = document.getElementById("overview-recent-activity");
  if (!container) return;

  const tz = state.timezone || "Asia/Kolkata";
  const items = (state.recentActivity || []).slice(0, 6);
  clearChildren(container);

  if (items.length === 0) {
    container.appendChild(
      el("div", { className: "empty-state", style: "padding:16px;" }, [
        el("i", { "data-lucide": "activity" }),
        el("span", { text: "No recent events recorded yet." }),
      ]),
    );
    refreshIcons();
    return;
  }

  for (const item of items) {
    container.appendChild(
      el(
        "div",
        {
          className: "meta-box",
          style:
            "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;",
        },
        [
          el(
            "div",
            {
              style:
                "display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;",
            },
            [
              el("span", {
                className: `badge ${eventBadgeClass(item.event_type)}`,
                text: item.event_type,
              }),
              el("span", { style: "font-size:13px;", text: item.message }),
            ],
          ),
          el("span", {
            className: "tabular",
            style: "font-size:11.5px;color:var(--text-muted);",
            text: formatDateTime(item.created_at, tz),
          }),
        ],
      ),
    );
  }
}

export function renderActivityTable(state) {
  const tbody = document.getElementById("activity-table-body");
  const emptyEl = document.getElementById("activity-empty");
  const infoEl = document.getElementById("activity-pagination-info");
  const prevBtn = document.getElementById("activity-prev-btn");
  const nextBtn = document.getElementById("activity-next-btn");

  if (!tbody) return;

  const tz = state.timezone || "Asia/Kolkata";
  const items = state.activity.items || [];
  const pagination = state.activity.pagination || {
    page: 1,
    totalPages: 1,
    total: 0,
  };

  clearChildren(tbody);

  if (items.length === 0) {
    emptyEl.classList.remove("hidden");
  } else {
    emptyEl.classList.add("hidden");
    for (const item of items) {
      tbody.appendChild(
        el("tr", {}, [
          el("td", {
            dataset: { label: "Time" },
            className: "tabular",
            style: "white-space:nowrap;",
            text: formatDateTime(item.created_at, tz),
          }),
          el("td", { dataset: { label: "Event" } }, [
            el("span", {
              className: `badge ${eventBadgeClass(item.event_type)}`,
              text: item.event_type,
            }),
          ]),
          el("td", { dataset: { label: "Source" } }, [
            el("span", { className: "badge badge-neutral", text: item.source }),
          ]),
          el("td", { dataset: { label: "Message" }, text: item.message }),
          el(
            "td",
            {
              dataset: { label: "Action" },
              style: "text-align:right;white-space:nowrap;",
            },
            [
              el("button", {
                type: "button",
                className: "btn btn-danger btn-sm",
                "aria-label": `Delete log ${item.id}`,
                text: "Delete",
                onClick: async () => {
                  const ok = await confirmAction({
                    title: "Delete Activity Log",
                    message: "Remove this activity log entry permanently?",
                    confirmLabel: "Delete",
                    danger: true,
                  });
                  if (!ok) return;
                  try {
                    await api.deleteActivityLog(item.id);
                    showToast("Activity log deleted.", "info");
                    const targetPage =
                      state.activity.items.length === 1 &&
                      state.activity.pagination.page > 1
                        ? state.activity.pagination.page - 1
                        : state.activity.pagination.page;
                    await loadActivityLogs(state, targetPage);
                  } catch (err) {
                    showToast(
                      err.message || "Could not delete activity log.",
                      "error",
                    );
                  }
                },
              }),
            ],
          ),
        ]),
      );
    }
  }

  infoEl.textContent = `Page ${pagination.page} of ${pagination.totalPages} (${pagination.total} entries)`;
  prevBtn.disabled = pagination.page <= 1;
  nextBtn.disabled = pagination.page >= pagination.totalPages;
}

export async function loadActivityLogs(
  state,
  page = state.activity.filters.page,
) {
  state.activity.filters.page = page;
  const res = await api.getActivityLogs({
    search: state.activity.filters.search,
    event_type: state.activity.filters.event_type,
    source: state.activity.filters.source,
    page,
    limit: 20,
  });
  state.activity.items = res.data || [];
  state.activity.pagination = res.meta?.pagination || {
    page: 1,
    totalPages: 1,
    total: 0,
  };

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
  const searchInput = document.getElementById("activity-search");
  const eventSelect = document.getElementById("activity-event-filter");
  const sourceSelect = document.getElementById("activity-source-filter");
  const refreshBtn = document.getElementById("activity-refresh-btn");
  const clearBtn = document.getElementById("activity-clear-btn");
  const cleanupRange = document.getElementById("activity-cleanup-range");
  const prevBtn = document.getElementById("activity-prev-btn");
  const nextBtn = document.getElementById("activity-next-btn");

  if (!searchInput) return;

  let searchTimer = null;
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.activity.filters.search = searchInput.value.trim();
      loadActivityLogs(state, 1);
    }, 250);
  });

  eventSelect.addEventListener("change", () => {
    state.activity.filters.event_type = eventSelect.value;
    loadActivityLogs(state, 1);
  });

  sourceSelect.addEventListener("change", () => {
    state.activity.filters.source = sourceSelect.value;
    loadActivityLogs(state, 1);
  });

  refreshBtn.addEventListener("click", () =>
    loadActivityLogs(state, state.activity.filters.page),
  );

  clearBtn?.addEventListener("click", async () => {
    const mode = cleanupRange?.value || "older_30";
    let params = {};
    let description = "";

    if (mode === "all") {
      params = { all: "true" };
      description =
        "permanently delete ALL activity logs and reclaim database storage";
    } else if (mode === "older_7") {
      params = { older_than_days: 7 };
      description = "delete all activity logs older than 7 days";
    } else if (mode === "older_30") {
      params = { older_than_days: 30 };
      description = "delete all activity logs older than 30 days";
    } else if (mode === "filtered") {
      const eventType = state.activity.filters.event_type;
      const source = state.activity.filters.source;
      if (!eventType && !source) {
        showToast(
          'Select an Event or Source filter first, or choose "All logs".',
          "warning",
        );
        return;
      }
      if (eventType) params.event_type = eventType;
      if (source) params.source = source;
      description = `delete activity logs matching the selected filter (${[eventType, source].filter(Boolean).join(" / ")})`;
    }

    const ok = await confirmAction({
      title: "Delete Activity Logs",
      message: `Are you sure you want to ${description}? This cannot be undone.`,
      confirmLabel: "Delete Logs",
      danger: true,
    });
    if (!ok) return;

    clearBtn.disabled = true;
    try {
      const res = await api.clearActivityLogs(params);
      const count = res.data?.deleted_count ?? 0;
      showToast(
        count === 0
          ? "No matching activity logs to delete."
          : `Deleted ${count} activity log${count === 1 ? "" : "s"}.`,
        count === 0 ? "info" : "success",
      );
      await loadActivityLogs(state, 1);
      // Keep Overview recent activity preview in sync
      if (
        state.activity.filters.search ||
        state.activity.filters.event_type ||
        state.activity.filters.source
      ) {
        const recentRes = await api.getActivityLogs({ page: 1, limit: 8 });
        state.recentActivity = recentRes.data || [];
        renderRecentActivity(state);
      }
    } catch (err) {
      showToast(err.message || "Could not delete activity logs.", "error");
    } finally {
      clearBtn.disabled = false;
    }
  });

  prevBtn.addEventListener("click", () => {
    if (state.activity.pagination.page > 1) {
      loadActivityLogs(state, state.activity.pagination.page - 1);
    }
  });

  nextBtn.addEventListener("click", () => {
    if (state.activity.pagination.page < state.activity.pagination.totalPages) {
      loadActivityLogs(state, state.activity.pagination.page + 1);
    }
  });
}
