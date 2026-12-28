// Standalone integration test. Uses only a fresh local database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const db = 'test_history_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/' + db;
const { mongoose, Dcr, Voucher, Planning } = require('../mongoose');
const adminPassword = randomUUID();
const accounts = ['A', 'B'].map(employee_code => ({
  employee_code, userid: employee_code, name: 'Same Name', password: randomUUID()
}));

async function run() {
  let server;
  try {
    await mongoose.connection.asPromise();
    assert.equal(mongoose.connection.name, db);
    const vouchers = [];
    for (const code of ['A', 'B', '', 'wrong-name']) {
      const record = { number: 'Test-' + code, employee: code === 'wrong-name' ? 'Other' : 'Same Name',
        employee_code: code === 'wrong-name' ? 'A' : code, date: '2026-12-22', description: 'Test' };
      await Planning.create({ ...record, date: '2099-01-01', status: 'Pending', location: 'Warehouse' });
      await Dcr.create({ ...record, status: 'On-site' });
      vouchers.push(await Voucher.create({ ...record, amount: 10, type: 'Payment' }));
    }
    const port = 32000 + Math.floor(Math.random() * 10000);
    server = spawn(process.execPath, ['server.js'], { windowsHide: true, env: {
      ...process.env, ADMIN_USERID:'admin', ADMIN_PASSWORD:adminPassword, PORT: String(port), ENGINEERS_JSON: JSON.stringify(accounts), NODE_ENV: 'test'
    } });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Server timeout')), 15000);
      server.stdout.on('data', chunk => {
        if (chunk.toString().includes('Open http')) { clearTimeout(timeout); resolve(); }
      });
      server.once('exit', () => { clearTimeout(timeout); reject(Error('Server exited')); });
    });
    const base = 'http://127.0.0.1:' + port + '/api/';
    const sessions = [];
    for (const [i, account] of accounts.entries()) {
      const login = await fetch(base + 'auth/login', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...account, role: 'engineer', employee_code: 'fake' }) });
      assert.equal(login.status, 200);
      const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
      sessions.push(headers);
      const get = route => fetch(base + route, { headers });
      for (const resource of ['dcr', 'vouchers', 'planning']) {
        const { total, rows } = await (await get('my/' + resource + '?employee_code=B&employee=Other')).json();
        assert.equal(total, 1);
        assert.deepEqual(rows.map(r => r.number), ['Test-' + account.employee_code]);
        assert.equal((await get(resource)).status, 403);
        assert.equal((await fetch(base + resource, { headers, method: 'POST' })).status, 403);
      }
      const summary = await (await get('dashboard?employee_code=B')).json();
      assert.equal(summary.engineers, undefined);
      assert.equal(summary.plans, 1);
      assert.equal(summary.schedule.length, 1);
      assert.ok(summary.schedule.every(plan => plan.employee_code === account.employee_code));
      const own = await get('my/vouchers/' + vouchers[i].id + '/pdf');
      assert.equal(own.status, 200);
      assert.equal(Buffer.from(await own.arrayBuffer()).subarray(0,4).toString(), '%PDF');
      for (const file of ['pdf', 'bill']) {
        assert.equal((await get('my/vouchers/' + vouchers[1-i].id + '/' + file)).status, 404);
      }
    }
    const { Builder, By, until } = require('selenium-webdriver');
    const chrome = require('selenium-webdriver/chrome');
    const driver = await new Builder().forBrowser('chrome')
      .setChromeService(new chrome.ServiceBuilder(require('chromedriver').path))
      .setChromeOptions(new chrome.Options().addArguments('--headless=new')).build();
    try {
      const find = selector => driver.findElement(By.css(selector));
      const click = selector => find(selector).click().catch(err => { throw new Error(selector + ': ' + err.message); });
      const waitText = (selector, text) => driver.wait(until.elementTextContains(find(selector), text), 5000);
      await driver.get(new URL('/login', base).href);
      await click('[value=admin]');
      await find('#userid').sendKeys('admin');
      await find('#password').sendKeys(adminPassword);
      await click('#login-btn');
      await driver.wait(until.elementLocated(By.css('a[href="#engineers"]')), 5000);
      await click('a[href="#engineers"]');
      await driver.wait(until.elementLocated(By.css('#engineer-table')), 5000);
      await waitText('#engineer-table', 'Same Name');
      const employeePassword = randomUUID();
      await find('#new-engineer [name=name]').sendKeys('Example Person');
      await find('#new-engineer [name=employee_code]').sendKeys('E-125');
      await find('#new-engineer [name=password]').sendKeys(employeePassword);
      await click('#new-engineer button');
      await waitText('#engineer-table', 'E-125');
      await find('#new-engineer [name=name]').sendKeys('Another Person');
      await find('#new-engineer [name=employee_code]').sendKeys('e-125');
      await find('#new-engineer [name=password]').sendKeys(employeePassword);
      await click('#new-engineer button');
      await waitText('#engineer-error', 'already assigned');
      await click('a[href="#planning"]');
      const cell = (code, control) => '[data-code="' + code + '"] ' + control;
      const ready = async () => {
        await driver.wait(until.elementLocated(By.css('#old-list table')), 5000);
        assert.equal((await driver.findElements(By.css('#daily-planning'))).length, 0);
        await click('.bar .btn-primary');
        await driver.wait(until.elementLocated(By.css(cell('A','input'))), 5000);
      };
      const chooseDraft = async () => {
        await click('#plan-action option[value="Unplanned"]');
        await driver.wait(async () => (await driver.findElements(By.css('#daily-planning'))).length === 0, 5000);
      };
      await ready();
      const date = await find('#plan-date').getAttribute('value');
      await waitText('#plan-total', '0 of 3 locations entered');
      await find(cell('A','input')).sendKeys('Warehouse 1');
      await find(cell('E-125','input')).sendKeys('Warehouse 5');
      await chooseDraft();
      const myPlans = async index => (await (await fetch(base + 'my/planning', {headers:sessions[index]})).json()).rows;
      assert.ok(!(await myPlans(0)).some(row => row.date === date));
      assert.equal((await fetch(base + 'daily-planning/' + date, {headers:sessions[0]})).status,403);
      await waitText('#old-list', 'Warehouse 5');
      await waitText('#old-list', 'Unplanned');
      await driver.navigate().refresh();
      await ready();
      assert.equal(await find(cell('A','input')).getAttribute('value'), 'Warehouse 1');
      await find(cell('A','input')).sendKeys('2');
      await click('#plan-action option[value="Planned"]');
      await waitText('#plan-review', 'Warehouse 12');
      assert.equal((await driver.findElements(By.css('dialog[open]'))).length, 0);
      assert.ok(!(await myPlans(0)).some(row => row.date === date));
      assert.equal(await Planning.countDocuments({date, status:'Planned'}), 0);
      await click('#revise-plans');
      assert.equal(await find(cell('A','input')).getAttribute('value'), 'Warehouse 12');
      await click('#plan-action option[value="Planned"]');
      await click('#publish-plans');
      await waitText('#old-list', 'Warehouse 12');
      assert.equal(await Planning.countDocuments({ date, daily_key: { $exists:true } }),2);
      assert.ok((await myPlans(0)).some(row => row.location === 'Warehouse 12'));
      assert.ok(!(await myPlans(1)).some(row => row.date === date));
      const dashboard = await (await fetch(base + 'dashboard', {headers:sessions[0]})).json();
      assert.ok(dashboard.schedule.some(row => row.location === 'Warehouse 12'));
      assert.ok(!JSON.stringify(dashboard).includes('Warehouse 5'));
      await ready();
      await chooseDraft();
      assert.ok(!(await myPlans(0)).some(row => row.date === date));
      await waitText('#old-list', 'Warehouse 12');
      const editAssignment = async status => {
        await driver.executeScript("Array.from(document.querySelectorAll('#old-list tr')).find(r=>r.innerText.includes('Warehouse 12')).querySelectorAll('button')[1].click()");
        await driver.wait(until.elementLocated(By.css(cell('A','input'))), 5000);
        await waitText('#add-plan-title', 'Edit Plan');
        assert.equal(await find('#plan-date').getAttribute('value'), date);
        assert.equal(await find(cell('A','input')).getAttribute('value'), 'Warehouse 12');
        assert.equal(await find(cell('E-125','input')).getAttribute('value'), 'Warehouse 5');
        if (status === 'Unplanned') return chooseDraft();
        await click('#plan-action option[value="Planned"]');
        await click('#publish-plans');
        await driver.wait(async () => (await driver.findElements(By.css('#plan-review'))).length === 0, 5000);
      };
      await editAssignment('Planned');
      assert.ok((await myPlans(0)).some(row => row.location === 'Warehouse 12'));
      await editAssignment('Unplanned');
      await ready();
      await find(cell('A','input')).clear();
      await click('#plan-action option[value="Planned"]');
      await click('#publish-plans');
      await driver.wait(async () => (await driver.findElements(By.css('#plan-review'))).length === 0, 5000);
      assert.ok(!(await myPlans(0)).some(row => row.date === date));
      assert.equal(await Planning.countDocuments({ date, daily_key: { $exists:true } }), 2);
      await driver.executeScript("Array.from(document.querySelectorAll('#old-list tr')).find(r=>r.innerText.includes('Test-A')).querySelectorAll('button')[1].click()");
      await driver.wait(until.elementLocated(By.css(cell('A','input'))), 5000);
      assert.equal(await find('#plan-date').getAttribute('value'), '2099-01-01');
      assert.equal(await find(cell('A','input')).getAttribute('value'), 'Warehouse');
      assert.equal(await find(cell('B','input')).getAttribute('value'), '');
      await find(cell('A','input')).sendKeys(' revised');
      await click('#plan-action option[value="Planned"]');
      await click('#publish-plans');
      await driver.wait(async () => (await driver.findElements(By.css('#plan-review'))).length === 0, 5000);
      assert.equal((await Planning.findOne({number:'Test-A'})).location, 'Warehouse revised');
      assert.equal((await Planning.findOne({number:'Test-B'})).location, 'Warehouse');
      console.log('Edit Plan prefill, daily and earlier plans passed');
      console.log('Daily drafts, bulk publishing, private assignments and unpublishing passed');
      await click('#logout');
      await driver.wait(until.elementLocated(By.css('#login-form')), 5000);
      await click('[value=engineer]');
      await find('#userid').sendKeys('example person');
      await find('#password').sendKeys(employeePassword);
      await click('#login-btn');
      await driver.wait(until.elementLocated(By.css('#identity')), 5000);
      await waitText('#identity', 'Employee code: E-125');
      await click('a[href="#planning"]');
      await waitText('#records', 'Site assignment');
      await waitText('#records', 'Warehouse 5');
      assert.equal((await driver.findElements(By.css('#records details'))).length, 1);
      await Planning.updateOne({ employee_code:'E-125' }, { status:'Unplanned' });
      await click('#switch');
      await waitText('#message', 'No plans assigned');
      console.log('Planning assignment, privacy and reassignment passed');
      await click('a[href="#vouchers"]');
      await waitText('#identity', 'Example Person');
      assert.equal(await driver.executeScript("return fetch('/api/engineers').then(r => r.status)"), 403);
      await click('#logout');
      await driver.wait(until.elementLocated(By.css('#login-form')), 5000);
      console.log('Directory and name login passed');
      await click('[href="/signup"]');
      const secret = randomUUID();
      await find('#name').sendKeys('Same Name');
      await find('#userid').sendKeys('New.Engineer');
      await find('#password').sendKeys(secret);
      await find('#confirm').sendKeys(secret);
      await click('#signup-form [type=submit]');
      await driver.wait(until.elementLocated(By.css('.registered')), 5000);
      assert.equal(await find('#userid').getAttribute('value'), 'new.engineer');
      assert.equal(await find('[value=engineer]').isSelected(), true);
      const post = (route, data) => fetch(base + 'auth/' + route, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
      });
      assert.equal((await post('login', { userid: 'Same Name', password: accounts[0].password, role: 'engineer' })).status, 401);
      const signup = {name:'Same Name', userid:'NEW.ENGINEER', password:secret, confirm:secret};
      assert.equal((await post('signup', signup)).status, 409);
      assert.equal((await post('signup', {...signup, userid:'admin'})).status, 409);
      assert.equal((await post('signup', {...signup, userid:'other', role:'admin'})).status, 403);
      assert.equal((await post('signup', {...signup, userid:'other', employee_code:'A'})).status, 403);
      assert.equal((await post('login', {...signup, role:'admin'})).status, 401);
      assert.equal((await post('login', {...signup, role:'engineer',password:'incorrect'})).status, 401);
      const stored = await mongoose.connection.collection('engineeraccounts').findOne({ userid:'new.engineer' });
      assert.notEqual(stored.password, secret);
      assert.match(stored.employee_code, /^ENG-/);
      await find('#password').sendKeys(secret);
      await click('#login-btn');
      await driver.wait(until.elementLocated(By.css('.day-title')), 5000);
      await click('.day-actions a[href="#dcr"]');
      await driver.wait(until.elementLocated(By.css('#workspace:not([hidden])')), 5000);
      await waitText('#identity', stored.employee_code);
      await click('#switch');
      await waitText('#message', 'No DCRs');
      await click('#logout');
      await driver.wait(until.elementLocated(By.css('#login-form')), 5000);
      console.log('Sign-up, sign-in and account isolation passed');
      await click('[value=engineer]');
      await find('#userid').sendKeys(accounts[0].userid);
      await find('#password').sendKeys(accounts[0].password);
      await click('#login-btn');
      await driver.wait(until.elementLocated(By.css('.day-title')), 5000);
      await click('.day-actions a[href="#dcr"]');
      await driver.wait(until.elementLocated(By.css('#workspace:not([hidden])')), 5000);
      await find('[name=location]').sendKeys('Test site');
      await find('#dcr-form textarea[name=description]').sendKeys('Browser DCR');
      await click('#dcr-form button');
      await waitText('#feedback', 'saved.');
      await click('#switch');
      await waitText('#records', 'DCR/');
      await click('a[href="#vouchers"]');
      await find('[name=project_name]').sendKeys('Test project');
      await click('[name=expense_head] option:nth-child(2)');
      await find('[name=distance_km]').sendKeys('25');
      assert.equal(await find('[name=amount]').getAttribute('value'), '');
      await click('[name=vehicle_type] option[value=Bike]');
      assert.equal(await find('[name=amount]').getAttribute('value'), '75.00');
      await click('[name=vehicle_type] option[value=Car]');
      assert.equal(await find('[name=distance_km]').getAttribute('value'), '25');
      await click('[name=bill_available] option[value=false]');
      await find('#vouchers-form textarea').sendKeys('Browser voucher');
      await click('#vouchers-form button');
      await waitText('#feedback', 'submitted.');
      await click('#switch');
      await waitText('#records', 'EV/');
      const doc = await Voucher.findOne({ description: 'Browser voucher' });
      assert.equal(doc.amount, 200);
      assert.equal(doc.employee_code, 'A');
      assert.equal(doc.approval_status, 'Submitted');
      assert.equal((await Dcr.findById(doc.dcr_id)).employee_code, 'A');
      const spoof = await driver.executeScript(`return fetch('/api/my/dcr', {
        method:'POST',headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ employee:'Other', employee_code:'B', date:'2025-01-01',
          location:'Test',description:'Override',status:'Leave' })
      }).then(r => r.status)`);
      assert.equal(spoof, 201);
      assert.equal((await Dcr.findOne({ description: 'Override' })).employee_code, 'A');
      assert.equal(await Voucher.countDocuments({ employee_code: 'B' }), 1);
    } finally {
      await driver.quit();
    }
    console.log('Engineer isolation and browser form submissions passed');
  } finally {
    if (server && server.exitCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    if (mongoose.connection.name === db) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });