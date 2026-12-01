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
    window.mockRateRequests = 0;
    window.fetch = (url, options) => {
      if (url === 'https://open.er-api.com/v6/latest/JPY') {
        window.mockRateRequests += 1;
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

test('desktop calculation, annual gross, fixed-pay savings and integer amounts', async t => {
  const { page, mock } = await newPage(t, { viewport: { width: 1366, height: 900 } });
  await mock();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + basePath);
  assert.equal(await page.locator('header nav').count(), 0);
  assert.equal(await page.getByRole('button', { name: /复制结果|导出 CSV/ }).count(), 0);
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

  await textIs(page, '#scenario-results tr.current td:first-of-type', '14,899 元');
  const comparison = page.locator('#scenario-results tbody tr').filter({ has: page.getByRole('rowheader', { name: '24.00', exact: true }) });
  assert.equal(await comparison.locator('td').nth(1).innerText(), '-316 元');
  assert.match(await page.locator('#budget-results').innerText(), /1,560,000 円/);
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('salary sliders support touch, small and large steps, and exact manual input', async t => {
  const { page, mock } = await newPage(t, { ...devices['iPhone 13'], viewport: { width: 320, height: 740 } });
  await mock();
  await page.goto(origin + basePath);
  const amount = page.locator('#salary-amount');
  const unit = page.locator('#salary-unit');
  const slider = page.getByRole('slider', { name: /滑动调整[月年]薪/ });
  const scale = page.locator('.salary-ticks');
  const range = () => slider.evaluate(input => [input.min, input.max, input.step].map(Number));

  await textIs(page, '#hero-jpy', '240,000 円');
  assert.deepEqual(await range(), [200000, 800000, 10000]);
  assert.equal(await scale.locator('.salary-tick').count(), 61);
  assert.equal(await scale.locator('.salary-tick.major').count(), 13);
  await slider.press('ArrowRight');
  assert.equal(await amount.inputValue(), '310000');
  await slider.press('PageUp');
  assert.equal(await amount.inputValue(), '360000');
  await textIs(page, '#hero-jpy', '288,000 円');

  await slider.scrollIntoViewIfNeeded();
  const bounds = await slider.boundingBox();
  await page.touchscreen.tap(bounds.x + bounds.width * .7, bounds.y + bounds.height / 2);
  const touched = Number(await amount.inputValue());
  assert.ok(touched > 360000 && touched <= 800000 && touched % 10000 === 0);

  await amount.fill('329,876');
  assert.equal(await slider.inputValue(), '330000');
  await textIs(page, '#salary-gross-annual', '3,958,512 円');
  await amount.fill('0');
  assert.equal(await slider.inputValue(), '200000');
  await textIs(page, '#hero-jpy', '0 円');
  await slider.press('Home');
  assert.equal(await amount.inputValue(), '200000');

  await unit.selectOption('year');
  assert.deepEqual(await range(), [2000000, 8000000, 100000]);
  await slider.press('Home');
  await slider.press('PageUp');
  assert.equal(await amount.inputValue(), '2500000');
  await slider.press('ArrowRight');
  assert.equal(await amount.inputValue(), '2600000');
  await slider.press('End');
  assert.equal(await amount.inputValue(), '8000000');
  await slider.press('PageDown');
  await textIs(page, '#salary-gross-annual', '7,500,000 円');
  await page.reload();
  assert.equal(await slider.inputValue(), '7500000');

  await amount.fill('9,000,123');
  assert.equal(await slider.inputValue(), '8000000');
  await textIs(page, '#salary-gross-annual', '9,000,123 円');
  await amount.fill('bad');
  await slider.press('Home');
  assert.equal(await amount.getAttribute('aria-invalid'), null);
  assert.equal(await amount.inputValue(), '2000000');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await unit.selectOption('hour');
  assert.equal(await page.locator('#salary-slider').isVisible(), false);
  await amount.fill('1800');
  assert.equal(await amount.inputValue(), '1800');
});

test('manual conversions, chart, refresh, reload and reset are consistent', async t => {
  const { page, mock } = await newPage(t);
  await mock();
  await page.goto(origin + basePath);
  await textIs(page, '#rate-kind', '最新参考汇率');
  await textIs(page, '#chart-current', '1 元 ≈ 23.49 円');
  const exchange = page.locator('#exchange');
  assert.equal(await exchange.getByRole('button').count(), 1);
  assert.equal(await exchange.getByRole('button', { name: '重置汇率' }).count(), 1);
  assert.doesNotMatch(await exchange.innerText(), /数据来源|数据日期|换汇时以服务商报价为准/);
  assert.match(await exchange.locator('#rate-fetched').innerText(), /\d{4}[/年]/);
  assert.equal(await page.locator('footer #rate-credit').isVisible(), true);
  await page.locator('#rate-inverse').fill('23.95');
  await textIs(page, '#chart-current', '1 元 ≈ 23.95 円');
  const quotes = await exchange.locator('#scenario-results tbody th > span').allTextContents();
  assert.deepEqual(quotes, ['22.00', '23.00', '23.95当前汇率', '24.00', '25.00']);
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
  await page.reload();
  await textIs(page, '#rate-kind', '手动模拟汇率');
  assert.equal(await page.locator('#rate-direct').inputValue(), '8.13');
  await textIs(page, '#chart-current', '100 円 ≈ 8.13 元');

  const previousRequests = await page.evaluate(() => window.mockRateRequests);
  await page.getByRole('button', { name: '重置汇率' }).click();
  await textIs(page, '#rate-kind', '最新参考汇率');
  assert.equal(await page.evaluate(() => window.mockRateRequests), previousRequests + 1);
  assert.equal(await page.locator('#rate-direct').inputValue(), '4.26');
  await page.locator('#theme').selectOption('dark');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.locator('#salary-amount').fill('900000');
  await page.evaluate(() => localStorage.setItem('other-app', 'preserved'));
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#reset').click();
  await textIs(page, '#hero-jpy', '240,000 円');
  await textIs(page, '#feedback', '已恢复默认设置。');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'system');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), SETTINGS_KEY), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('other-app')), 'preserved');
});

