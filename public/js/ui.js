/* Safe DOM helpers, formatting, toasts, and confirmation modal */

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === 'className') {
      node.className = value;
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value)) {
        node.dataset[dk] = String(dv);
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === undefined || child === null || child === false) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clearChildren(container) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function formatDateTime(isoString, timezone = 'Asia/Kolkata') {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatClock(date, timezone = 'Asia/Kolkata') {
  try {
    const formatted = new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone,
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }).format(date);
    return timezone === 'Asia/Kolkata' ? `${formatted} IST` : formatted;
  } catch {
    return date.toLocaleTimeString();
  }
}

export function formatUptime(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) {
    return '—';
  }
  const total = Math.max(0, Math.floor(Number(seconds)));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatCountdown(targetIso, nowMs = Date.now()) {
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) {
    return '00:00:00';
  }
  const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatRssi(rssi) {
  if (rssi === null || rssi === undefined || Number.isNaN(Number(rssi))) {
    return '—';
  }
  const val = Number(rssi);
  let quality = 'Weak';
  if (val >= -55) quality = 'Excellent';
  else if (val >= -67) quality = 'Good';
  else if (val >= -75) quality = 'Fair';
  return `${val} dBm (${quality})`;
}

export function showToast(message, type = 'info', durationMs = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) {
    return;
  }

  const toast = el('div', { className: `toast ${type}`, role: 'status' }, [
    el('span', { text: message }),
    el('button', {
      type: 'button',
      className: 'toast-close',
      'aria-label': 'Dismiss notification',
      text: '×',
      onClick: () => toast.remove()
    })
  ]);

  container.appendChild(toast);

  if (durationMs > 0) {
    setTimeout(() => {
      toast.remove();
    }, durationMs);
  }
}

export function confirmAction({ title = 'Confirm Action', message = 'Are you sure?', confirmLabel = 'Confirm', danger = true } = {}) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('confirm-modal-title');
  const bodyEl = document.getElementById('confirm-modal-body');
  const cancelBtn = document.getElementById('confirm-modal-cancel');
  const okBtn = document.getElementById('confirm-modal-ok');

  if (!modal) {
    return Promise.resolve(window.confirm(message));
  }

  titleEl.textContent = title;
  bodyEl.textContent = message;
  okBtn.textContent = confirmLabel;
  okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
  modal.classList.remove('hidden');

  return new Promise((resolve) => {
    function cleanup(result) {
      modal.classList.add('hidden');
      cancelBtn.removeEventListener('click', onCancel);
      okBtn.removeEventListener('click', onOk);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(result);
    }

    const onCancel = () => cleanup(false);
    const onOk = () => cleanup(true);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    cancelBtn.addEventListener('click', onCancel);
    okBtn.addEventListener('click', onOk);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    okBtn.focus();
  });
}

export function setFormError(elementId, message) {
  const box = document.getElementById(elementId);
  if (!box) return;
  if (!message) {
    box.textContent = '';
    box.classList.add('hidden');
  } else {
    box.textContent = message;
    box.classList.remove('hidden');
  }
}

export function statusBadgeClass(status) {
  switch (String(status).toLowerCase()) {
    case 'executed':
    case 'online':
      return 'badge-online';
    case 'pending':
    case 'executing':
      return 'badge-pending';
    case 'failed':
    case 'offline':
      return 'badge-offline';
    case 'cancelled':
      return 'badge-neutral';
    default:
      return 'badge-info';
  }
}

