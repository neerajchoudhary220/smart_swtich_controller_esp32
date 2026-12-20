/* Early theme loader to prevent flash of wrong theme */
(function initTheme() {
  const STORAGE_KEY = 'iot_smart_switch_theme';

  function getPreferredTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  function applyTheme(theme) {
    const valid = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', valid);
    try {
      localStorage.setItem(STORAGE_KEY, valid);
    } catch {
      // Ignore storage errors
    }
    const icon = document.getElementById('theme-toggle-icon');
    if (icon) {
      icon.setAttribute('data-lucide', valid === 'dark' ? 'sun' : 'moon');
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
    }
    const settingsBtn = document.getElementById('settings-theme-btn');
    if (settingsBtn) {
      settingsBtn.textContent = valid === 'dark' ? 'Switch to Light' : 'Switch to Dark';
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || getPreferredTheme();
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  applyTheme(getPreferredTheme());

  window.ThemeManager = {
    apply: applyTheme,
    toggle: toggleTheme,
    current: () => document.documentElement.getAttribute('data-theme') || getPreferredTheme()
  };

  document.addEventListener('DOMContentLoaded', () => {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', toggleTheme);
    }
    const settingsBtn = document.getElementById('settings-theme-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', toggleTheme);
    }
    applyTheme(document.documentElement.getAttribute('data-theme') || getPreferredTheme());
  });
})();

