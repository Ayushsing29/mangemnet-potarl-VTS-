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
      <table id="engineer-table"><thead><tr><th>Employee name</th><th>Employee code</th><th>User ID</th></tr></thead>
      <tbody></tbody></table>
    </div>`;
  const form = $('#new-engineer');
  const error = $('#engineer-error');
  const search = $('#find-engineer');
  const body = $('#engineer-table tbody');
  let people = [];
  function draw() {
    const term = search.value.trim().toLowerCase();
    const matches = people.filter(person => [person.name, person.employee_code, person.userid]
      .some(value => value.toLowerCase().includes(term)));
    body.innerHTML = matches.map(person => `<tr><td>${esc(person.name)}</td>
      <td>${esc(person.employee_code)}</td><td>${esc(person.userid)}</td></tr>`).join('')
      || '<tr><td colspan="3">No matching engineers.</td></tr>';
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
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    people = (await api('engineers')).data;
    draw();
  } finally {
    button.disabled = false;
  }
}