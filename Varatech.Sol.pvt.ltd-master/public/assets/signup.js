const form = document.querySelector('#signup-form');
const { password, confirm } = form.elements;
const submit = form.querySelector('[type=submit]');
const message = document.querySelector('#login-msg');

document.querySelector('#toggle-pwd').onclick = function () {
  const show = password.type === 'password';
  password.type = confirm.type = show ? 'text' : 'password';
  this.textContent = show ? 'Hide' : 'Show';
  this.setAttribute('aria-label', this.textContent + ' passwords');
};

form.oninput = () => { message.textContent = ''; };
form.onsubmit = async event => {
  event.preventDefault();
  if (submit.disabled) return;
  if (password.value !== confirm.value) {
    message.textContent = 'Passwords do not match.';
    confirm.focus();
    return;
  }
  submit.disabled = true;
  try {
    const response = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json();
    if (response.ok && result.success) {
      form.reset();
      sessionStorage.setItem('registration', JSON.stringify({
        userid: result.userid, code: result.employee_code
      }));
      location.replace('/login');
      return;
    }
    message.textContent = result.error?.message || 'Unable to create your account.';
  } catch {
    message.textContent = 'Unable to connect. Please try again.';
  }
  submit.disabled = false;
};