test('fallback and failure use data with the right provenance and still calculate', async t => {
  const { page, mock } = await newPage(t, {}, 'fallback');
  await mock();
  await page.goto(origin + basePath);
  await textIs(page, '#rate-kind', '最新参考汇率');
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).provider, QUOTE_KEY), 'frankfurter');
  assert.equal(await page.locator('#rate-credit').isVisible(), false);
  await page.evaluate(() => { window.mockRateMode = 'error'; });
  await page.getByRole('button', { name: '重置汇率' }).click();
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
  assert.equal(await page.locator('.topbar-inner').evaluate(header => {
    const brand = header.querySelector('.brand').getBoundingClientRect();
    const theme = header.querySelector('#theme').getBoundingClientRect();
    return header.children.length === 2 && Math.abs(brand.top + brand.height / 2 - theme.top - theme.height / 2) < 1;
  }), true);
  assert.equal(await page.locator('#salary-basis').inputValue(), 'net');
  assert.equal(await page.locator('#salary-payMonths').inputValue(), '18');
  assert.equal(await page.locator('#salary-amount').evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'dark');
  for (const width of [320, 768, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await page.evaluate(() => {
      const exchange = document.querySelector('#exchange');
      const scenario = document.querySelector('#scenario');
      const inputs = exchange.querySelector('.exchange-inputs');
      return exchange.contains(scenario) && inputs.getBoundingClientRect().bottom < scenario.getBoundingClientRect().top
        && document.documentElement.scrollWidth <= innerWidth;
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
  await page.locator('#rate-inverse').fill('20');
  await textIs(page, '#rate-kind', '手动模拟汇率');
  await page.getByRole('button', { name: '重置汇率' }).click();
  await textIs(page, '#rate-kind', '历史缓存汇率');
  assert.equal(await page.locator('#rate-direct').inputValue(), '4.26');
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
