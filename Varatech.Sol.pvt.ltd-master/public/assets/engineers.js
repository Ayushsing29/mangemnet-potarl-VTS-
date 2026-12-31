async function renderEngineers() {
  const main = $('#main');
  main.innerHTML = `
    <h1>Engineers</h1>
    <form id="new-engineer" method="post">
      <h2>Add engineer</h2>
      <div class="employee-fields">
        <label>Employee name<input name="name" maxlength="120" autocomplete="off" required></label>
        <label>Employee code<input name="employee_code" maxlength="40" required></label>
        <label>User ID (optional)<input name="userid" placeholder="Defaults to employee code" maxlength="40" autocomplete="off"></label>
        <label>Password<input name="password" type="password" minlength="10" placeholder="At least 10 characters" autocomplete="new-password" required></label>
      </div>
      <p>Use the exact name and code from existing DCRs and vouchers to link that history. Engineers with the same name must sign in with their user ID.</p>
      <button class="btn-primary" type="submit">Add engineer</button>
      <span role="alert" id="engineer-error"></span>
    </form>
    <div class="bar"><h2>Employee directory</h2>
      <input id="find-engineer" type="search" aria-label="Search engineers" placeholder="Search by name, code or ID">
    </div>
    <div style="overflow:auto">
      <table id="engineer-table"><thead><tr><th>Employee name</th><th>Employee code</th><th>User ID</th><th>Action</th></tr></thead>
      <tbody></tbody></table>
    </div>
    <dialog id="reset-password-dialog">
      <form id="reset-password-form" method="dialog">
        <h2>Forgot password</h2>
        <p id="reset-password-user"></p>
        <label>New password<input id="reset-password" name="password" type="password" minlength="10" autocomplete="new-password" required></label>
        <label>Confirm password<input id="reset-password-confirm" name="confirm" type="password" minlength="10" autocomplete="new-password" required></label>
        <span role="alert" id="reset-password-error"></span>
        <div class="reset-actions"><button type="button" id="reset-password-cancel">Cancel</button><button class="btn-primary" type="submit">Reset password</button></div>
      </form>
    </dialog>`;
  const form = $('#new-engineer');
  const error = $('#engineer-error');
  const search = $('#find-engineer');
  const body = $('#engineer-table tbody');
  const resetDialog = $('#reset-password-dialog');
  const resetForm = $('#reset-password-form');
  const resetUser = $('#reset-password-user');
  const resetError = $('#reset-password-error');
  let resetUserid = '';
  let people = [];
  function draw() {
    const term = search.value.trim().toLowerCase();
    const matches = people.filter(person => [person.name, person.employee_code, person.userid]
      .some(value => value.toLowerCase().includes(term)));
    body.innerHTML = matches.map(person => `<tr><td>${esc(person.name)}</td>
      <td>${esc(person.employee_code)}</td><td>${esc(person.userid)}</td>
      <td><button type="button" class="forgot-password" data-userid="${esc(person.userid)}"${person.configured ? ' disabled title="Configured accounts must be changed in environment configuration"' : ''}>Forgot password</button></td></tr>`).join('')
      || '<tr><td colspan="4">No matching engineers.</td></tr>';
  }
  search.oninput = draw;
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    error.textContent = '';
    try {
      const { data } = await api('engineers', 'POST', Object.fromEntries(new FormData(form)));
      people.unshift(data);
      form.reset();
      search.value = '';
      draw();
      toast('Engineer added. User ID: ' + data.userid);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
  body.onclick = event => {
    const button = event.target.closest('.forgot-password');
    if (!button || button.disabled) return;
    resetUserid = button.dataset.userid;
    resetUser.textContent = 'Set a new password for ' + resetUserid + '.';
    resetError.textContent = '';
    resetForm.reset();
    resetDialog.showModal();
    $('#reset-password').focus();
  };
  $('#reset-password-cancel').onclick = () => resetDialog.close();
  resetForm.onsubmit = async event => {
    event.preventDefault();
    const password = $('#reset-password').value;
    const confirm = $('#reset-password-confirm').value;
    resetError.textContent = '';
    if (password !== confirm) {
      resetError.textContent = 'Passwords do not match.';
      return;
    }
    const submit = resetForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api('engineers/' + encodeURIComponent(resetUserid) + '/password', 'PATCH', { password });
      resetDialog.close();
      toast('Password reset for ' + resetUserid);
    } catch (err) {
      resetError.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    people = (await api('engineers')).data;
    draw();
  } finally {
    button.disabled = false;
  }
}