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

const SALARY_SCALES = {
  month: { min: 200_000, max: 800_000, step: 10_000, major: 50_000, period: '月薪' },
  year: { min: 2_000_000, max: 8_000_000, step: 100_000, major: 500_000, period: '年薪' },
};

function salarySlider(amount, getSalary) {
  const wrapper = element('div', 'salary-slider');
  const heading = element('div', 'salary-slider-heading');
  const label = element('label');
  const steps = element('span', 'hint');
  steps.id = 'salary-slider-steps';
  heading.append(label, steps);

  const input = element('input');
  input.type = 'range';
  label.htmlFor = input.id = 'salary-slider';
  input.setAttribute('aria-describedby', 'salary-slider-steps salary-slider-note');
  const ticks = element('div', 'salary-ticks');
  ticks.setAttribute('aria-hidden', 'true');
  const note = element('p', 'hint');
  note.id = 'salary-slider-note';
  wrapper.append(heading, input, ticks, note);

  let scale;
  function apply() {
    amount.input.value = input.value;
    amount.input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.addEventListener('input', apply);
  input.addEventListener('click', () => {
    if (amount.invalid() || input.valueAsNumber !== getSalary().amount) apply();
  });
  input.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { min, max, major } = scale;
    switch (event.key) {
      case 'PageUp': input.value = Math.min(max, input.valueAsNumber + major); break;
      case 'PageDown': input.value = Math.max(min, input.valueAsNumber - major); break;
      case 'Home': input.value = min; break;
      case 'End': input.value = max; break;
      default: return;
    }
    event.preventDefault();
    apply();
  });

  function drawTicks({ min, max, step, major }) {
    const count = (max - min) / step;
    const interval = major / step;
    const marks = [];
    for (let index = 0; index <= count; index += 1) {
      const tick = element('span', 'salary-tick');
      if (index % interval === 0) {
        tick.classList.add('major');
        const position = index / interval;
        const value = element('span', 'salary-tick-label', `${(min + index * step) / 10_000}万`);
        value.dataset.density = position % 4 === 0 || index === count ? 'anchor' : position % 2 === 0 ? 'medium' : 'all';
        tick.append(value);
      }
      marks.push(tick);
    }
    ticks.replaceChildren(...marks);
  }

  return {
    wrapper,
    sync(salary) {
      const next = SALARY_SCALES[salary.unit];
      wrapper.hidden = !next;
      if (!next) return;
      const { min, max, step, major, period } = next;
      if (scale !== next) {
        scale = next;
        input.min = min;
        input.max = max;
        input.step = step;
        label.textContent = `滑动调整${period}`;
        steps.textContent = `小刻度 ${step / 10_000} 万 · 大刻度 ${major / 10_000} 万`;
        drawTicks(next);
      }
      const nearest = min + Math.round((salary.amount - min) / step) * step;
      const value = Math.min(max, Math.max(min, nearest));
      input.value = value;
      input.style.setProperty('--position', (value - min) / (max - min));
      input.setAttribute('aria-valuetext', `${value / 10_000} 万日元`);
      note.textContent = amount.invalid() ? '拖动可重新选择有效金额。'
        : salary.amount < min || salary.amount > max ? '超出滑杆范围，按手动金额计算。'
        : salary.amount !== value ? '滑杆定位到最近刻度，按手动金额计算。' : '';
      note.hidden = !note.textContent;
    },
  };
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
    if (!rule.decimals) entry.input.inputMode = 'numeric';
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
  const budget = () => get().budget;
  const income = (scope, target, key, title, options = {}) => number(scope, target, key, title, RULES.amount, { suffix: '円', ...options });
  const mode = select('salary', salary, 'basis', '输入口径', [['gross', '税前'], ['net', '税后']]);
  const unit = select('salary', salary, 'unit', '薪资周期', [['month', '月薪'], ['year', '年薪'], ['hour', '时薪']]);
  const amount = income('salary', salary, 'amount', '固定基本月薪');
  amount.wrapper.classList.add('salary-amount');
  const slider = salarySlider(amount, salary);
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
  byId('salary-fields').append(group(mode, unit), amount.wrapper, slider.wrapper, salaryNote, payMode.wrapper, months.wrapper, bonuses);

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

  const incomeMode = select('budget', budget, 'incomeMode', '月到手收入来源', [['salary', '使用平均每月到手（含奖金）'], ['fixed', '使用固定月薪到手（不含奖金）'], ['manual', '手动输入']]);
  const manualIncome = income('budget', budget, 'income', '每月到手收入', { hideZero: true, placeholder: '0' });
  const expenseFields = Object.entries(EXPENSES).map(([key, label]) => (
    income('expense', () => budget().expenses, key, label, { hideZero: true, placeholder: '0' })
  ));
  const budgetSourceNote = element('p', 'hint');
  byId('budget-fields').append(incomeMode.wrapper, budgetSourceNote, manualIncome.wrapper, group(...expenseFields));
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
      slider.sync(data);
      salaryNote.textContent = `基本薪资与另填收入分开计算。下方金额均按${data.basis === 'gross' ? '税前' : '税后'}填写。`;
      months.wrapper.hidden = data.payMode !== 'months';
      bonuses.hidden = data.payMode !== 'itemized';
      salaryAssumptions.visibility();
      budgetSourceNote.hidden = budget().incomeMode === 'manual';
      budgetSourceNote.textContent = budget().incomeMode === 'fixed'
        ? '使用基本月薪和每月固定残业代的到手金额。'
        : '使用全年到手收入除以 12。';
      manualIncome.wrapper.hidden = budget().incomeMode !== 'manual';
    },
  };
}
