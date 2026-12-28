// Run with node test/login-smoke.js against the local development server.
require('dotenv').config();
const { Builder, By, until } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');
const assert = require('node:assert/strict');
const base = 'http://localhost:3000';

async function checkLogin() {
  const driver = await new Builder().forBrowser('chrome')
    .setChromeService(new chrome.ServiceBuilder(require('chromedriver').path))
    .setChromeOptions(new chrome.Options().setUserPreferences({
      'credentials_enable_service': false,
      'profile.password_manager_enabled': false,
      'profile.password_manager_leak_detection': false
    }).addArguments('--headless=new', '--disable-features=PasswordLeakDetection'))
    .build();
  const find = selector => driver.findElement(By.css(selector));
  const click = selector => find(selector).click();
  const status = path => driver.executeScript(
    "return fetch(arguments[0]).then(response => response.status)", path);
  async function checkBrand() {
    await driver.wait(async () => driver.executeScript(`
      const logo = document.querySelector('.company-logo');
      if (!logo || !logo.naturalWidth) return false;
      const rect = logo.getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
    `), 5000);
  }
  const waitFor = path => driver.wait(until.urlContains(path), 5000);
  try {
    await driver.get(base + '/signup');
    await checkBrand();
    await driver.get(base + '/index.html');
    await waitFor('/login');
    assert.equal(await status('/api/planning'), 401);
    for (const width of [1440, 768, 375]) {
      await driver.sendDevToolsCommand('Emulation.setDeviceMetricsOverride',
        {width, height: 800, mobile: width < 600, deviceScaleFactor: 1});
      await checkBrand();
      assert.equal(await driver.executeScript('return document.documentElement.scrollWidth'), width);
    }
    await click('#login-btn');
    assert.match(await find('#login-msg').getText(), /Choose/);
    for (const [lang, script] of [['hi', /[\u0900-\u097f]/], ['gu', /[\u0a80-\u0aff]/]]) {
      await click('#language option[value=' + lang + ']');
      assert.match(await find('#login-msg').getText(), script);
      assert.match(await find('h1').getText(), script);
      assert.match(await find('#toggle-pwd').getText(), script);
      assert.equal(await driver.executeScript('return document.documentElement.scrollWidth <= innerWidth'), true);
    }
    await driver.navigate().refresh();
    assert.equal(await find('#language').getAttribute('value'), 'gu');
    await click('[value=engineer]');
    await find('#userid').sendKeys('example');
    await find('#password').sendKeys('test');
    await click('#language option[value=en]');
    assert.equal(await find('#userid').getAttribute('value'), 'example');
    assert.equal(await find('#password').getAttribute('value'), 'test');
    assert.equal(await find('[value=engineer]').isSelected(), true);
    await find('#userid').clear();
    await find('#password').clear();
    await click('#toggle-pwd');
    assert.equal(await find('#password').getAttribute('type'), 'text');
    await click('#toggle-pwd');
    assert.equal(await find('#password').getAttribute('type'), 'password');
    for (const role of ['engineer', 'admin']) {
      if (role === 'admin') await driver.sendDevToolsCommand('Emulation.clearDeviceMetricsOverride', {});
      const other = role === 'admin' ? 'engineer' : 'admin';
      const prefix = role.toUpperCase();
      await find('#userid').sendKeys(process.env[prefix + '_USERID'] || role);
      await find('#password').sendKeys(process.env[prefix + '_PASSWORD'] ||
        (role === 'admin' ? 'Admin@123' : 'Engineer@123'));
      await click('[value=' + other + ']');
      await click('#login-btn');
      await driver.wait(until.elementTextContains(find('#login-msg'), 'Invalid'), 5000);
      await click('[value=' + role + ']');
      await click('#login-btn');
      await waitFor('/' + role + '-dashboard');
      await checkBrand();
      await driver.wait(until.elementLocated(By.css(role === 'admin' ? '.welcome-hero' : '.day-title')), 5000);
      assert.equal((await driver.findElements(By.css(role === 'admin' ? '.welcome-metrics a' : '.day-actions a'))).length, role === 'admin' ? 4 : 2);
      assert.equal(await status('/' + other + '-dashboard'), 403);
      assert.equal(await status('/api/planning'), role === 'admin' ? 200 : 403);
      if (role === 'engineer') {
        assert.equal(await driver.executeScript('return document.documentElement.scrollWidth <= innerWidth'), true);
        await click('.recent-work a[href="#vouchers-history"]');
        await driver.wait(until.elementIsVisible(find('#history')), 5000);
        await click('nav a[href="#home"]');
        await driver.wait(until.elementLocated(By.css('#overview:not([hidden]) .day-actions a[href="#dcr"]')), 5000);
        await click('.day-actions a[href="#dcr"]');
        await driver.wait(until.elementLocated(By.css('a[href="#dcr"][aria-current]')), 5000);
        await click('a[href="#vouchers"]');
        await driver.wait(until.elementLocated(By.css('a[href="#vouchers"][aria-current]')), 5000);
        await driver.wait(async () => Boolean(await find('#identity').getText()), 5000);
        assert.equal(await status('/api/my/dcr'), 200);
        assert.equal(await status('/api/my/vouchers'), 200);
        assert.equal(await status('/index.html'), 403);
        assert.equal(await status('/uploads/check.pdf'), 403);
      } else {
        await driver.wait(until.elementLocated(By.css('nav a')), 5000);
      }
      await click('#logout');
      await waitFor('/login');
      assert.equal(await status('/api/auth/session'), 401);
      console.log(role + ' passed');
    }
  } finally {
    await driver.quit();
  }
}
checkLogin().catch(error => { console.error(error); process.exitCode = 1; });