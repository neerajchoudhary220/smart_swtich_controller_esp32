import { api } from './api.js';
import { setFormError, refreshIcons } from './ui.js';

refreshIcons();

const form = document.getElementById('login-form');
const usernameInput = document.getElementById('login-username');
const passwordInput = document.getElementById('login-password');
const submitBtn = document.getElementById('login-submit-btn');
const submitLabel = document.getElementById('login-submit-label');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  setFormError('login-error', '');

  const username = usernameInput.value.trim();
  const password = passwordInput.value;

  if (!username || !password) {
    setFormError('login-error', 'Please enter both username and password.');
    return;
  }

  submitBtn.disabled = true;
  submitLabel.textContent = 'Signing in...';

  try {
    await api.login(username, password);
    window.location.href = '/';
  } catch (err) {
    setFormError('login-error', err.message || 'Sign in failed.');
    submitBtn.disabled = false;
    submitLabel.textContent = 'Sign In';
    passwordInput.focus();
  }
});

