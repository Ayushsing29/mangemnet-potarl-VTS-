'use strict';

const { Builder, By, until } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');
const assert = require('assert');

require('dotenv').config();
const BASE = 'http://localhost:3000';
const TIMEOUT = 15000;

// ── Helper ─────────────────────────────────────────────────────────────────
function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ── Driver setup ───────────────────────────────────────────────────────────
let driver;

before(async function () {
  this.timeout(30000);
  const opts = new chrome.Options();
  opts.addArguments('--headless=new', '--disable-dev-shm-usage', '--window-size=1280,900');

  driver = await new Builder()
    .forBrowser('chrome')
    .setChromeOptions(opts)
    .setChromeService(new chrome.ServiceBuilder(require('chromedriver').path))
    .build();
  await driver.get(BASE + '/login');
  await driver.findElement(By.css('[value=admin]')).click();
  await driver.findElement(By.id('userid')).sendKeys(process.env.ADMIN_USERID || 'admin');
  await driver.findElement(By.id('password')).sendKeys(process.env.ADMIN_PASSWORD || 'Admin@123');
  await driver.findElement(By.id('login-btn')).click();
  await driver.wait(until.urlContains('/admin-dashboard'), TIMEOUT);
});

after(async function () {
  if (driver) await driver.quit();
});

// ── Utility functions ──────────────────────────────────────────────────────
async function navigate(hash) {
  await driver.get(`${BASE}/#${hash}`);
  await driver.wait(
    until.elementLocated(By.css(`nav a[href="#${hash}"].on`)),
    TIMEOUT,
    `Nav link for #${hash} did not become active`
  );
  await sleep(600); // allow list to load
}

async function waitForList() {
  await driver.wait(until.elementLocated(By.css('#list table')), TIMEOUT);
  await sleep(300);
}

async function openAddDialog(page) {
  const btn = await driver.findElement(By.css('.bar button.primary'));
  await btn.click();
  await driver.wait(until.elementLocated(By.css('dialog[open]')), TIMEOUT);
  await sleep(300);
}

async function fillInput(nameAttr, value) {
  const el = await driver.findElement(By.css(`dialog input[name="${nameAttr}"], dialog select[name="${nameAttr}"]`));
  const tag = await el.getTagName();
  if (tag === 'select') {
    const { Select } = require('selenium-webdriver/lib/select');
    const sel = new Select(el);
    await sel.selectByVisibleText(value);
  } else {
    await el.clear();
    await el.sendKeys(value);
  }
}

async function selectOption(nameAttr, visibleText) {
  const el = await driver.findElement(By.css(`dialog select[name="${nameAttr}"]`));
  // Use JS to set the value
  const opts = await el.findElements(By.css('option'));
  for (const opt of opts) {
    const txt = await opt.getText();
    if (txt.trim() === visibleText) {
      const val = await opt.getAttribute('value');
      await driver.executeScript(
        'arguments[0].value = arguments[1]; arguments[0].dispatchEvent(new Event("change"))',
        el, val
      );
      break;
    }
  }
}

async function submitDialog() {
  const btn = await driver.findElement(By.css('dialog button[type="submit"]'));
  await btn.click();
  // Wait for dialog to close (success) or error message to appear
  await driver.wait(async () => {
    try {
      const err = await driver.findElement(By.css('#error'));
      const txt = await err.getText();
      if (txt) return true; // validation error shown
    } catch (_) {}
    try {
      await driver.findElement(By.css('dialog[open]'));
      return false; // dialog still open, waiting
    } catch (_) {
      return true; // dialog closed → success
    }
  }, TIMEOUT);
  await sleep(500);
}

async function getErrorText() {
  try {
    const el = await driver.findElement(By.css('#error'));
    return (await el.getText()).trim();
  } catch (_) {
    return '';
  }
}

async function closeDialog() {
  try {
    const btn = await driver.findElement(By.css('dialog button:not([type="submit"])'));
    await btn.click();
    await sleep(300);
  } catch (_) {}
}

