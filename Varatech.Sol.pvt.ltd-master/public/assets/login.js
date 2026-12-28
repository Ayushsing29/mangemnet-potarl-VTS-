const form = document.querySelector('#login-form');
const { userid, password, role } = form.elements;
const message = document.querySelector('#login-msg');
function showEngineerHelp() {
  document.querySelector('#engineer-help').hidden = role.value !== 'engineer';
}
form.addEventListener('change', showEngineerHelp);
const submit = document.querySelector('#login-btn');

document.querySelector('#toggle-pwd').addEventListener('click', function () {
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  updatePasswordLabel();
});

function report(key, field) {
  message.dataset.key = key;
  message.textContent = loginText(key);
  field?.focus();
}

form.addEventListener('input', () => { delete message.dataset.key; message.textContent = ''; });
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  if (!role.value) return report('choose', role[0]);
  if (!userid.value.trim()) return report('missingId', userid);
  if (!password.value) return report('missingPassword', password);

  submit.disabled = true;
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userid: userid.value.trim(), password: password.value, role: role.value })
    });
    const result = await response.json();
    if (response.ok && result.success) {
      location.replace('/');
      return;
    }
    const error = response.status === 401 ? 'invalid' :
      result.error?.message?.includes('72 bytes') ? 'tooLong' : 'failed';
    report(error, password);
  } catch {
    report('offline');
  }
  submit.disabled = false;
});

const registration = sessionStorage.getItem('registration');
if (registration) {
  sessionStorage.removeItem('registration');
  const account = JSON.parse(registration);
  role.value = 'engineer';
  userid.value = account.userid;
  const notice = document.createElement('p');
  notice.className = 'registered';
  notice.setAttribute('role', 'status');
  notice.dataset.code = account.code;
  notice.textContent = loginText('registered').replace('{code}', account.code);
  form.before(notice);
  password.focus();
}
showEngineerHelp();
