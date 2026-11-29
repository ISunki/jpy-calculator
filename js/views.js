import { formatRate, quotedRate, toCny } from './calculator.js';
import { byId, element } from './forms.js';

const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
export const RATE_LABELS = { latest: '最新参考汇率', manual: '手动模拟汇率', cached: '历史缓存汇率', default: '默认参考汇率' };
const whole = value => Math.sign(value) * Math.round(Math.abs(value)) || 0;
const jpy = value => `${integer.format(whole(value))} 円`;
const cny = value => `${integer.format(whole(value))} 元`;
const pct = value => value === null ? '—' : `${decimal.format(value)}%`;
const signedCny = value => whole(value) > 0 ? `+${cny(value)}` : cny(value);
const quoteUnit = direction => direction === 'inverse' ? '日元／1 元' : '元／100 日元';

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
  byId('hero-cny').textContent = net ? `约 ${cny(toCny(net.averageMonth, rate))}` : '—';
  byId('fixed-net').textContent = net ? jpy(net.fixedMonth) : '—';
  byId('fixed-net-cny').textContent = net ? cny(toCny(net.fixedMonth, rate)) : '';
  byId('annual-net').textContent = net ? jpy(net.annual) : '—';
  byId('annual-net-cny').textContent = net ? cny(toCny(net.annual, rate)) : '';
  byId('hourly-net').textContent = net ? jpy(net.hourly) : '—';
  byId('hourly-net-cny').textContent = net ? cny(toCny(net.hourly, rate)) : '';
  const hours = byId('hours-summary');
  hours.hidden = !salary;
  if (salary) hours.textContent = `${decimal.format(salary.workedHours)} 小时／月`;
  const gross = salary?.gross;
  byId('salary-gross-annual').textContent = gross ? jpy(gross.annual) : '—';
  byId('salary-gross-cny').textContent = gross ? cny(toCny(gross.annual, rate)) : '';
  byId('salary-gross-note').textContent = !salary ? '填写薪资后计算' : !gross ? '无法反推' : salary.basis === 'net' ? '税后反推估算' : '含奖金和其他年度收入';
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

const chart = byId('rate-chart');
const canvas = chart.querySelector('canvas');
const chartContext = canvas.getContext('2d');
let chartRows = [];
let repaint;

function paintScenarioChart() {
  const width = Math.floor(canvas.clientWidth);
  const height = Math.floor(canvas.clientHeight);
  if (!chartContext || !width || !height || !chartRows.length) return;
  const ratio = Math.min(2, devicePixelRatio || 1);
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = chartContext;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width + 1, height + 1);
  const style = getComputedStyle(chart);
  const color = name => style.getPropertyValue(name).trim();
  const top = 12;
  const bottom = height - 29;
  const left = width < 300 ? 47 : 57;
  const right = width - 27;
  const first = chartRows[0].quote;
  const last = chartRows.at(-1).quote;
  const min = Math.floor(Math.min(...chartRows.map(row => row.month)));
  const max = Math.ceil(Math.max(...chartRows.map(row => row.month)));
  const x = quote => first === last ? (left + right) / 2 : left + (right - left) * (quote - first) / (last - first);
  const y = amount => max === min ? (top + bottom) / 2 : bottom - (bottom - top) * (amount - min) / (max - min);
  const ticks = [...new Set([min, Math.round((min + max) / 2), max])];
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 0 });
  for (const tick of ticks) {
    ctx.strokeStyle = color('--chart-line');
    ctx.beginPath();
    ctx.moveTo(left, y(tick));
    ctx.lineTo(right, y(tick));
    ctx.stroke();
    ctx.fillStyle = color('--muted');
    const label = integer.format(tick);
    ctx.fillText(ctx.measureText(label).width <= left - 10 ? label : compact.format(tick), left - 7, y(tick));
  }

  const current = chartRows.find(row => row.current);
  const path = new Path2D();
  for (const [index, row] of chartRows.entries()) {
    const next = index === 0 ? 'moveTo' : 'lineTo';
    path[next](x(row.quote), y(row.month));
  }
  const area = new Path2D(path);
  area.lineTo(x(last), bottom);
  area.lineTo(x(first), bottom);
  area.closePath();
  ctx.fillStyle = color('--chart-fill');
  ctx.fill(area);
  ctx.strokeStyle = color('--accent');
  ctx.lineWidth = 2;
  ctx.stroke(path);

  for (const row of chartRows) {
    ctx.beginPath();
    ctx.arc(x(row.quote), y(row.month), row.current ? 5 : 2.5, 0, Math.PI * 2);
    ctx.fillStyle = row.current ? color('--accent') : color('--surface');
    ctx.fill();
    ctx.strokeStyle = color('--accent');
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'center';
  ctx.fillStyle = color('--muted');
  const labelY = height - 3;
  const currentLabel = formatRate(current.quote);
  for (const quote of new Set([first, last])) {
    const label = formatRate(quote);
    if (Math.abs(x(quote) - x(current.quote)) > (ctx.measureText(label + currentLabel).width / 2 + 8)) {
      ctx.fillText(label, x(quote), labelY);
    }
  }
  ctx.fillStyle = color('--accent');
  ctx.fillText(currentLabel, x(current.quote), labelY);
}

