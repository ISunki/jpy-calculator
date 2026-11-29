import { difference, toCny } from './calculator.js';
import { byId, element } from './forms.js';

const yen = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const yuan = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const exactRate = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 12, useGrouping: false });
const percentage = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
export const RATE_LABELS = { latest: '最新参考汇率', manual: '手动模拟汇率', cached: '历史缓存汇率', default: '默认参考汇率' };
export const formatRate = value => exactRate.format(value);
const cleanZero = (value, threshold = .005) => Math.abs(value) < threshold ? 0 : value;
const jpy = value => `${yen.format(cleanZero(value))} 円`;
const cny = value => `${yuan.format(cleanZero(value))} 元`;
const pct = value => value === null ? '—' : `${percentage.format(cleanZero(value))}%`;
const signed = (value, formatter) => cleanZero(value) > 0 ? `+${formatter(value)}` : formatter(value);
const offers = ['方案 A', '方案 B', '方案 C'];

const SALARY_METRICS = [
  ['fixedMonth', '固定月薪', '基本薪资与固定残业代'],
  ['averageMonth', '平均月收入', '年收入 ÷ 12'],
  ['annual', '年收入', '含奖金及其他年度收入'],
  ['hourly', '实际折算时薪', '年收入 ÷ 全年工时'],
];
const BUDGET_METRICS = [
  ['income', '月到手收入'], ['expense', '每月支出'], ['monthlySavings', '每月剩余'],
  ['annualSavings', '年度预计储蓄'], ['savingsRate', '储蓄率'],
];

function note(label, detail) {
  const group = element('span', '', label);
  if (detail) group.append(element('span', 'table-note', detail));
  return group;
}

function money(value, rate) {
  if (value === null || value === undefined) return '—';
  const group = element('span', 'amount-lines', jpy(value));
  group.append(element('span', 'table-note', cny(toCny(value, rate))));
  return group;
}

function table(title, headers, rows, highlighted = -1) {
  const scroll = element('div', 'table-wrap');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', title);
  const tab = element('table');
  const caption = element('caption', 'sr-only', title);
  const header = tab.createTHead().insertRow();
  for (const label of headers) {
    const th = element('th', '', label);
    th.scope = 'col';
    header.append(th);
  }
  tab.insertBefore(caption, tab.firstChild);
  const body = tab.createTBody();
  rows.forEach(([label, ...cells], index) => {
    const row = body.insertRow();
    if (index === highlighted) row.className = 'current';
    const th = element('th');
    th.scope = 'row';
    th.append(label);
    row.append(th);
    cells.forEach(value => row.insertCell().append(value));
  });
  scroll.append(tab);
  return scroll;
}

function breakdownRows(salary) {
  const { baseMonthly, overtimePay, monthsExtra, yearEnd, performance, other } = salary.breakdown;
  const rows = [['固定基本月薪', baseMonthly], ['固定残业代／月', overtimePay]];
  if (salary.payMode === 'months') rows.push(['发薪月数带来的年度差额', monthsExtra]);
  else rows.push(['年终奖金', yearEnd], ['绩效奖金', performance]);
  rows.push(['其他年度收入', other]);
  return rows;
}

export function renderSalary(salary, rate) {
  const net = salary?.net;
  byId('hero-basis').textContent = salary ? salary.basis === 'gross' ? '税后估算' : '税后输入口径' : '待计算';
  byId('hero-jpy').textContent = net ? jpy(net.averageMonth) : '—';
  byId('hero-cny').textContent = net ? `约 ${cny(toCny(net.averageMonth, rate))} CNY` : '—';
  byId('annual-net').textContent = net ? jpy(net.annual) : '—';
  byId('annual-net-cny').textContent = net ? cny(toCny(net.annual, rate)) : '';
  byId('hourly-net').textContent = net ? jpy(net.hourly) : '—';
  byId('hourly-net-cny').textContent = net ? cny(toCny(net.hourly, rate)) : '';
  byId('hours-summary').textContent = salary ? `工时 ${yen.format(salary.workedHours)} 小时／月` : '';
  const result = byId('salary-results');
  if (!salary) {
    result.replaceChildren(element('p', 'hint', '填写有效的薪资和工时后显示收入明细。'));
    return;
  }
  const columns = salary.basis === 'gross' ? ['税前', '税后（估算）'] : ['税前（反推估算）', '税后'];
  const rows = SALARY_METRICS.map(([key, label, detail]) => (
    [note(label, detail), money(salary.gross?.[key], rate), money(salary.net[key], rate)]
  ));
  const details = element('details');
  const summary = element('summary', '', `${salary.basis === 'gross' ? '税前' : '税后'}收入构成`);
  details.open = result.querySelector('details')?.open ?? false;
  details.append(summary, table('收入构成', ['项目', '金额'], breakdownRows(salary).map(([label, amount]) => [label, money(amount, rate)])));
  const tax = salary.gross ? `统一扣除比例 ${pct(salary.percent)}，仅用于估算工资、奖金和其他收入。`
    : salary.percent === 100 ? '扣除比例为 100%，无法反推税前收入。' : '反推金额超过安全计算范围。';
  result.replaceChildren(table('收入明细', ['收入', ...columns], rows), details, element('p', 'hint', tax));
}

