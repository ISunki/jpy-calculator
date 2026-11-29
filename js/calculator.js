export const RULES = {
  amount: { min: 0, max: 1_000_000_000, decimals: 2 },
  payMonths: { min: 1, max: 24, decimals: 2 },
  hours: { min: 0.01, max: 24, decimals: 2 },
  days: { min: 0.01, max: 7, decimals: 2 },
  monthlyHours: { min: 0.01, max: 744, decimals: 2 },
  overtimeHours: { min: 0, max: 744, decimals: 2 },
  deduction: { min: 0, max: 100, decimals: 2 },
  rate: { min: 0.000001, max: 10_000, decimals: 12 },
  inverseRate: { min: 0.01, max: 100_000_000, decimals: 12 },
};

export const EXPENSES = {
  rent: '房租',
  utilities: '水电煤气',
  food: '食费',
  telecom: '通信费',
  transport: '交通费',
  other: '娱乐及其他',
};
export const DEFAULT_ASSUMPTIONS = {
  deductionMode: 'simple', deduction: 20, hoursPerDay: 8, daysPerWeek: 5, monthlyHours: null,
};
export const DEFAULT_SALARY = {
  unit: 'month', basis: 'gross', amount: 300_000, payMode: 'itemized', payMonths: 12,
  yearEnd: 0, performance: 0, other: 0, overtimePay: 0, overtimeHours: 0,
  ...DEFAULT_ASSUMPTIONS,
};
export const DEFAULT_OFFER = { amount: 0, yearEnd: 0, overtimePay: 0, overtimeHours: 0 };

export function parseNumber(input, rule, blank = null) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < rule.min || input > rule.max) return null;
    const rounded = Number(input.toFixed(rule.decimals));
    return rounded >= rule.min && rounded <= rule.max ? rounded : null;
  }
  if (typeof input !== 'string') return null;
  const value = input.normalize('NFKC').trim();
  if (!value) return blank;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$|^\.\d+$/.test(value)) return null;
  if ((value.split('.')[1]?.length ?? 0) > rule.decimals) return null;
  const number = Number(value.replaceAll(',', ''));
  return Number.isFinite(number) && number >= rule.min && number <= rule.max ? number : null;
}

export function calculateSalary({
  unit, basis, amount, payMode, payMonths, yearEnd, performance, other, overtimePay, overtimeHours,
  deductionMode, deduction, hoursPerDay, daysPerWeek, monthlyHours,
}) {
  const regularHours = monthlyHours ?? (hoursPerDay * daysPerWeek * 52 / 12);
  const workedHours = regularHours + overtimeHours;
  if (!Number.isFinite(workedHours) || regularHours <= 0 || workedHours > 744) return null;
  const months = payMode === 'months' ? payMonths : 12;
  const baseMonthly = { month: amount, year: amount / months, hour: amount * regularHours }[unit];
  const baseAnnual = unit === 'year' ? amount : baseMonthly * months;
  const monthsExtra = baseAnnual - baseMonthly * 12;
  const explicitYearEnd = payMode === 'itemized' ? yearEnd : 0;
  const explicitPerformance = payMode === 'itemized' ? performance : 0;
  const annual = baseAnnual + overtimePay * 12 + explicitYearEnd + explicitPerformance + other;
  const fixedMonth = baseMonthly + overtimePay;
  const percent = deductionMode === 'custom' ? deduction : 20;
  const fraction = (100 - percent) / 100;

  const totals = factor => {
    if (factor === null || annual * factor > Number.MAX_SAFE_INTEGER) return null;
    const annualTotal = annual * factor;
    return {
      fixedMonth: fixedMonth * factor,
      averageMonth: annualTotal / 12,
      annual: annualTotal,
      hourly: annualTotal / (workedHours * 12),
    };
  };

  return {
    regularHours, workedHours, percent, basis, payMode,
    gross: totals(basis === 'gross' ? 1 : fraction === 0 ? null : 1 / fraction),
    net: totals(basis === 'net' ? 1 : fraction),
    breakdown: { baseMonthly, overtimePay, monthsExtra, yearEnd: explicitYearEnd, performance: explicitPerformance, other },
  };
}

export function calculateOffer(offer, assumptions) {
  return calculateSalary({ ...DEFAULT_SALARY, ...offer, ...assumptions });
}

export function difference(value, reference) {
  return { amount: value - reference, percent: reference === 0 ? null : (value - reference) / reference * 100 };
}

export function calculateBudget(income, expenses) {
  const expense = Object.values(expenses).reduce((sum, amount) => sum + amount, 0);
  const monthlySavings = income - expense;
  return {
    income, expense, monthlySavings, annualSavings: monthlySavings * 12,
    savingsRate: income === 0 ? null : monthlySavings / income * 100,
  };
}

export function inverseRate(rate) {
  return 100 / rate;
}

export function toCny(jpy, rate) {
  return jpy * (rate / 100);
}

export function scenarioRates(rate) {
  const min = Math.max(RULES.rate.min, Number((rate * 0.85).toPrecision(14)));
  const max = Math.min(RULES.rate.max, Number((rate * 1.15).toPrecision(14)));
  const stops = [min, (2 * min + rate) / 3, (min + 2 * rate) / 3, rate,
    (2 * rate + max) / 3, (rate + 2 * max) / 3, max];
  return [...new Set(stops.map(stop => stop === rate ? rate : Number(stop.toFixed(12))))];
}

export function simulateRates(net, rate) {
  return scenarioRates(rate).map(value => ({
    rate: value,
    current: value === rate,
    month: toCny(net.averageMonth, value),
    annual: toCny(net.annual, value),
    delta: toCny(net.averageMonth, value - rate),
  }));
}