export function repaintScenarioChart() {
  cancelAnimationFrame(repaint);
  repaint = requestAnimationFrame(paintScenarioChart);
}
if ('ResizeObserver' in window) new ResizeObserver(repaintScenarioChart).observe(chart);
else window.addEventListener('resize', repaintScenarioChart);

export function renderScenario(rows, rate, direction) {
  chartRows = rows;
  const quote = formatRate(quotedRate(rate, direction));
  byId('chart-current').textContent = direction === 'inverse' ? `1 元 ≈ ${quote} 円` : `100 円 ≈ ${quote} 元`;
  chart.hidden = !rows.length;
  if (!rows.length) {
    byId('scenario-results').replaceChildren(element('p', 'hint', '填写有效薪资后显示汇率模拟。'));
    return;
  }
  const current = rows.find(row => row.current);
  const reference = whole(current.month);
  chart.setAttribute('aria-label', `报价单位 ${quoteUnit(direction)}，当前汇率 ${quote} 下平均每月到手 ${cny(current.month)}。详见下表。`);
  repaintScenarioChart();
  const cells = rows.map(row => {
    const gap = whole(row.month) - reference;
    return [
      note(formatRate(row.quote), row.current ? '当前汇率' : ''),
      cny(row.month), element('span', gap < 0 ? 'negative' : gap > 0 ? 'positive' : '', signedCny(gap)),
      cny(row.annual),
    ];
  });
  byId('scenario-results').replaceChildren(table('汇率模拟明细', [quoteUnit(direction), '月均到手', '月均差额', '全年到手'], cells, rows.indexOf(current)));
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

export function reportRows({ salary, budget, scenario, direction, rate, rateLabel }) {
  const rows = [['模块', '指标', '日元', '人民币', '汇率', '报价单位', '比例（%）', '说明']];
  const direct = [formatRate(rate), quoteUnit('direct')];
  const metric = (module, label, value, detail = '', percent = '') => {
    rows.push([module, label, value == null ? '' : whole(value), value == null ? '' : whole(toCny(value, rate)), ...direct, percent, detail]);
  };
  rows.push(['汇率', '使用汇率', '', '', ...direct, '', rateLabel]);
  if (salary) {
    for (const [basis, totals] of [['gross', salary.gross], ['net', salary.net]]) {
      const title = basis === 'gross' ? '税前' : '税后';
      const detail = salary.basis === basis ? '输入口径' : totals ? '统一扣除比例估算' : '无法反推';
      SALARY_METRICS.forEach(([key, label]) => metric('薪资', title + label, totals?.[key], detail));
    }
    breakdownRows(salary).forEach(([label, amount]) => metric('收入构成', label, amount, salary.basis === 'gross' ? '税前' : '税后'));
    rows.push(['薪资', '统一扣除比例', '', '', ...direct, salary.percent, ''],
      ['薪资', '每月工作小时', '', '', ...direct, '', salary.workedHours.toFixed(2)]);
  }
  if (budget) BUDGET_METRICS.forEach(([key, label]) => {
    if (key === 'savingsRate') metric('预算', label, null, budget[key] === null ? '收入为 0' : '', budget[key]?.toFixed(2) ?? '');
    else metric('预算', label, budget[key]);
  });
  const current = scenario.find(row => row.current);
  for (const row of scenario) {
    const month = whole(row.month);
    const quote = [formatRate(row.quote), quoteUnit(direction), '', row.current ? '当前汇率' : ''];
    rows.push(['汇率模拟', '月均到手', '', month, ...quote]);
    rows.push(['汇率模拟', '月均差额', '', month - whole(current.month), ...quote]);
    rows.push(['汇率模拟', '全年到手', '', whole(row.annual), ...quote]);
  }
  return rows;
}
