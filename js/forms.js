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
  const range = `${rule.min.toLocaleString('zh-CN')} 至 ${rule.max.toLocaleString('zh-CN')}`;
  return rule.decimals ? `请输入 ${range} 的数字，最多 ${rule.decimals} 位小数。` : `请输入 ${range} 的整数。`;
}

export function mountForms(get, onChange) {
  const bindings = new Map();
  const group = (...fields) => {
    const div = element('div', 'form-grid');
    div.append(...fields.map(field => field.wrapper));
    return div;
  };
  function select(scope, target, key, title, options, afterChange) {
    const select = element('select');
    for (const [value, label] of options) {
      const option = element('option', '', label);
      option.value = value;
      select.append(option);
    }
    const entry = field(`${scope}-${key}`, title, select);
    entry.sync = () => { select.value = target()[key]; };
    select.addEventListener('change', () => {
      target()[key] = select.value;
      afterChange?.();
      onChange(true);
    });
    return entry;
  }
  function number(scope, target, key, title, rule, options = {}) {
    const entry = numberField(`${scope}-${key}`, title, options);
    const valueKey = () => options.valueKey?.() ?? key;
    if (!rule.decimals) entry.input.inputMode = 'numeric';
    entry.sync = () => {
      entry.input.value = target()[valueKey()] ?? '';
      if (options.hideZero && target()[valueKey()] === 0) entry.input.value = '';
      setFieldError(entry, '');
    };
    entry.invalid = () => !entry.wrapper.closest('[hidden]') && entry.input.getAttribute('aria-invalid') === 'true';
    entry.input.addEventListener('input', () => {
      const empty = entry.input.value.trim() === '';
      const value = parseNumber(entry.input.value, rule, options.hideZero ? 0 : null);
      const valid = value !== null || (options.optional && empty);
      setFieldError(entry, valid ? '' : numberError(rule));
      if (valid) target()[valueKey()] = value;
      onChange(valid);
    });
    return entry;
  }

  const salary = () => get().salary;
  const budget = () => get().budget;
  const income = (scope, target, key, title, options = {}) => number(scope, target, key, title, RULES.amount, { suffix: '円', ...options });
  const mode = select('salary', salary, 'basis', '输入口径', [['gross', '税前'], ['net', '税后']]);
  const unit = select('salary', salary, 'unit', '薪资周期', [['month', '月薪'], ['year', '年薪']], () => amount.sync());
  const amount = income('salary', salary, 'amount', '固定基本月薪', {
    valueKey: () => salary().unit === 'year' ? 'annualAmount' : 'monthlyAmount',
  });
  amount.wrapper.classList.add('salary-amount');
  const months = number('salary', salary, 'payMonths', '年发薪月数', RULES.payMonths, {
    suffix: '月', note: '超出 12 个月的基本薪资计为奖金。',
  });
  const overtime = (scope, target) => [
    income(scope, target, 'overtimePay', '固定残业代／月', { hideZero: true, placeholder: '0' }),
    number(scope, target, 'overtimeHours', '额外残业／月', RULES.overtimeHours, { hideZero: true, placeholder: '0', suffix: '小时' }),
  ];
  const salaryOvertime = overtime('salary', salary);
  const other = income('salary', salary, 'other', '其他年度收入', { hideZero: true, placeholder: '0' });
  const salaryNote = element('p', 'hint');
  byId('salary-fields').append(group(mode, unit), amount.wrapper, salaryNote, months.wrapper);

  function assumptions(scope, target, mount) {
    const mode = select(scope, target, 'deductionMode', '税费估算', [['simple', '统一扣除 20%'], ['custom', '自定义扣除比例']]);
    const deduction = number(scope, target, 'deduction', '税费扣除比例', RULES.deduction, { suffix: '%' });
    const hours = number(scope, target, 'hoursPerDay', '每日工作时间', RULES.hours, { suffix: '小时' });
    const holidays = number(scope, target, 'annualHolidays', '年休日', RULES.leaveDays, { suffix: '天' });
    const leave = number(scope, target, 'annualLeave', '年假', RULES.leaveDays, { suffix: '天' });
    mount.append(mode.wrapper, deduction.wrapper, hours.wrapper, group(holidays, leave),
      element('p', 'hint', '年休日包含周休。年假填预计实际休用的带薪年假。'));
    return {
      entries: [mode, deduction, hours, holidays, leave],
      visibility() {
        deduction.wrapper.hidden = target().deductionMode !== 'custom';
      },
    };
  }
  const salaryAdvanced = byId('salary-advanced');
  salaryAdvanced.append(group(...salaryOvertime), element('p', 'hint', '固定残业代按 12 个月计。额外残业时间按预计每月实际加班填写。'), other.wrapper);
  const salaryAssumptions = assumptions('salary', salary, salaryAdvanced);
  bindings.set('salary', [mode, unit, amount, months, ...salaryOvertime, other, ...salaryAssumptions.entries]);

  const incomeMode = select('budget', budget, 'incomeMode', '月到手收入来源', [['fixed', '使用固定月薪到手'], ['manual', '手动输入固定月薪']]);
  const manualIncome = income('budget', budget, 'income', '固定月到手收入', { hideZero: true, placeholder: '0' });
  const expenseFields = Object.entries(EXPENSES).map(([key, label]) => (
    income('expense', () => budget().expenses, key, label, { hideZero: true, placeholder: '0' })
  ));
  const budgetSourceNote = element('p', 'hint', '奖金和其他年度收入按薪资设置估算，计入含奖金的年度储备。');
  byId('budget-fields').append(incomeMode.wrapper, manualIncome.wrapper, budgetSourceNote, group(...expenseFields));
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
      const period = data.unit === 'year' ? '年薪' : '月薪';
      amount.label.textContent = `${data.basis === 'gross' ? '税前' : '税后'}固定基本${period}`;
      salaryNote.textContent = `基本薪资与另填收入分开计算。下方金额均按${data.basis === 'gross' ? '税前' : '税后'}填写。`;
      salaryAssumptions.visibility();
      manualIncome.wrapper.hidden = budget().incomeMode !== 'manual';
    },
  };
}
