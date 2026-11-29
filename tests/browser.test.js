import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, devices, webkit } from 'playwright';
import { basePath, createPreviewServer } from '../scripts/serve.mjs';
import { LEGACY_KEY, QUOTE_KEY, SETTINGS_KEY } from '../js/storage.js';

const sample = { result: 'success', base_code: 'JPY', time_last_update_unix: 1767484800, rates: { CNY: .042567891 } };
const localFallback = { base: 'JPY', amount: 1, date: '2026-01-02', rates: { CNY: .041 } };
const engines = { chromium, webkit };
const engine = process.env.BROWSER_ENGINE ?? 'chromium';
let browser;
let server;
let origin;

before(async () => {
  browser = await engines[engine].launch({ executablePath: process.env.BROWSER_EXECUTABLE });
  server = createPreviewServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function newPage(t, options, rates = 'primary') {
  const context = await browser.newContext(options);
  t.after(() => context.close());
  return {
    context,
    page: await context.newPage(),
    mock: () => mockRates(context, rates),
  };
}

async function mockRates(context, rates = 'primary') {
  await context.addInitScript(({ rates, sample, localFallback }) => {
    const network = window.fetch.bind(window);
    window.mockRateMode = rates;
    window.fetch = (url, options) => {
      if (url === 'https://open.er-api.com/v6/latest/JPY') {
        return window.mockRateMode === 'primary' ? Promise.resolve(Response.json(sample)) : Promise.reject(new TypeError('offline provider'));
      }
      if (url === 'https://api.frankfurter.dev/v1/latest?base=JPY&symbols=CNY') {
        return window.mockRateMode === 'fallback' ? Promise.resolve(Response.json(localFallback)) : Promise.reject(new TypeError('offline provider'));
      }
      return network(url, options);
    };
  }, { rates, sample, localFallback });
}

async function textIs(page, selector, expected) {
  await page.waitForFunction(([query, text]) => document.querySelector(query)?.textContent.trim() === text, [selector, expected]);
}
async function workerControls(page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}

test('desktop calculation, annual gross, fixed-pay savings and integer CSV', async t => {
  const { page, mock } = await newPage(t, { viewport: { width: 1366, height: 900 } });
  await mock();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + basePath);
  await textIs(page, '#hero-jpy', '240,000 円');
  await textIs(page, '#salary-gross-annual', '3,600,000 円');
  await textIs(page, '.summary-card .card-heading', '收入明细');
  await textIs(page, '#rate-kind', '最新参考汇率');
  await page.locator('#salary-amount').fill('0');
  await textIs(page, '#hero-jpy', '0 円');
  for (const value of ['', '-650', '12.5', 'oops', '10000000000000000']) {
    await page.locator('#salary-amount').fill(value);
    await textIs(page, '#hero-jpy', '—');
    assert.equal(await page.locator('#salary-amount').getAttribute('aria-invalid'), 'true');
  }
  await page.locator('#salary-amount').fill('300000');
  await page.locator('#salary-yearEnd').fill('600000');
  await textIs(page, '#annual-net', '3,360,000 円');
  await textIs(page, '#salary-gross-annual', '4,200,000 円');
  await page.locator('#expense-rent').fill('80000');
  assert.match(await page.locator('.budget-highlight strong').innerText(), /200,000 円/);
  await page.locator('#budget-incomeMode').selectOption('fixed');
  assert.match(await page.locator('.budget-highlight strong').innerText(), /160,000 円/);
  await page.reload();
  assert.equal(await page.locator('#budget-incomeMode').inputValue(), 'fixed');
  assert.match(await page.locator('.budget-highlight strong').innerText(), /160,000 円/);
  await page.locator('#salary-payMode').selectOption('months');
  await page.locator('#salary-payMonths').fill('14');
  assert.equal(await page.locator('#salary-yearEnd').isVisible(), false);
  await textIs(page, '#annual-net', '3,360,000 円');
  await page.locator('#salary-unit').selectOption('year');
  await page.locator('#salary-amount').fill('4200000');
  await textIs(page, '#annual-net', '3,360,000 円');
  await page.locator('#salary-basis').selectOption('net');
  await textIs(page, '#annual-net', '4,200,000 円');
  await textIs(page, '#salary-gross-annual', '5,250,000 円');
  await textIs(page, '#salary-gross-note', '税后反推估算');
  await page.locator('#salary summary').click();
  await page.locator('#salary-deductionMode').selectOption('custom');
  await page.locator('#salary-deduction').fill('100');
  assert.match(await page.locator('#salary-results').innerText(), /无法反推税前收入/);

  await textIs(page, '#salary-gross-annual', '—');
  assert.equal(await page.getByRole('heading', { name: '薪资方案对比' }).count(), 0);
  await page.locator('#budget-incomeMode').selectOption('manual');
  await page.locator('#budget-income').fill('250000');
  await page.locator('#expense-rent').fill('80000');
  await page.locator('#expense-food').fill('40000');
  assert.match(await page.locator('#budget-results').innerText(), /130,000 円/);
  assert.match(await page.locator('#budget-results').innerText(), /52%/);

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]);
  assert.equal(download.suggestedFilename(), 'jpy-salary-results.csv');
  const csv = await readFile(await download.path(), 'utf8');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"预算","年度预计储蓄","1560000","/);
  assert.match(csv, /"汇率模拟","月均到手","","14899","23\.49","日元／1 元","","当前汇率"/);
  assert.match(csv, /"汇率模拟","月均差额","","-316","24\.00","日元／1 元","",""/);
  assert.doesNotMatch(csv, /方案 [ABC]/);
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('manual conversions, chart, refresh, reload, copy and reset are consistent', async t => {
  const { page, context, mock } = await newPage(t);
  await mock();
  await page.goto(origin + basePath);
  await textIs(page, '#rate-kind', '最新参考汇率');
  await textIs(page, '#chart-current', '1 元 ≈ 23.49 円');
  for (const quote of ['23.00', '24.00', '25.00']) {
    assert.match(await page.locator('#scenario-results').innerText(), new RegExp(quote.replace('.', '\\.')));
  }
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#rate-chart canvas');
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((pixel, index) => index % 4 === 3 && pixel > 0);
  });
  await page.locator('#rate-slider').evaluate(slider => {
    slider.value = '24';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await textIs(page, '#chart-current', '1 元 ≈ 24.00 円');
  await textIs(page, '#hero-cny', '约 10,000 元');
  await page.locator('#rate-inverse').fill('20');
  assert.equal(await page.locator('#rate-direct').inputValue(), '5.00');
  await textIs(page, '#hero-cny', '约 12,000 元');
  await page.locator('.quote-switch label').last().click();
  await textIs(page, '#chart-current', '100 円 ≈ 5.00 元');
  await textIs(page, '#hero-cny', '约 12,000 元');
  await page.locator('#rate-direct').fill('8.125');
  assert.equal(await page.locator('#rate-direct').getAttribute('aria-invalid'), 'true');
  await page.locator('#rate-direct').fill('8.13');
  assert.match(await page.locator('#scenario-results tr.current').innerText(), /8\.13.*当前汇率/s);
  await page.locator('#refresh-rate').click();
  await page.waitForFunction(() => !document.querySelector('#refresh-rate').disabled);
  await textIs(page, '#rate-kind', '手动模拟汇率');
  await page.reload();
  await textIs(page, '#rate-kind', '手动模拟汇率');
  assert.equal(await page.locator('#rate-direct').inputValue(), '8.13');
  await textIs(page, '#chart-current', '100 円 ≈ 8.13 元');

  if (engine === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('#copy').click();
    await textIs(page, '#feedback', '计算结果已复制。');
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /税后平均月收入/);
  }
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: () => Promise.reject(new Error('clipboard denied')) },
  }));
  await page.locator('#copy').click();
  assert.equal(await page.locator('#copy-dialog').isVisible(), true);
  assert.match(await page.locator('#copy-text').inputValue(), /税后平均月收入/);
  await page.getByRole('button', { name: '关闭' }).click();

  await page.locator('#restore-rate').click();
  await textIs(page, '#rate-kind', '最新参考汇率');
  assert.equal(await page.locator('#rate-direct').inputValue(), '4.26');
  await page.locator('#theme').selectOption('dark');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.locator('#salary-amount').fill('900000');
  await page.evaluate(() => localStorage.setItem('other-app', 'preserved'));
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#reset').click();
  await textIs(page, '#hero-jpy', '240,000 円');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'system');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), SETTINGS_KEY), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('other-app')), 'preserved');
});

