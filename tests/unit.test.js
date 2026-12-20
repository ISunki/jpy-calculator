import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateBudget, calculateSalary, DEFAULT_SALARY,
  formatRate, inverseRate, parseNumber, RULES, scenarioRates, simulateRates, toCny,
} from '../js/calculator.js';
import { DEFAULT_RATE, effectiveRate, fetchLatestRate, parseQuote, PROVIDERS } from '../js/exchange.js';
import { createStorage, defaultSettings, LEGACY_KEY, QUOTE_KEY, SETTINGS_KEY } from '../js/storage.js';

const close = (actual, expected, epsilon = 1e-8) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} ≈ ${expected}`);
const salary = data => calculateSalary({ ...DEFAULT_SALARY, ...data });
const fetchedAt = Date.UTC(2026, 0, 5);
const asOf = Date.UTC(2026, 0, 4);
const primary = { result: 'success', base_code: 'JPY', time_last_update_unix: asOf / 1000, rates: { CNY: .042567891 } };
const fallback = { base: 'JPY', amount: 1, date: '2026-01-02', rates: { CNY: .041 } };
const response = data => ({ ok: true, json: async () => data });

test('zero is a valid amount and never falls back to the example', () => {
  const result = salary({ monthlyAmount: 0 });
  assert.deepEqual(result.gross, { fixedMonth: 0, averageMonth: 0, annual: 0, fewerMonthsAdjustment: 0, annualExtras: 0, hourly: 0 });
  assert.deepEqual(result.net, result.gross);
});

test('number parsing accepts full-width digits and grouping and rejects unsafe or malformed inputs', () => {
  assert.equal(parseNumber('３００，０００', RULES.amount), 300000);
  assert.equal(parseNumber('0', RULES.amount), 0);
  assert.equal(parseNumber(' ', RULES.amount, 0), 0);
  assert.equal(parseNumber(' ', RULES.amount), null);
  assert.equal(parseNumber('0.01', RULES.rate), .01);
  assert.equal(parseNumber('4.182', RULES.rate), null);
  assert.equal(parseNumber('120.25', RULES.amount), null);
  assert.equal(formatRate(4.185), '4.19');
  assert.equal(formatRate(24), '24.00');
  for (const value of ['-1', '300,00', '3e6', '5.10abc', '1.123', '10000000000000000000000000000', 'Infinity', Infinity, NaN, {}]) {
    assert.equal(parseNumber(value, RULES.amount), null, String(value));
  }
});

test('monthly and yearly base input agree for the same annual salary and pay count', () => {
  const monthly = salary({ monthlyAmount: 320000, payMonths: 13.5 });
  const annual = salary({ annualAmount: 4320000, unit: 'year', payMonths: 13.5 });
  assert.deepEqual(monthly.gross, annual.gross);
  assert.deepEqual(monthly.net, annual.net);
});

test('pay months, fixed overtime and other income are itemized on separate schedules', () => {
  const inputs = { payMonths: 13.5, other: 70000, overtimePay: 25000, overtimeHours: 15 };
  const result = salary(inputs);
  assert.equal(result.gross.fixedMonth, 325000);
  assert.equal(result.gross.annual, 4420000);
  assert.equal(result.breakdown.monthsExtra, 450000);
  assert.equal(result.gross.annualExtras, 520000);
  close(result.net.hourly, 4420000 * .8 / (1880 + 15 * 12));
  const annual = salary({ ...inputs, unit: 'year', annualAmount: 4050000 });
  assert.deepEqual(annual.gross, result.gross);
});

test('net input can reverse a custom deduction and 100 percent cannot be reversed', () => {
  const gross = salary({ monthlyAmount: 400000, deductionMode: 'custom', deduction: 25, other: 200000 });
  const net = salary({ monthlyAmount: 300000, basis: 'net', deductionMode: 'custom', deduction: 25, other: 150000 });
  close(net.gross.annual, gross.gross.annual);
  close(net.gross.fixedMonth, gross.gross.fixedMonth);
  assert.deepEqual(net.net, gross.net);
  const full = { deductionMode: 'custom', deduction: 100 };
  assert.equal(salary(full).net.annual, 0);
  assert.equal(salary({ ...full, basis: 'net' }).gross, null);
  assert.deepEqual(salary({ deductionMode: 'custom', deduction: 0 }).net, salary().gross);
});

test('effective hourly pay excludes holidays and used leave from hours and adds overtime', () => {
  const standard = salary();
  close(standard.regularHours, 1880 / 12);
  close(standard.net.hourly, 2880000 / 1880);
  const custom = salary({ annualHolidays: 125, annualLeave: 15, overtimeHours: 10 });
  assert.equal(custom.regularHours, 150);
  assert.equal(custom.workedHours, 160);
  assert.equal(custom.net.hourly, 1500);
  assert.equal(salary({ annualHolidays: 350, annualLeave: 15 }), null);
  assert.equal(salary({ annualHolidays: 350, annualLeave: 16 }), null);
});

test('work schedules reject excessive combined hours', () => {
  assert.equal(salary({ overtimeHours: 744 }), null);
});

test('both budget income sources use fixed pay and reserve annual extras for the second result', () => {
  const result = salary({ payMonths: 14, other: 120000, overtimePay: 25000 });
  const options = { expenses: { rent: 80000 } };
  const fixed = calculateBudget(result, { ...options, incomeMode: 'fixed' });
  assert.equal(fixed.monthlySavings, 180000);
  assert.equal(fixed.annualSavings, 2160000);
  assert.equal(fixed.annualSavingsWithBonus, 2736000);
  const manual = calculateBudget(result, { ...options, incomeMode: 'manual', income: 300000 });
  assert.equal(manual.monthlySavings, 220000);
  assert.equal(manual.annualSavings, 2640000);
  assert.equal(manual.annualSavingsWithBonus, 3216000);
  const shortSalary = salary({ payMonths: 11 });
  const shortYear = calculateBudget(shortSalary, { ...options, incomeMode: 'fixed' });
  assert.equal(shortYear.monthlySavings, 160000);
  assert.equal(shortYear.annualSavings, 1680000);
  assert.equal(shortYear.annualSavingsWithBonus, shortYear.annualSavings);
  assert.equal(calculateBudget(shortSalary, { ...options, incomeMode: 'manual', income: 250000 }).annualSavings, 2040000);
});

test('budget handles deficits, zero income and unavailable salary estimates', () => {
  const manual = { incomeMode: 'manual', income: 0, expenses: { rent: 80000 } };
  assert.deepEqual(calculateBudget(null, manual), {
    income: 0, expense: 80000, monthlySavings: -80000, annualSavings: -960000,
    annualSavingsWithBonus: null, savingsRate: null,
  });
  assert.equal(calculateBudget(null, { ...manual, incomeMode: 'fixed' }), null);
});

test('each quote direction adds the exact current scenario and uses the same unrounded CNY amount', () => {
  const rate = 4.182735;
  close(inverseRate(inverseRate(rate)), rate);
  close(toCny(300000, rate), 12548.205);
  const net = salary().net;
  const direct = simulateRates(net, rate, 'direct');
  const inverse = simulateRates(net, rate, 'inverse');
  for (const result of [direct, inverse]) {
    const current = result.filter(row => row.current);
    assert.equal(current.length, 1);
    assert.equal(current[0].month, toCny(net.averageMonth, rate));
    assert.equal(new Set(result.map(row => row.quote.toFixed(2))).size, result.length);
  }
  assert.equal(direct.find(row => row.current).quote, rate);
  assert.equal(inverse.find(row => row.current).quote, inverseRate(rate));
  assert.deepEqual(inverse.map(row => formatRate(row.quote)), ['22.00', '23.00', '23.91', '24.00', '25.00']);
  assert.deepEqual(direct.map(row => row.month), inverse.map(row => row.month).reverse());
  assert.deepEqual(scenarioRates(inverseRate(23.95), 'inverse').map(formatRate), ['22.00', '23.00', '23.95', '24.00', '25.00']);
  assert.deepEqual(scenarioRates(inverseRate(24), 'inverse').map(formatRate), ['22.00', '23.00', '24.00', '25.00', '26.00']);
  assert.ok(inverse[0].month > inverse.at(-1).month);
  assert.ok(direct[0].month < direct.at(-1).month);
  assert.equal(scenarioRates(RULES.rate.min, 'direct')[0], RULES.rate.min);
  assert.equal(scenarioRates(RULES.rate.max, 'direct').at(-1), RULES.rate.max);
});

test('provider parsers validate currency, value, timestamp and date semantics', () => {
  assert.deepEqual(parseQuote('exchange', primary, fetchedAt), { provider: 'exchange', rate: 4.2567891, asOf, fetchedAt });
  assert.equal(parseQuote('frankfurter', fallback, fetchedAt).asOf, Date.UTC(2026, 0, 2));
  assert.equal(parseQuote('exchange', { ...primary, base_code: 'USD' }, fetchedAt), null);
  assert.equal(parseQuote('exchange', { ...primary, rates: { CNY: '0.03' } }, fetchedAt), null);
  assert.equal(parseQuote('exchange', { ...primary, time_last_update_unix: (fetchedAt + 2 * 86400000) / 1000 }, fetchedAt), null);
  assert.equal(parseQuote('frankfurter', { ...fallback, date: '2026-02-30' }, fetchedAt), null);
});

test('rate request falls back on timeout, malformed JSON or HTTP failure', async () => {
  let timedOutSignal;
  const timeoutResult = await fetchLatestRate({
    now: () => fetchedAt, timeout: 5, fetchImpl: async (url, options) => {
      if (url === PROVIDERS.exchange.url) {
        timedOutSignal = options.signal;
        return { ok: true, json: () => new Promise(() => {}) };
      }
      return response(fallback);
    },
  });
  assert.equal(timeoutResult.provider, 'frankfurter');
  assert.equal(timedOutSignal.aborted, true);
  for (const bad of [response({ rates: {} }), { ok: false }, { ok: true, json: async () => { throw new SyntaxError(); } }]) {
    const result = await fetchLatestRate({
      now: () => fetchedAt, fetchImpl: async url => url === PROVIDERS.exchange.url ? bad : response(fallback),
    });
    assert.equal(result.provider, 'frankfurter');
  }
  await assert.rejects(fetchLatestRate({ fetchImpl: async () => { throw new TypeError(); } }), AggregateError);
});

test('manual, default, latest and stored offline rates have separate statuses', () => {
  const quote = parseQuote('exchange', primary, fetchedAt);
  assert.deepEqual(effectiveRate(null, null, false), { rate: DEFAULT_RATE, kind: 'default' });
  assert.deepEqual(effectiveRate(7, quote, true), { rate: 7, kind: 'manual' });
  assert.equal(effectiveRate(null, quote, true).kind, 'latest');
  assert.equal(effectiveRate(null, quote, false).kind, 'cached');
  assert.equal(effectiveRate(null, quote, true, false).kind, 'cached');
});

function memory(entries = []) {
  const map = new Map(entries);
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  };
}

test('legacy setting migration preserves the 0 amount, tax mode and pay months and clears app data only', () => {
  const mock = memory([[LEGACY_KEY, JSON.stringify({ jpy: '0', months: '17.5', taxMode: false })], ['other-app', 'keep']]);
  const storage = createStorage(() => mock);
  const data = storage.loadSettings();
  assert.equal(data.salary.monthlyAmount, 0);
  assert.equal(data.salary.payMonths, 17.5);
  assert.equal(data.salary.basis, 'net');
  assert.equal(mock.getItem(LEGACY_KEY), null);
  assert.ok(mock.getItem(SETTINGS_KEY));
  const latest = parseQuote('exchange', primary, fetchedAt);
  storage.saveQuote(latest);
  assert.deepEqual(storage.loadQuote(), latest);
  storage.clear();
  assert.equal(mock.getItem('other-app'), 'keep');
  assert.equal(mock.getItem(QUOTE_KEY), null);
  assert.deepEqual(storage.loadSettings(), defaultSettings());
});

test('damaged settings and unavailable storage never stop computing', () => {
  const broken = memory([[SETTINGS_KEY, '{'], [QUOTE_KEY, '{"rate":0}']]);
  const recovered = createStorage(() => broken);
  assert.deepEqual(recovered.loadSettings(), defaultSettings());
  assert.equal(recovered.loadQuote(), null);
  assert.equal(recovered.recovered, true);
  const unavailable = createStorage(() => { throw new Error('denied'); });
  assert.deepEqual(unavailable.loadSettings(), defaultSettings());
  assert.equal(unavailable.saveSettings(defaultSettings()), null);
  assert.equal(unavailable.available, false);
  assert.doesNotThrow(() => unavailable.clear());
});

test('legacy settings preserve the saved amount in its own period and drop the hours override', () => {
  const mock = memory([[SETTINGS_KEY, JSON.stringify({
    salary: { unit: 'year', amount: 4900000, payMode: 'months', payMonths: 14, monthlyHours: 151, annualLeave: 5 },
    budget: { incomeMode: 'salary' },
  })]]);
  const storage = createStorage(() => mock);
  const { salary: previous, budget } = storage.loadSettings();
  assert.equal(previous.monthlyAmount, 300000);
  assert.equal(previous.annualAmount, 4900000);
  assert.equal(previous.payMonths, 14);
  assert.equal(previous.monthlyHours, undefined);
  assert.equal(previous.annualHolidays, 120);
  assert.equal(previous.annualLeave, 5);
  assert.equal(budget.incomeMode, 'fixed');
  storage.saveSettings({ ...defaultSettings(), salary: { unit: 'hour', amount: 2000, monthlyHours: 151 } });
  assert.equal(storage.loadSettings().salary.monthlyAmount, 302000);
});

test('removed offers are ignored while the saved budget source and quote direction survive reload', () => {
  const mock = memory();
  const storage = createStorage(() => mock);
  const settings = { ...defaultSettings(), scenarioDirection: 'direct', comparisons: { count: 3 } };
  settings.budget.incomeMode = 'fixed';
  storage.saveSettings(settings);
  const reloaded = storage.loadSettings();
  assert.equal(reloaded.budget.incomeMode, 'fixed');
  assert.equal(reloaded.scenarioDirection, 'direct');
  assert.equal(reloaded.comparisons, undefined);
});
