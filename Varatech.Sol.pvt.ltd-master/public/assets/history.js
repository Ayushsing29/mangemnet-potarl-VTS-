const $ = selector => document.querySelector(selector);
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
let request;

function add(parent, tag, text) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

function showRecord(row, tab) {
  const voucher = tab === 'vouchers';
  const item = add($('#records'), 'details');
  item.open = tab === 'planning';
  const title = add(item, 'summary');
  add(title, 'strong', row.number);
  add(title, 'time', row.date.split('-').reverse().join('/'));
  if (voucher) add(title, 'b', currency.format(row.amount));
  const status = voucher && row.status !== 'Cancelled' ? row.approval_status : row.status;
  add(title, 'span', status).className = 'status';
  const body = add(item, 'article');
  add(body, 'p', row.description);
  const fields = voucher
    ? { Project: row.project_name, Expense: row.expense_head }
    : { Customer: row.customer_name, Location: row.location, Work: row.work_detail, Duration: row.time_spent };
  for (const [label, value] of Object.entries(fields)) {
    if (value) add(body, 'p', label + ': ' + value);
  }
  if (voucher) {
    const url = '/api/my/vouchers/' + row._id;
    add(body, 'a', 'Download PDF').href = url + '/pdf';
    if (row.bill_available) add(body, 'a', 'Download bill').href = url + '/bill';
  }
}

async function load(page = 1) {
  request?.abort();
  request = new AbortController();
  const tab = selectedTab();
  $('#records').replaceChildren();
  $('footer').hidden = true;
  $('#message').textContent = 'Loading…';
  try {
    const response = await fetch('/api/my/' + tab + '?page=' + page, { signal: request.signal });
    if ([401, 403].includes(response.status)) return location.replace('/');
    if (!response.ok) throw new Error();
    const { rows, total, limit, name, code } = await response.json();
    document.querySelector('#identity').textContent = 'Employee name: ' + name + ' | Employee code: ' + code;
    $('#message').textContent = tab === 'planning'
      ? (total ? total + (total === 1 ? ' assigned plan' : ' assigned plans') : 'No plans assigned to you yet.')
      : total ? total + (total === 1 ? ' record' : ' records')
      : (tab === 'dcr' ? 'No DCRs' : 'No vouchers') + ' found for your account.';
    rows.forEach(row => showRecord(row, tab));
    $('footer').hidden = total <= limit;
    $('#page').textContent = page + ' / ' + Math.ceil(total / limit);
    $('#prev').disabled = page <= 1;
    $('#next').disabled = page * limit >= total;
    $('#prev').onclick = () => load(page - 1);
    $('#next').onclick = () => load(page + 1);
  } catch (err) {
    if (err.name !== 'AbortError') $('#message').textContent = 'Unable to load history. Please refresh the page.';
  }
}


const dcr = $('#dcr-form');
const vouchers = $('#vouchers-form');
const fields = vouchers.elements;
const feedback = $('#feedback');
let current, viewingHistory;

function selectedTab() {
  const tab = location.hash.slice(1).replace(/-history$/, '');
  return ['planning', 'vouchers', 'dcr'].includes(tab) ? tab : 'home';
}

function show(history = location.hash.endsWith('-history')) {
  const tab = selectedTab();
  const planning = tab === 'planning';
  if (planning) history = true;
  request?.abort();
  viewingHistory = history;
  current = planning ? null : tab === 'vouchers' ? vouchers : dcr;
  const label = current === dcr ? 'DCR' : 'voucher';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#overview').hidden = tab !== 'home';
  $('#workspace').hidden = tab === 'home';
  if (tab === 'home') {
    current = null;
    return renderEngineerHome($('#overview'));
  }
  $('#heading').textContent = planning ? 'My Planning' : history ? 'My ' + label + ' history' : 'New ' + label;
  $('#switch').textContent = planning ? 'Refresh' : history ? 'New ' + label : 'View my history';
  feedback.textContent = '';
  dcr.hidden = history || current !== dcr;
  vouchers.hidden = history || current !== vouchers;
  $('#history').hidden = !history;
  if (history) load();
}

function toggle(field, active) {
  field.disabled = !active;
  field.parentElement.hidden = !active;
}

function calculate() {
  const rate = fields.vehicle_type.value === 'Car' ? 8 : fields.vehicle_type.value === 'Bike' ? 3 : 0;
  const km = fields.distance_km.valueAsNumber;
  fields.amount.value = rate && km > 0 ? (Math.round(km * rate * 100) / 100).toFixed(2) : '';
}

function updateMethod() {
  const mode = fields.vehicle_type;
  const mileageOnly = fields.expense_head.value === 'Conveyance / Fuel Expense';
  mode.querySelector('[value="manual"]').disabled = mileageOnly;
  if (mileageOnly && mode.value === 'manual') mode.value = '';
  const mileage = mode.value !== 'manual';
  toggle(fields.distance_km, mileage);
  fields.amount.readOnly = mode.value !== 'manual';
  if (mileage) calculate();
  else fields.amount.value = '';
}

function updateBill() {
  toggle(fields.bill, fields.bill_available.value === 'true');
}

async function save(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  if (button.disabled) return;
  const body = new FormData(form);
  const report = form === dcr;
  if (body.get('vehicle_type') === 'manual') body.delete('vehicle_type');
  if (body.get('bill')?.size > 10 * 1024 * 1024) {
    feedback.className = 'error';
    feedback.textContent = 'Choose a bill no larger than 10 MB.';
    return;
  }
  button.disabled = true;
  feedback.className = '';
  feedback.textContent = 'Saving…';
  try {
    const response = await fetch('/api/my/' + (report ? 'dcr' : 'vouchers'), {
      method: 'POST',
      headers: report ? { 'Content-Type': 'application/json' } : {},
      body: report ? JSON.stringify(Object.fromEntries(body)) : body
    });
    if ([401, 403].includes(response.status)) return location.replace('/');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'Could not save. Please retry.');
    if (report && !fields.description.value && !fields.project_name.value) fields.date.value = body.get('date');
    form.reset();
    if (!report) { updateMethod(); updateBill(); }
    if (current === form && viewingHistory) load();
    feedback.textContent = result.data.number + (report ? ' saved.' : ' submitted.');
  } catch (err) {
    feedback.className = 'error';
    feedback.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

async function init() {
  const response = await fetch('/api/my/form-options');
  if ([401, 403].includes(response.status)) return location.replace('/');
  if (!response.ok) throw new Error();
  const { name, code, statuses, heads } = await response.json();
  document.querySelector('#identity').textContent = 'Employee name: ' + name + ' | Employee code: ' + code;
  statuses.forEach(status => dcr.elements.status.add(new Option(status, status)));
  heads.forEach(head => fields.expense_head.add(new Option(head, head)));
  const now = new Date();
  for (const form of [dcr, vouchers]) {
    form.elements.date.defaultValue = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    form.addEventListener('submit', save);
  }
  fields.expense_head.onchange = fields.vehicle_type.onchange = updateMethod;
  fields.distance_km.oninput = calculate;
  fields.bill_available.onchange = updateBill;
  $('#switch').onclick = () => {
    const tab = selectedTab();
    if (tab === 'planning') return load();
    location.hash = tab + (viewingHistory ? '' : '-history');
  };
  window.addEventListener('hashchange', () => show());
  show();
}

init().catch(() => { $('#error').textContent = 'Unable to load forms. Please refresh the page.'; });