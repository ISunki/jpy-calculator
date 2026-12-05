export const DAYS_PER_YEAR = 365;

export const RULES = {
  amount: { min: 0, max: 1_000_000_000, decimals: 0 },
  payMonths: { min: 1, max: 24, decimals: 2 },
  hours: { min: 0.01, max: 24, decimals: 2 },
  leaveDays: { min: 0, max: DAYS_PER_YEAR, decimals: 1 },
  monthlyHours: { min: 0.01, max: 744, decimals: 2 },
  overtimeHours: { min: 0, max: 744, decimals: 2 },
  deduction: { min: 0, max: 100, decimals: 2 },
  rate: { min: 0.01, max: 10_000, decimals: 2 },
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
  deductionMode: 'simple', deduction: 20, hoursPerDay: 8, annualHolidays: 120, annualLeave: 10, monthlyHours: null,
};
export const DEFAULT_SALARY = {
  unit: 'month', basis: 'gross', amount: 300_000, payMode: 'itemized', payMonths: 12,
  yearEnd: 0, performance: 0, other: 0, overtimePay: 0, overtimeHours: 0,
  ...DEFAULT_ASSUMPTIONS,
};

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
  deductionMode, deduction, hoursPerDay, annualHolidays, annualLeave, monthlyHours,
}) {
  const scheduledDays = DAYS_PER_YEAR - annualHolidays;
  const workingDays = DAYS_PER_YEAR - (annualHolidays + annualLeave);
  const regularYearHours = monthlyHours == null ? workingDays * hoursPerDay : monthlyHours * 12;
  const workedYearHours = regularYearHours + overtimeHours * 12;
  if (!Number.isFinite(workedYearHours) || regularYearHours <= 0 || workedYearHours > 744 * 12) return null;
  const months = payMode === 'months' ? payMonths : 12;
  // Paid leave counts toward hourly-based income, even though it reduces actual hours worked.
  const paidMonthHours = monthlyHours ?? (scheduledDays * hoursPerDay / 12);
  const baseMonthly = { month: amount, year: amount / months, hour: amount * paidMonthHours }[unit];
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
      hourly: annualTotal / workedYearHours,
    };
  };

  return {
    regularHours: regularYearHours / 12, workedHours: workedYearHours / 12, percent, basis, payMode,
    gross: totals(basis === 'gross' ? 1 : fraction === 0 ? null : 1 / fraction),
    net: totals(basis === 'net' ? 1 : fraction),
    breakdown: { baseMonthly, overtimePay, monthsExtra, yearEnd: explicitYearEnd, performance: explicitPerformance, other },
  };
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

export function budgetIncome(salary, budget) {
  if (budget.incomeMode === 'manual') return budget.income;
  return budget.incomeMode === 'fixed' ? salary?.net.fixedMonth : salary?.net.averageMonth;
}

export function quotedRate(rate, direction) {
  return direction === 'inverse' ? inverseRate(rate) : rate;
}

const rateFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false,
});
export const formatRate = value => rateFormatter.format(value);

export function scenarioRates(rate, direction) {
  const current = quotedRate(rate, direction);
  // Compare the same whole-yen scenarios in either quote direction.
  const center = Number(inverseRate(rate).toFixed(10));
  const first = Math.max(Math.ceil(RULES.rate.min), Math.ceil(center - 2));
  const last = Math.min(Math.floor(RULES.rate.max), Math.floor(center + 2));
  const quotes = new Map();
  for (let yen = first; yen <= last; yen += 1) {
    const quote = direction === 'inverse' ? yen : inverseRate(yen);
    quotes.set(formatRate(quote), quote);
  }
  // Keep the exact active rate behind its two-decimal label.
  quotes.set(formatRate(current), current);
  return [...quotes.values()].sort((a, b) => a - b);
}

export function simulateRates(net, rate, direction) {
  const current = quotedRate(rate, direction);
  return scenarioRates(rate, direction).map(quote => {
    const active = quote === current;
    const direct = active ? rate : quotedRate(quote, direction);
    return {
      quote, current: active,
      month: toCny(net.averageMonth, direct),
      annual: toCny(net.annual, direct),
    };
  });
}
