import { DAYS_PER_YEAR, DEFAULT_ASSUMPTIONS, DEFAULT_SALARY, EXPENSES, parseNumber, RULES } from './calculator.js';
import { validateQuote, validRate } from './exchange.js';

export const SETTINGS_KEY = 'jpy-calculator:settings:v3';
export const QUOTE_KEY = 'jpy-calculator:quote:v1';
export const LEGACY_KEY = 'jpy_cfg_v2';

export function defaultSettings() {
  return {
    salary: { ...DEFAULT_SALARY },
    budget: { incomeMode: 'fixed', income: 0, expenses: Object.fromEntries(Object.keys(EXPENSES).map(key => [key, 0])) },
    theme: 'system', manualRate: null, scenarioDirection: 'inverse',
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
    annualHolidays: parseNumber(raw?.annualHolidays, RULES.leaveDays) ?? DEFAULT_ASSUMPTIONS.annualHolidays,
    annualLeave: parseNumber(raw?.annualLeave, RULES.leaveDays) ?? DEFAULT_ASSUMPTIONS.annualLeave,
  };
}

export function normalizeSettings(raw, legacy) {
  const next = defaultSettings();
  const salary = raw?.salary;
  if (!salary && legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    next.salary.payMonths = parseNumber(legacy.months, RULES.payMonths) ?? 18;
    const formerAmount = parseNumber(legacy.jpy, { ...RULES.amount, decimals: 2 });
    if (formerAmount !== null) next.salary.monthlyAmount = Math.round(formerAmount);
    next.salary.basis = legacy.taxMode === false ? 'net' : 'gross';
  } else {
    Object.assign(next.salary, assumptionSettings(salary), {
      unit: choice(salary?.unit, ['month', 'year'], 'month'),
      basis: choice(salary?.basis, ['gross', 'net'], 'gross'),
      payMonths: salary?.payMode === 'itemized' ? 12 : parseNumber(salary?.payMonths, RULES.payMonths) ?? next.salary.payMonths,
      overtimeHours: parseNumber(salary?.overtimeHours, RULES.overtimeHours) ?? 0,
    });
    const previousAmount = parseNumber(salary?.amount, RULES.amount);
    let monthlyAmount = salary?.unit === 'year' ? null : previousAmount;
    if (salary?.unit === 'hour' && previousAmount !== null) {
      const { annualHolidays, hoursPerDay } = next.salary;
      const previousHours = parseNumber(salary.monthlyHours, { min: 0.01, max: 744, decimals: 2 });
      monthlyAmount = previousAmount * (previousHours ?? (DAYS_PER_YEAR - annualHolidays) * hoursPerDay / 12);
    }
    next.salary.monthlyAmount = parseNumber(salary?.monthlyAmount, RULES.amount)
      ?? parseNumber(monthlyAmount, RULES.amount) ?? next.salary.monthlyAmount;
    next.salary.annualAmount = parseNumber(salary?.annualAmount, RULES.amount)
      ?? (salary?.unit === 'year' ? previousAmount : null) ?? next.salary.annualAmount;
    for (const key of ['other', 'overtimePay']) {
      next.salary[key] = parseNumber(salary?.[key], RULES.amount) ?? next.salary[key];
    }
  }
  const budget = raw?.budget;
  next.budget.incomeMode = choice(budget?.incomeMode, ['fixed', 'manual'], 'fixed');
  next.budget.income = parseNumber(budget?.income, RULES.amount) ?? 0;
  for (const key of Object.keys(EXPENSES)) {
    next.budget.expenses[key] = parseNumber(budget?.expenses?.[key], RULES.amount) ?? 0;
  }
  next.theme = choice(raw?.theme, ['system', 'light', 'dark'], 'system');
  next.scenarioDirection = choice(raw?.scenarioDirection, ['direct', 'inverse'], 'inverse');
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
