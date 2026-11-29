import { DEFAULT_ASSUMPTIONS, DEFAULT_OFFER, DEFAULT_SALARY, EXPENSES, parseNumber, RULES } from './calculator.js';
import { validateQuote, validRate } from './exchange.js';

export const SETTINGS_KEY = 'jpy-calculator:settings:v3';
export const QUOTE_KEY = 'jpy-calculator:quote:v1';
export const LEGACY_KEY = 'jpy_cfg_v2';

export function defaultSettings() {
  return {
    salary: { ...DEFAULT_SALARY },
    comparisons: {
      count: 2, ...DEFAULT_ASSUMPTIONS,
      offers: Array.from({ length: 3 }, () => ({ ...DEFAULT_OFFER })),
    },
    budget: { incomeMode: 'salary', income: 0, expenses: Object.fromEntries(Object.keys(EXPENSES).map(key => [key, 0])) },
    theme: 'system', manualRate: null,
  };
}

function choice(value, options, fallback) {
  return options.includes(value) ? value : fallback;
}

function assumptionSettings(raw) {
  return {
    deductionMode: choice(raw?.deductionMode, ['simple', 'custom'], DEFAULT_ASSUMPTIONS.deductionMode),
    deduction: parseNumber(raw?.deduction, RULES.deduction) ?? DEFAULT_ASSUMPTIONS.deduction,
    hoursPerDay: parseNumber(raw?.hoursPerDay, RULES.hours) ?? DEFAULT_ASSUMPTIONS.hoursPerDay,
    daysPerWeek: parseNumber(raw?.daysPerWeek, RULES.days) ?? DEFAULT_ASSUMPTIONS.daysPerWeek,
    monthlyHours: parseNumber(raw?.monthlyHours, RULES.monthlyHours),
  };
}

export function normalizeSettings(raw, legacy) {
  const next = defaultSettings();
  const salary = raw?.salary;
  const comparisons = raw?.comparisons;
  if (!salary && legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    next.salary.payMode = 'months';
    next.salary.payMonths = parseNumber(legacy.months, RULES.payMonths) ?? 18;
    next.salary.amount = parseNumber(legacy.jpy, RULES.amount) ?? next.salary.amount;
    next.salary.basis = legacy.taxMode === false ? 'net' : 'gross';
  } else {
    Object.assign(next.salary, assumptionSettings(salary), {
      unit: choice(salary?.unit, ['month', 'year', 'hour'], 'month'),
      basis: choice(salary?.basis, ['gross', 'net'], 'gross'),
      payMode: choice(salary?.payMode, ['itemized', 'months'], 'itemized'),
      payMonths: parseNumber(salary?.payMonths, RULES.payMonths) ?? next.salary.payMonths,
      overtimeHours: parseNumber(salary?.overtimeHours, RULES.overtimeHours) ?? 0,
    });
    for (const key of ['amount', 'yearEnd', 'performance', 'other', 'overtimePay']) {
      next.salary[key] = parseNumber(salary?.[key], RULES.amount) ?? next.salary[key];
    }
  }
  Object.assign(next.comparisons, assumptionSettings(comparisons), { count: comparisons?.count === 3 ? 3 : 2 });
  if (Array.isArray(comparisons?.offers)) {
    for (const [index, offer] of next.comparisons.offers.entries()) {
      for (const key of Object.keys(offer)) {
        const rule = key === 'overtimeHours' ? RULES.overtimeHours : RULES.amount;
        offer[key] = parseNumber(comparisons.offers[index]?.[key], rule) ?? offer[key];
      }
    }
  }
  const budget = raw?.budget;
  next.budget.incomeMode = choice(budget?.incomeMode, ['salary', 'manual'], 'salary');
  next.budget.income = parseNumber(budget?.income, RULES.amount) ?? 0;
  for (const key of Object.keys(EXPENSES)) {
    next.budget.expenses[key] = parseNumber(budget?.expenses?.[key], RULES.amount) ?? 0;
  }
  next.theme = choice(raw?.theme, ['system', 'light', 'dark'], 'system');
  next.manualRate = validRate(raw?.manualRate) ? raw.manualRate : null;
  return next;
}

export function createStorage(getStorage = () => globalThis.localStorage) {
  let available = true;
  let recovered = false;
  function access(callback) {
    try {
      return callback(getStorage());
    } catch {
      available = false;
      return null;
    }
  }
  function read(key) {
    const value = access(storage => storage.getItem(key));
    if (value === null) return null;
    try {
      const item = JSON.parse(value);
      if (item && typeof item === 'object' && !Array.isArray(item)) return item;
    } catch {
      // A damaged value is replaceable with validated defaults.
    }
    recovered = true;
    return null;
  }
  function write(key, value) {
    return access(storage => {
      storage.setItem(key, JSON.stringify(value));
      return true;
    });
  }
  return {
    get available() { return available; },
    get recovered() { return recovered; },
    loadSettings() {
      const current = read(SETTINGS_KEY);
      const legacy = current?.salary ? null : read(LEGACY_KEY);
      const settings = normalizeSettings(current, legacy);
      if (legacy && write(SETTINGS_KEY, settings)) access(storage => storage.removeItem(LEGACY_KEY));
      return settings;
    },
    loadQuote() { return validateQuote(read(QUOTE_KEY)); },
    saveSettings(settings) { return write(SETTINGS_KEY, settings); },
    saveQuote(quote) { return write(QUOTE_KEY, quote); },
    clear() {
      for (const key of [SETTINGS_KEY, LEGACY_KEY, QUOTE_KEY]) access(storage => storage.removeItem(key));
      recovered = false;
    },
  };
}