test('fallback and failure use data with the right provenance and still calculate', async t => {
  const { page, mock } = await newPage(t, {}, 'fallback');
  await mock();
  await page.goto(origin + basePath);
  await textIs(page, '#rate-source', 'Frankfurter');
  await textIs(page, '#rate-date', '2026-01-02');
  await page.evaluate(() => { window.mockRateMode = 'error'; });
  await page.locator('#refresh-rate').click();
  await textIs(page, '#rate-kind', '历史缓存汇率');
  await textIs(page, '#rate-message', '暂时无法获取新的参考汇率。');
  assert.equal(await page.locator('#rate-direct').inputValue(), '4.10');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#reset').click();
  await textIs(page, '#rate-kind', '默认参考汇率');
  await textIs(page, '#rate-message', '暂时无法获取新的参考汇率。');
  await textIs(page, '#hero-cny', '约 10,320 元');
});

test('mobile layout, narrow viewport, keyboard focus and local data migration', async t => {
  const { page, context, mock } = await newPage(t, { ...devices['iPhone 13'], viewport: { width: 320, height: 740 }, colorScheme: 'dark' }, 'error');
  await mock();
  await context.addInitScript(key => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(key, '{"jpy":"0","months":"18","taxMode":false}');
      sessionStorage.setItem('seeded', 'yes');
    }
  }, LEGACY_KEY);
  await page.goto(origin + basePath);
  await textIs(page, '#hero-jpy', '0 円');
  assert.equal(await page.locator('#salary-basis').inputValue(), 'net');
  assert.equal(await page.locator('#salary-payMonths').inputValue(), '18');
  assert.equal(await page.locator('#salary-amount').evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'dark');
  for (const width of [320, 768, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await page.evaluate(() => {
      const exchange = document.querySelector('#exchange').getBoundingClientRect();
      const scenario = document.querySelector('#scenario').getBoundingClientRect();
      return exchange.bottom + 10 <= scenario.top && document.documentElement.scrollWidth <= innerWidth;
    }), true);
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator('#theme').focus();
  assert.equal(await page.locator('#theme').evaluate(node => node === document.activeElement), true);
  if (engine === 'chromium') {
    await page.keyboard.press('Tab');
    assert.notEqual(await page.evaluate(() => document.activeElement.id), 'theme');
  }
  await page.locator('#salary-amount').fill('125000');
  await page.reload();
  assert.equal(await page.locator('#salary-amount').inputValue(), '125000');
});