export function renderScenario(rows, rate) {
  const chart = byId('rate-chart');
  byId('chart-current').textContent = `100 円 ≈ ${formatRate(rate)} 元`;
  if (!rows.length) {
    chart.hidden = true;
    byId('scenario-results').replaceChildren(element('p', 'hint', '填写有效薪资后显示汇率模拟。'));
    return;
  }
  chart.hidden = false;
  const current = rows.find(row => row.current);
  chart.setAttribute('aria-label', `平均每月到手人民币金额，当前汇率 ${formatRate(rate)} 下为 ${cny(current.month)}。明细见下表。`);
  const container = element('div', 'chart');
  const plot = element('div', 'plot');
  const labels = element('div', 'plot-labels');
  const peak = Math.max(...rows.map(row => row.month));
  const shortRate = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 5, useGrouping: false });
  for (const row of rows) {
    const cell = element('div', 'plot-cell');
    const bar = element('div', row.current ? 'bar current' : 'bar');
    bar.style.setProperty('--height', `${peak === 0 ? 0 : row.month / peak * 100}%`);
    cell.title = `${formatRate(row.rate)} · ${cny(row.month)}`;
    cell.append(bar);
    plot.append(cell);
    labels.append(element('span', row.current ? 'current' : '', row.current ? formatRate(row.rate) : shortRate.format(row.rate)));
  }
  container.append(element('p', 'chart-title', '月均到手 · 人民币'), plot, labels);
  chart.replaceChildren(container);
  const cells = rows.map(row => [
    note(formatRate(row.rate), row.current ? '当前汇率' : ''),
    cny(row.month), element('span', row.delta < 0 ? 'negative' : row.delta > 0 ? 'positive' : '', signed(row.delta, cny)),
    cny(row.annual),
  ]);
  byId('scenario-results').replaceChildren(table('汇率模拟明细', ['每 100 円', '月均到手', '月均差额', '全年到手'], cells, rows.indexOf(current)));
}

const COMPARISON_METRICS = [
  ['税前固定月薪', 'gross', 'fixedMonth'], ['税前年收入', 'gross', 'annual'], ['税前年终奖金', 'breakdown', 'yearEnd'],
  ['税前固定残业代／月', 'breakdown', 'overtimePay'], ['月均到手估算', 'net', 'averageMonth'],
  ['全年到手估算', 'net', 'annual'], ['折算到手时薪', 'net', 'hourly'],
];

export function comparisonPairs(results) {
  const pairs = [];
  for (let reference = 0; reference < results.length - 1; reference += 1) {
    for (let index = reference + 1; index < results.length; index += 1) {
      const first = results[reference];
      const second = results[index];
      pairs.push({
        label: `${offers[index]} − ${offers[reference]}`,
        grossAnnual: difference(second.gross.annual, first.gross.annual),
        month: difference(second.net.averageMonth, first.net.averageMonth),
        annual: difference(second.net.annual, first.net.annual),
        hourly: difference(second.net.hourly, first.net.hourly),
      });
    }
  }
  return pairs;
}

const PAIR_METRICS = [['grossAnnual', '税前年收入'], ['month', '月均到手'], ['annual', '全年到手'], ['hourly', '折算到手时薪']];
function gap(result, rate) {
  return note(signed(result.amount, jpy), `${signed(toCny(result.amount, rate), cny)} · ${result.percent === null ? '基准为 0' : signed(result.percent, pct)}`);
}