// ═══════════════════════════════════════════════════════════════════════════
// SUITE: General / Navigation
// ═══════════════════════════════════════════════════════════════════════════
describe('DCR App — Navigation', function () {
  this.timeout(30000);

  it('loads the home page and redirects to #dcr', async function () {
    await driver.get(BASE);
    await driver.wait(until.elementLocated(By.css('nav')), TIMEOUT);
    const hash = await driver.executeScript('return location.hash');
    assert.strictEqual(hash, '#dcr', 'Should redirect to #dcr by default');
  });

  it('shows all three nav links', async function () {
    const links = await driver.findElements(By.css('nav a'));
    const texts = await Promise.all(links.map(l => l.getText()));
    assert.ok(texts.includes('DCR'), 'Missing DCR nav link');
    assert.ok(texts.includes('Planning'), 'Missing Planning nav link');
    assert.ok(texts.includes('Vouchers'), 'Missing Vouchers nav link');
  });

  it('navigates to Planning page', async function () {
    const link = await driver.findElement(By.css('nav a[href="#planning"]'));
    await link.click();
    await driver.wait(until.elementLocated(By.css('nav a[href="#planning"].on')), TIMEOUT);
    const h1 = await driver.findElement(By.css('main h1'));
    assert.strictEqual(await h1.getText(), 'Planning');
  });

  it('navigates to Vouchers page', async function () {
    const link = await driver.findElement(By.css('nav a[href="#vouchers"]'));
    await link.click();
    await driver.wait(until.elementLocated(By.css('nav a[href="#vouchers"].on')), TIMEOUT);
    const h1 = await driver.findElement(By.css('main h1'));
    assert.strictEqual(await h1.getText(), 'Vouchers');
  });

  it('navigates back to DCR page', async function () {
    const link = await driver.findElement(By.css('nav a[href="#dcr"]'));
    await link.click();
    await driver.wait(until.elementLocated(By.css('nav a[href="#dcr"].on')), TIMEOUT);
    const h1 = await driver.findElement(By.css('main h1'));
    assert.strictEqual(await h1.getText(), 'DCR');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SUITE: Planning page
// ═══════════════════════════════════════════════════════════════════════════
describe('Planning Page', function () {
  before(async function () {
    await driver.get(BASE + '/admin-dashboard#planning');
    await driver.wait(until.elementLocated(By.css('#old-list table')), TIMEOUT);
    await driver.findElement(By.css('.bar .btn-primary')).click();
    await driver.wait(until.elementLocated(By.css('#daily-planning tbody tr')), TIMEOUT);
  });

  it('shows a date picker and one editable row per employee', async function () {
    const date = await driver.findElement(By.id('plan-date'));
    assert.strictEqual(await date.getAttribute('type'), 'date');
    const rows = await driver.findElements(By.css('#daily-planning tbody tr'));
    const count = await driver.executeScript("return fetch('/api/engineers').then(r => r.json()).then(r => r.data.length)");
    assert.strictEqual(rows.length, count);
    const first = rows[0];
    assert.ok(await first.findElement(By.name('location')).isEnabled());
    assert.equal((await first.findElements(By.css('select'))).length, 0);
    const options = await driver.findElements(By.css('#plan-action option:not([disabled])'));
    assert.deepStrictEqual(await Promise.all(options.map(o => o.getText())), ['Planned', 'Unplanned']);
    assert.equal((await driver.findElements(By.css('#daily-planning [type=submit]'))).length, 0);
  });

  it('loads an empty date with no action selected and restores the original date', async function () {
    const calendar = await driver.findElement(By.id('plan-date'));
    const initial = await calendar.getAttribute('value');
    async function change(value) {
      const first = await driver.findElement(By.css('#daily-planning tbody tr'));
      await driver.executeScript("arguments[0].value=arguments[1]; arguments[0].dispatchEvent(new Event('change'))",calendar,value);
      await driver.wait(until.stalenessOf(first), TIMEOUT);
      await driver.wait(until.elementLocated(By.css('#daily-planning tbody tr')), TIMEOUT);
    }
    await change('2100-12-31');
    assert.equal(await driver.findElement(By.css('#plan-action')).getAttribute('value'), '');
    await change(initial);
    await driver.findElement(By.id("close-plan")).click();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SUITE: DCR page
// ═══════════════════════════════════════════════════════════════════════════
describe('DCR Page', function () {
  this.timeout(60000);

  before(async function () {
    await navigate('dcr');
    await waitForList();
  });

  it('renders the list table', async function () {
    const table = await driver.findElement(By.css('#list table'));
    assert.ok(table, 'DCR table not rendered');
  });

  it('has an "Add DCR" button', async function () {
    const btn = await driver.findElement(By.css('.bar button.primary'));
    assert.ok((await btn.getText()).includes('DCR'), 'Add DCR button not found');
  });

  it('opens the add dialog', async function () {
    await openAddDialog('dcr');
    const dlg = await driver.findElement(By.css('dialog[open]'));
    const html = await dlg.getAttribute('innerHTML');
    assert.ok(html.includes('employee'), 'Employee field missing in DCR dialog');
    await closeDialog();
  });

  it('shows validation error when required fields are empty', async function () {
    await openAddDialog('dcr');
    const dateInput = await driver.findElement(By.css('dialog input[name="date"]'));
    await driver.executeScript('arguments[0].value=""', dateInput);
    await submitDialog();
    const err = await getErrorText();
    assert.ok(err.length > 0, `Expected validation error, got: "${err}"`);
    await closeDialog();
  });

  it('creates a DCR record with valid data', async function () {
    await openAddDialog('dcr');
    await fillInput('employee', 'DCR Employee');
    await fillInput('location', 'Field Site A');
    const dateInput = await driver.findElement(By.css('dialog input[name="date"]'));
    const dateVal = await dateInput.getAttribute('value');
    if (!dateVal) await fillInput('date', '2026-12-26');
    await fillInput('customer_name', 'Customer X');
    await fillInput('time_spent', '2h 30m');
    await fillInput('work_detail', 'Installation');
    await fillInput('team_member', 'Member A');
    await fillInput('description', 'Selenium DCR test');
    await selectOption('status', 'On-site');
    await submitDialog();
    const err = await getErrorText();
    assert.strictEqual(err, '', `Unexpected error: ${err}`);
    await waitForList();
    const bodyText = await driver.findElement(By.css('#list table')).getText();
    assert.ok(bodyText.includes('DCR Employee'), 'DCR record not found in table after creation');
  });

  it('can search DCR records', async function () {
    const searchBox = await driver.findElement(By.css('#q-search'));
    await searchBox.clear();
    await searchBox.sendKeys('Selenium DCR test');
    await sleep(800);
    const bodyText = await driver.findElement(By.css('#list table')).getText();
    assert.ok(bodyText.includes('Selenium DCR test'), 'Search failed for DCR record');
    await searchBox.clear();
    await sleep(500);
  });

  it('opens View dialog and shows DCR detail', async function () {
    await waitForList();
    const viewBtns = await driver.findElements(By.css('#list table button'));
    if (viewBtns.length === 0) this.skip();
    await viewBtns[0].click();
    await driver.wait(until.elementLocated(By.css('dialog[open]')), TIMEOUT);
    const dlgText = await driver.findElement(By.css('dialog[open]')).getText();
    assert.ok(dlgText.length > 0, 'DCR view dialog is empty');
    await closeDialog();
  });

  it('shows the status filter dropdown', async function () {
    const sel = await driver.findElement(By.css('#q-status'));
    assert.ok(sel, 'Status filter missing on DCR page');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SUITE: Vouchers page
// ═══════════════════════════════════════════════════════════════════════════
describe('Vouchers Page', function () {
  this.timeout(60000);

  before(async function () {
    await navigate('vouchers');
    await waitForList();
  });

  it('renders the vouchers table with Amount column', async function () {
    const headers = await driver.findElements(By.css('#list table th'));
    const texts = await Promise.all(headers.map(h => h.getText()));
    assert.ok(texts.some(t => t.toUpperCase().includes('AMOUNT')), 'Amount column missing in Vouchers table');
  });

  it('has a type filter dropdown with 4 options', async function () {
    const typeSel = await driver.findElement(By.css('#q-type'));
    const opts = await typeSel.findElements(By.css('option'));
    assert.ok(opts.length >= 4, `Expected at least 4 type options (blank + 3 types), got ${opts.length}`);
  });

  it('opens the add Voucher dialog', async function () {
    await openAddDialog('vouchers');
    const dlg = await driver.findElement(By.css('dialog[open]'));
    const html = await dlg.getAttribute('innerHTML');
    assert.ok(html.includes('amount'), 'Amount field missing in Voucher dialog');
    await closeDialog();
  });

  it('shows validation error for missing amount', async function () {
    await openAddDialog('vouchers');
    const dateInput = await driver.findElement(By.css('dialog input[name="date"]'));
    const dateVal = await dateInput.getAttribute('value');
    if (!dateVal) await fillInput('date', '2026-12-26');
    await fillInput('description', 'Test voucher');
    // Leave amount empty / 0
    const amtInput = await driver.findElement(By.css('dialog input[name="amount"]'));
    await driver.executeScript('arguments[0].value=""', amtInput);
    await submitDialog();
    const err = await getErrorText();
    assert.ok(err.length > 0, `Expected validation error for missing amount, got: "${err}"`);
    await closeDialog();
  });

  it('creates a Receipt voucher with valid data', async function () {
    await openAddDialog('vouchers');
    await fillInput('employee', 'Voucher Employee');
    const dateInput = await driver.findElement(By.css('dialog input[name="date"]'));
    const dateVal = await dateInput.getAttribute('value');
    if (!dateVal) await fillInput('date', '2026-12-26');
    await fillInput('description', 'Selenium voucher test');
    await fillInput('amount', '500');
    await selectOption('type', 'Receipt');
    await submitDialog();
    const err = await getErrorText();
    assert.strictEqual(err, '', `Unexpected error: ${err}`);
    await waitForList();
    const bodyText = await driver.findElement(By.css('#list table')).getText();
    assert.ok(bodyText.includes('Voucher Employee') || bodyText.includes('Receipt'), 'Voucher not found in table');
  });

  it('can filter vouchers by type', async function () {
    const typeSel = await driver.findElement(By.css('#q-type'));
    await driver.executeScript(
      'arguments[0].value="Receipt"; arguments[0].dispatchEvent(new Event("change"))',
      typeSel
    );
    await sleep(800);
    const bodyText = await driver.findElement(By.css('#list table')).getText();
    assert.ok(!bodyText.includes('Payment') && !bodyText.includes('Journal') || bodyText.includes('No records'), 'Type filter not working correctly');
    // Reset
    await driver.executeScript(
      'arguments[0].value=""; arguments[0].dispatchEvent(new Event("change"))',
      typeSel
    );
    await sleep(400);
  });

  it('opens View dialog for first voucher', async function () {
    await waitForList();
    const viewBtns = await driver.findElements(By.css('#list table button'));
    if (viewBtns.length === 0) this.skip();
    await viewBtns[0].click();
    await driver.wait(until.elementLocated(By.css('dialog[open]')), TIMEOUT);
    const dlgText = await driver.findElement(By.css('dialog[open]')).getText();
    assert.ok(dlgText.length > 0, 'Voucher view dialog is empty');
    await closeDialog();
  });

  it('shows from/to date filter inputs', async function () {
    const fromInput = await driver.findElement(By.css('#q-from'));
    const toInput = await driver.findElement(By.css('#q-to'));
    assert.ok(fromInput && toInput, 'Date range filters missing');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SUITE: API endpoints (direct HTTP checks)
// ═══════════════════════════════════════════════════════════════════════════
describe('API Endpoints', function () {
  this.timeout(15000);

  it('GET /api/planning returns JSON with success:true', async function () {
    await driver.get(`${BASE}/api/planning`);
    const src = await driver.findElement(By.css('body')).getText();
    const json = JSON.parse(src);
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data), 'data should be array');
  });

  it('GET /api/dcr returns JSON with success:true', async function () {
    await driver.get(`${BASE}/api/dcr`);
    const src = await driver.findElement(By.css('body')).getText();
    const json = JSON.parse(src);
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data), 'data should be array');
  });

  it('GET /api/vouchers returns JSON with success:true', async function () {
    await driver.get(`${BASE}/api/vouchers`);
    const src = await driver.findElement(By.css('body')).getText();
    const json = JSON.parse(src);
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data), 'data should be array');
  });

  it('GET /api/unknown-resource returns 404', async function () {
    await driver.get(`${BASE}/api/nonexistent`);
    const src = await driver.findElement(By.css('body')).getText();
    const json = JSON.parse(src);
    assert.strictEqual(json.success, false);
  });
});
