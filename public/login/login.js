const tabLogin = document.getElementById('tab-login');
const tabSignup = document.getElementById('tab-signup');
const form = document.getElementById('auth-form');
const submitBtn = document.getElementById('submit-btn');
const errorMsg = document.getElementById('error-msg');

let mode = 'login';

function setMode(next) {
  mode = next;
  tabLogin.classList.toggle('active', mode === 'login');
  tabSignup.classList.toggle('active', mode === 'signup');
  submitBtn.textContent = mode === 'login' ? 'Log in' : 'Create account';
  document.getElementById('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  errorMsg.classList.add('hidden');
}

tabLogin.addEventListener('click', () => setMode('login'));
tabSignup.addEventListener('click', () => setMode('signup'));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorMsg.classList.add('hidden');

  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;
  const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';

  submitBtn.disabled = true;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!data.ok) {
      errorMsg.textContent = data.error || 'Something went wrong.';
      errorMsg.classList.remove('hidden');
      return;
    }
    window.location.href = '/dashboard';
  } catch {
    errorMsg.textContent = 'Could not reach the server. Is it running?';
    errorMsg.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
  }
});