export function renderComparison(results, rate) {
  const node = byId('comparison-results');
  if (!results.length) {
    node.replaceChildren();
    return;
  }
  const columns = offers.slice(0, results.length);
  const overtime = results.map(item => `${yen.format(item.workedHours - item.regularHours)} 小时`);
  const rows = COMPARISON_METRICS.map(([label, group, key]) => [label, ...results.map(item => money(item[group][key], rate))]);
  rows.splice(4, 0, ['额外残业／月', ...overtime]);
  const pairs = comparisonPairs(results).map(pair => [pair.label, ...PAIR_METRICS.map(([key]) => gap(pair[key], rate))]);
  node.replaceChildren(
    element('h3', '', '各方案收入'),
    table('各方案收入', ['项目', ...columns], rows),
    element('h3', '', '方案差额与变化比例'),
    table('方案差额与变化比例', ['比较', ...PAIR_METRICS.map(([, label]) => label)], pairs),
  );
}

export function renderBudget(result, rate) {
  const node = byId('budget-results');
  if (!result) {
    node.replaceChildren();
    return;
  }
  const highlight = element('div', 'budget-highlight');
  highlight.append(element('p', 'hint', '每月剩余收入'), element('strong', result.monthlySavings < 0 ? 'negative' : '', jpy(result.monthlySavings)),
    element('p', 'hint', cny(toCny(result.monthlySavings, rate))));
  node.replaceChildren(highlight, table('生活成本与储蓄结果', ['项目', '金额或占比'], BUDGET_METRICS.filter(([key]) => key !== 'monthlySavings').map(([key, label]) => [
    label, key === 'savingsRate' ? (result[key] === null ? '收入为 0' : pct(result[key])) : money(result[key], rate),
  ])));
}

function exportNumber(value) {
  return value === null || value === undefined ? '' : Number(cleanZero(value).toFixed(2));
}

export function reportRows({ salary, comparison, budget, scenario, rate, rateLabel }) {
  const rows = [['模块', '指标', '日元', '人民币', '汇率（元／100 円）', '比例（%）', '说明']];
  const metric = (module, label, value, detail = '', percent = '') => {
    rows.push([module, label, exportNumber(value), value == null ? '' : exportNumber(toCny(value, rate)), rate, percent, detail]);
  };
  rows.push(['汇率', '使用汇率', '', '', rate, '', rateLabel]);
  if (salary) {
    for (const [basis, totals] of [['gross', salary.gross], ['net', salary.net]]) {
      const title = basis === 'gross' ? '税前' : '税后';
      const detail = salary.basis === basis ? '输入口径' : totals ? '统一扣除比例估算' : '无法反推';
      SALARY_METRICS.forEach(([key, label]) => metric('薪资', title + label, totals?.[key], detail));
    }
    breakdownRows(salary).forEach(([label, amount]) => metric('收入构成', label, amount, salary.basis === 'gross' ? '税前' : '税后'));
    rows.push(['薪资', '统一扣除比例', '', '', rate, salary.percent, ''], ['薪资', '每月工作小时', '', '', rate, '', exportNumber(salary.workedHours)]);
  }
  for (const [index, result] of comparison.entries()) {
    COMPARISON_METRICS.forEach(([label, group, key]) => metric(offers[index], label, result[group][key]));
    rows.push([offers[index], '每月额外残业小时', '', '', rate, '', exportNumber(result.workedHours - result.regularHours)]);
  }
  for (const pair of comparisonPairs(comparison)) {
    PAIR_METRICS.forEach(([key, label]) => metric(pair.label, label, pair[key].amount, pair[key].percent === null ? '基准为 0' : '', exportNumber(pair[key].percent)));
  }
  if (budget) BUDGET_METRICS.forEach(([key, label]) => {
    if (key === 'savingsRate') metric('预算', label, null, budget[key] === null ? '收入为 0' : '', exportNumber(budget[key]));
    else metric('预算', label, budget[key]);
  });
  for (const row of scenario) {
    rows.push(['汇率模拟', '月均到手', '', exportNumber(row.month), row.rate, '', row.current ? '当前汇率' : '']);
    rows.push(['汇率模拟', '月均差额', '', exportNumber(row.delta), row.rate, '', row.current ? '当前汇率' : '']);
    rows.push(['汇率模拟', '全年到手', '', exportNumber(row.annual), row.rate, '', row.current ? '当前汇率' : '']);
  }
  return rows;
}