test('denied storage keeps forms and calculations working', async t => {
  const { page, context, mock } = await newPage(t, {}, 'error');
  await mock();
  await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
  await page.goto(origin + basePath);
  await textIs(page, '#hero-jpy', '240,000 円');
  await page.locator('#salary-amount').fill('100000');
  await textIs(page, '#hero-jpy', '80,000 円');
  assert.match(await page.locator('#storage-status').innerText(), /存储不可用/);
});

test('manifest and offline cache work under the Pages subdirectory', { skip: engine !== 'chromium' }, async t => {
  const profile = await mkdtemp(join(tmpdir(), 'jpy-chromium-'));
  const context = await chromium.launchPersistentContext(profile, { executablePath: process.env.BROWSER_EXECUTABLE });
  t.after(async () => { await context.close(); await rm(profile, { recursive: true, force: true }); });
  const page = context.pages()[0];
  await mockRates(context);
  await page.goto(origin + basePath);
  await textIs(page, '#rate-kind', '最新参考汇率');
  await workerControls(page);
  const cd = await context.newCDPSession(page);
  const { installabilityErrors } = await cd.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors, []);
  await cd.detach();
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), origin + basePath);
  assert.ok(await page.evaluate(key => localStorage.getItem(key), QUOTE_KEY));
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine, null, { timeout: 5_000 });
  assert.equal((await page.reload()).fromServiceWorker(), true);
  await textIs(page, '#rate-kind', '历史缓存汇率');
  assert.equal(await page.locator('#rate-direct').inputValue(), '4.26');
  assert.equal(await page.locator('#scenario-results tr.current').count(), 1);
  await page.locator('#salary-amount').fill('0');
  await textIs(page, '#hero-jpy', '0 円');
});

test('new worker replaces only its old cache and automatically reloads after approval', { skip: engine !== 'chromium' }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'jpy-pwa-'));
  for (const file of ['assets', 'js', 'index.html', 'manifest.json', 'sw.js']) await cp(file, join(temp, file), { recursive: true });
  const updateServer = createPreviewServer(temp).listen(0, '127.0.0.1');
  await once(updateServer, 'listening');
  t.after(async () => { updateServer.close(); await rm(temp, { recursive: true, force: true }); });
  const { page, mock } = await newPage(t);
  await mock();
  const address = `http://127.0.0.1:${updateServer.address().port}${basePath}`;
  await page.goto(address);
  await workerControls(page);
  await page.evaluate(() => caches.open('sibling-app'));
  const worker = join(temp, 'sw.js');
  const shell = join(temp, 'index.html');
  await writeFile(worker, (await readFile(worker, 'utf8')).replace(/const VERSION = '[^']+'/, "const VERSION = 'test-update'"));
  await writeFile(shell, (await readFile(shell, 'utf8')).replace('薪资与储蓄', '新版薪资与储蓄'));
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => null));
  await page.locator('#apply-update').click();
  await textIs(page, 'h1', '新版薪资与储蓄');
  const keys = await page.evaluate(() => caches.keys());
  assert.ok(keys.includes('sibling-app'));
  assert.deepEqual(keys.filter(key => key.startsWith('jpy-calculator:')), [`jpy-calculator:${address}:test-update`]);
});
