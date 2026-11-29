import { EXPENSES, parseNumber, RULES } from './calculator.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const byId = id => document.getElementById(id);

function field(id, title, input, suffix, note) {
  const wrapper = element('div', suffix ? 'field has-suffix' : 'field');
  const label = element('label', '', title);
  label.htmlFor = input.id = id;
  const inputBox = element('div', 'input-box');
  wrapper.append(label, inputBox);
  inputBox.append(input);
  const descriptions = [];
  if (suffix) {
    const unit = element('span', 'suffix', suffix);
    unit.id = `${id}-unit`;
    descriptions.push(unit.id);
    inputBox.append(unit);
  }
  if (note) {
    const hint = element('p', 'field-note', note);
    hint.id = `${id}-note`;
    descriptions.push(hint.id);
    wrapper.append(hint);
  }
  const error = element('p', 'field-error');
  error.id = `${id}-error`;
  error.hidden = true;
  descriptions.push(error.id);
  input.setAttribute('aria-describedby', descriptions.join(' '));
  wrapper.append(error);
  return { wrapper, input, label, error };
}

export function setFieldError(field, message) {
  field.error.hidden = !message;
  field.error.textContent = message;
  if (message) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
}

export function numberField(id, title, { suffix, note, placeholder } = {}) {
  const input = element('input', 'number');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  if (placeholder) input.placeholder = placeholder;
  return field(id, title, input, suffix, note);
}

export function numberError(rule) {
  return `请输入 ${rule.min.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} 至 ${rule.max.toLocaleString('zh-CN')} 的数字，最多 ${rule.decimals} 位小数。`;
}

