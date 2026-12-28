function renderDailyPlanning(plan = null) {
  const existing = document.querySelector('.plan-dialog');
  if (existing) {
    if (existing.querySelector('#plan-action').disabled) return;
    if (!confirm('Discard the pending review and open another plan?')) return;
    document.querySelector('#plan-review')?.remove();
    existing.remove();
  }
  const panel = document.createElement('div');
  panel.id = 'daily-planning';
  const dialog = document.createElement('dialog');
  dialog.className = 'plan-dialog';
  dialog.setAttribute('aria-labelledby', 'add-plan-title');
  dialog.append(panel);
  document.querySelector('#main').append(dialog);
  panel.innerHTML = `
    <div class="plan-heading"><h1 id="add-plan-title">${plan ? 'Edit Plan' : 'Add Plan'}</h1>
      <button type="button" id="close-plan">Close</button></div>
    <div class="date-bar">
      <label>Planning date <input type="date" required id="plan-date"></label>
      <output id="plan-total"></output>
    </div>
    <p>Enter locations for this date. Choose Planned to review before publishing or Unplanned to save privately as drafts.</p>
    <div id="previous-plans"></div>
    <div class="daily-table">
      <table><thead><tr><th>Employee name</th><th>Location</th></tr></thead><tbody></tbody></table>
    </div>
    <div class="daily-actions">
      <label for="plan-action">All entries</label>
      <select id="plan-action">
        <option value="" disabled selected>Choose status</option>
        <option value="Planned">Planned</option>
        <option value="Unplanned">Unplanned</option>
      </select>
    </div>
    <p id="plan-message" role="status"></p>`;
  const get = selector => panel.querySelector(selector);
  const calendar = get('#plan-date');
  const body = get('tbody');
  const message = get('#plan-message');
  calendar.value = plan?.date || new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
  let date, busy, entries = [];
  function legacyPlan() {
    return plan && !plan.daily_key && plan.date === date ? plan : null;
  }
  function saveRows(rows) {
    return api('daily-planning/' + date, 'PUT', { rows, sourceId: legacyPlan()?.id });
  }

  function closePlan() {
    if (busy && entries.length) return;
    if (!entries.some(changed) || confirm('Discard unsaved planning changes?')) dialog.close();
  }
  get('#close-plan').onclick = closePlan;
  dialog.oncancel = event => { event.preventDefault(); closePlan(); };
  const preview = document.createElement('section');
  preview.id = 'plan-review';
  function discard() {
    preview.remove();
    dialog.remove();
  }
  dialog.onclose = () => { if (!dialog.open && !preview.isConnected) discard(); };
  dialog.showModal();

  function changed(entry) {
    return entry.location.value.trim() !== entry.original.location;
  }
  function lock(value) {
    busy = value;
    calendar.disabled = value;
    for (const control of panel.querySelectorAll('tbody input,select,.daily-actions button')) control.disabled = value || !entries.length;
  }
  function update() {
    const filled = entries.filter(item => item.location.value.trim()).length;
    get('#plan-total').textContent = filled + ' of ' + entries.length + ' locations entered';
    message.textContent = entries.some(changed) ? 'Unsaved changes' : '';
  }
  async function load() {
    if (!calendar.value || (entries.some(changed) && !confirm('Discard unsaved changes for ' + date + '?'))) {
      calendar.value = date;
      return;
    }
    date = calendar.value;
    entries = [];
    body.replaceChildren();
    get('#previous-plans').replaceChildren();
    get('#plan-total').textContent = '';
    message.textContent = 'Loading employees…';
    lock(true);
    try {
      const { data: result } = await api('daily-planning/' + date);
      const source = legacyPlan();
      if (source) {
        const members = source.assignees?.length ? source.assignees : [source];
        const codes = new Set(members.map(p => p.employee_code));
        for (const person of result.rows) {
          person.location = codes.has(person.employee_code) ? source.location : '';
        }
        result.previous = result.previous.filter(p => p._id !== source.id);
      }
      if (result.previous.length) {
        get('#previous-plans').innerHTML = '<details><summary>Earlier plans for this date (' + result.previous.length +
          ') · saved separately</summary>' + result.previous.map(p => '<p>' + esc(p.employee) + ' · ' + esc(p.location) + '</p>').join('') + '</details>';
      }
      entries = result.rows.map(original => {
        const row = body.insertRow();
        row.dataset.code = original.employee_code;
        const label = esc(original.name + ' (' + original.employee_code + ')');
        row.innerHTML = `<th scope="row">${esc(original.name)}<small>${esc(original.employee_code)}</small></th>
          <td><input name="location" aria-label="Location for ${label}" placeholder="Enter site location" maxlength="200"></td>`;
        const location = row.querySelector('input');
        location.value = original.location;
        return { original, location };
      });
      update();
      if (source) {
        message.textContent = 'Editing ' + source.number + ' ? ' + source.employee + ' ? ' + source.location;
        if (!entries.some(e => e.location.value)) message.textContent += '. Enter the location for the correct employee.';
      }
      const target = entries.find(e => e.original.employee_code === plan?.employee_code);
      if (target && date === plan.date) target.location.focus({ preventScroll: true });
      if (!entries.length) message.textContent = 'Add employees in Engineers to start planning.';
    } catch (err) {
      message.textContent = err.message;
    } finally { lock(false); }
  }
  calendar.onchange = load;
  body.oninput = update;
  const action = get('#plan-action');
  action.onchange = async () => {
    const status = action.value;
    action.value = '';
    if (busy || !status || calendar.value !== date) return;
    const selected = entries.filter(entry => entry.location.value.trim() || entry.original.location);
    const rows = selected.map(({ original, location }) => ({
      employee_code: original.employee_code, location: location.value.trim(),
      status: location.value.trim() ? status : 'Unplanned'
    }));
    if (!rows.length) {
      message.textContent = 'Enter at least one location.';
      return;
    }
    if (status === 'Unplanned') {
      lock(true);
      message.textContent = 'Saving drafts...';
      try {
        await saveRows(rows);
        discard();
        toast('Drafts saved. No assignments published.');
        if (currentPage === 'planning') oldLoad();
      } catch (err) {
        message.textContent = err.message;
      } finally { lock(false); }
      return;
    }

    preview.innerHTML = `<div class="plan-heading"><h2>Review plans for ${esc(date)}</h2>
      <div><button type="button" id="discard-plans">Discard</button>
      <button type="button" id="revise-plans">Edit</button>
      <button type="button" class="btn-primary" id="publish-plans">Save</button></div></div>
      <p role="status">Waiting for Save. Each employee will see only their own location.</p>
      <ul></ul>`;
    rows.forEach((row, index) => {
      const item = document.createElement('li');
      item.textContent = selected[index].original.name + ' (' + row.employee_code + ') - ' +
        (row.location || 'Clear assignment and return to draft');
      preview.querySelector('ul').append(item);
    });
    document.querySelector('#old-list').before(preview);
    dialog.close();
    preview.scrollIntoView({ block: 'nearest' });
    preview.querySelector('#discard-plans').onclick = discard;
    preview.querySelector('#revise-plans').onclick = () => {
      preview.remove();
      dialog.showModal();
    };
    preview.querySelector('#publish-plans').onclick = async () => {
      if (busy) return;
      lock(true);
      const buttons = preview.querySelectorAll('button');
      buttons.forEach(button => button.disabled = true);
      try {
        await saveRows(rows);
        discard();
        toast('Planning saved.');
        if (currentPage === 'planning') oldLoad();
      } catch (err) {
        preview.querySelector('p').textContent = err.message;
      } finally {
        lock(false);
        buttons.forEach(button => button.disabled = false);
      }
    };
  };
  load();
}