export function mountForms(get, onChange) {
  const bindings = new Map();
  const group = (...fields) => {
    const div = element('div', 'form-grid');
    div.append(...fields.map(field => field.wrapper));
    return div;
  };
  function select(scope, target, key, title, options) {
    const select = element('select');
    for (const [value, label] of options) {
      const option = element('option', '', label);
      option.value = value;
      select.append(option);
    }
    const entry = field(`${scope}-${key}`, title, select);
    entry.sync = () => { select.value = target()[key]; };
    select.addEventListener('change', () => {
      target()[key] = key === 'count' ? Number(select.value) : select.value;
      onChange(true);
    });
    return entry;
  }
  function number(scope, target, key, title, rule, options = {}) {
    const entry = numberField(`${scope}-${key}`, title, options);
    entry.sync = () => {
      entry.input.value = target()[key] ?? '';
      if (options.hideZero && target()[key] === 0) entry.input.value = '';
      setFieldError(entry, '');
    };
    entry.invalid = () => !entry.wrapper.closest('[hidden]') && entry.input.getAttribute('aria-invalid') === 'true';
    entry.input.addEventListener('input', () => {
      const empty = entry.input.value.trim() === '';
      const value = parseNumber(entry.input.value, rule, options.hideZero ? 0 : null);
      const valid = value !== null || (options.optional && empty);
      setFieldError(entry, valid ? '' : numberError(rule));
      if (valid) target()[key] = value;
      onChange(valid);
    });
    return entry;
  }

  const salary = () => get().salary;
  const comparison = () => get().comparisons;
  const budget = () => get().budget;
  const income = (scope, target, key, title, options = {}) => number(scope, target, key, title, RULES.amount, { suffix: '円', ...options });
  const mode = select('salary', salary, 'basis', '输入口径', [['gross', '税前'], ['net', '税后']]);
  const unit = select('salary', salary, 'unit', '薪资周期', [['month', '月薪'], ['year', '年薪'], ['hour', '时薪']]);
  const amount = income('salary', salary, 'amount', '固定基本月薪');
  amount.wrapper.classList.add('salary-amount');
  const payMode = select('salary', salary, 'payMode', '奖金计算方式', [['itemized', '单独输入奖金'], ['months', '按年发薪月数']]);
  const months = number('salary', salary, 'payMonths', '年发薪月数', RULES.payMonths, {
    suffix: '月', note: '月数只用于基本薪资。切换至此方式时停用年终和绩效奖金。',
  });
  const yearEnd = income('salary', salary, 'yearEnd', '年终奖金', { hideZero: true, placeholder: '0' });
  const performance = income('salary', salary, 'performance', '绩效奖金', { hideZero: true, placeholder: '0' });
  const bonuses = group(yearEnd, performance);
  const overtime = (scope, target) => [
    income(scope, target, 'overtimePay', '固定残业代／月', { hideZero: true, placeholder: '0' }),
    number(scope, target, 'overtimeHours', '额外残业／月', RULES.overtimeHours, { hideZero: true, placeholder: '0', suffix: '小时' }),
  ];
  const salaryOvertime = overtime('salary', salary);
  const other = income('salary', salary, 'other', '其他年度收入', { hideZero: true, placeholder: '0' });
  const salaryNote = element('p', 'hint');
  byId('salary-fields').append(group(mode, unit), amount.wrapper, salaryNote, payMode.wrapper, months.wrapper, bonuses);

  function assumptions(scope, target, mount) {
    const mode = select(scope, target, 'deductionMode', '税费估算', [['simple', '统一扣除 20%'], ['custom', '自定义扣除比例']]);
    const deduction = number(scope, target, 'deduction', '税费扣除比例', RULES.deduction, { suffix: '%' });
    const hours = number(scope, target, 'hoursPerDay', '每日工作时间', RULES.hours, { suffix: '小时' });
    const days = number(scope, target, 'daysPerWeek', '每周工作天数', RULES.days, { suffix: '天' });
    const month = number(scope, target, 'monthlyHours', '平均每月工时', RULES.monthlyHours, {
      suffix: '小时', placeholder: '自动计算', optional: true, note: '填写后优先使用，否则按每天工时 × 每周天数 × 52 ÷ 12 估算。',
    });
    const schedule = group(hours, days);
    mount.append(mode.wrapper, deduction.wrapper, month.wrapper, schedule);
    return {
      entries: [mode, deduction, hours, days, month],
      visibility() {
        deduction.wrapper.hidden = target().deductionMode !== 'custom';
        schedule.hidden = target().monthlyHours !== null;
      },
    };
  }
  const salaryAdvanced = byId('salary-advanced');
  salaryAdvanced.append(group(...salaryOvertime), element('p', 'hint', '固定残业代按 12 个月计。额外残业时间按预计每月实际加班填写。'), other.wrapper);
  const salaryAssumptions = assumptions('salary', salary, salaryAdvanced);
  bindings.set('salary', [mode, unit, amount, payMode, months, yearEnd, performance, ...salaryOvertime, other, ...salaryAssumptions.entries]);

  const count = select('comparison', comparison, 'count', '方案数量', [[2, '2 个方案'], [3, '3 个方案']]);
  byId('offer-count').append(count.wrapper);
  const offers = ['A', 'B', 'C'].map((name, index) => {
    const target = () => comparison().offers[index];
    const scope = `offer-${name}`;
    const wrapper = element('fieldset', 'offer');
    const stack = element('div', 'form-stack');
    const base = income(scope, target, 'amount', '税前基本月薪', { hideZero: true, placeholder: '0' });
    const bonus = income(scope, target, 'yearEnd', '税前年终奖金', { hideZero: true, placeholder: '0' });
    const overtimeFields = overtime(scope, target);
    stack.append(base.wrapper, bonus.wrapper, group(...overtimeFields));
    wrapper.append(element('legend', '', `方案 ${name}`), stack);
    byId('offer-fields').append(wrapper);
    bindings.set(scope, [base, bonus, ...overtimeFields]);
    return wrapper;
  });
  const comparisonAssumptions = assumptions('comparison', comparison, byId('comparison-advanced'));
  bindings.set('comparison', [count, ...comparisonAssumptions.entries]);

  const incomeMode = select('budget', budget, 'incomeMode', '月到手收入来源', [['salary', '使用平均每月到手'], ['manual', '手动输入']]);
  const manualIncome = income('budget', budget, 'income', '每月到手收入', { hideZero: true, placeholder: '0' });
  const expenseFields = Object.entries(EXPENSES).map(([key, label]) => (
    income('expense', () => budget().expenses, key, label, { hideZero: true, placeholder: '0' })
  ));
  byId('budget-fields').append(incomeMode.wrapper, manualIncome.wrapper, group(...expenseFields));
  bindings.set('budget', [incomeMode, manualIncome, ...expenseFields]);

  return {
    sync() {
      for (const entries of bindings.values()) entries.forEach(entry => entry.sync());
    },
    invalid(scope) {
      return bindings.get(scope).some(entry => entry.invalid?.());
    },
    visibility() {
      const data = salary();
      const period = { month: '月薪', year: '年薪', hour: '时薪' }[data.unit];
      amount.label.textContent = `${data.basis === 'gross' ? '税前' : '税后'}固定基本${period}`;
      salaryNote.textContent = `基本薪资与另填收入分开计算。下方金额均按${data.basis === 'gross' ? '税前' : '税后'}填写。`;
      months.wrapper.hidden = data.payMode !== 'months';
      bonuses.hidden = data.payMode !== 'itemized';
      salaryAssumptions.visibility();
      comparisonAssumptions.visibility();
      offers[2].hidden = comparison().count !== 3;
      manualIncome.wrapper.hidden = budget().incomeMode !== 'manual';
    },
  };
}
