import { budgetIncome, calculateBudget, calculateSalary, formatRate, inverseRate, parseNumber, quotedRate, RULES, scenarioRates, simulateRates } from './calculator.js';
import { effectiveRate, fetchLatestRate, PROVIDERS, validRate } from './exchange.js';
import { byId, element, mountForms, numberError, numberField, setFieldError } from './forms.js';
import { createStorage, defaultSettings } from './storage.js';
import { RATE_LABELS, renderBudget, renderSalary, renderScenario, repaintScenarioChart, reportRows } from './views.js';

const storage = createStorage();
let settings = storage.loadSettings();
let quote = storage.loadQuote();
let fetchedInSession = false;
let request = null;
let requestGeneration = 0;
let requestFailed = false;
let currentReport;

const forms = mountForms(() => settings, change);
const rateFields = [
  numberField('rate-direct', '100 日元兑人民币', { suffix: '元' }),
  numberField('rate-inverse', '1 人民币兑日元', { suffix: '円' }),
];
byId('rate-fields').append(...rateFields.map(field => field.wrapper));
const slider = byId('rate-slider');
const directions = document.querySelectorAll('input[name="scenario-direction"]');
const theme = byId('theme');
const prefersDark = matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark.matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#101916' : '#f2f5f0';
  theme.value = settings.theme;
  repaintScenarioChart();
}

function change(save) {
  if (save) storage.saveSettings(settings);
  render();
}

function activeRate() {
  return effectiveRate(settings.manualRate, quote, fetchedInSession, navigator.onLine);
}

function syncRateInputs({ skip = -1, preserveInvalid = false } = {}) {
  const { rate } = activeRate();
  const values = [formatRate(rate), formatRate(inverseRate(rate))];
  rateFields.forEach((field, index) => {
    if (index === skip || (preserveInvalid && field.input.getAttribute('aria-invalid') === 'true')) return;
    field.input.value = values[index];
    setFieldError(field, '');
  });
}

function syncSlider(rebase = true) {
  const { rate } = activeRate();
  const direction = settings.scenarioDirection;
  const current = formatRate(quotedRate(rate, direction));
  if (rebase) {
    const stops = scenarioRates(rate, direction);
    slider.min = byId('slider-min').textContent = formatRate(stops[0]);
    slider.max = byId('slider-max').textContent = formatRate(stops.at(-1));
  }
  slider.value = current;
  slider.setAttribute('aria-valuetext', direction === 'inverse' ? `1 元兑 ${current} 日元` : `100 日元兑 ${current} 元`);
}

rateFields.forEach((field, index) => {
  field.input.addEventListener('input', () => {
    const value = parseNumber(field.input.value, RULES.rate);
    const rate = value === null ? null : index === 0 ? value : inverseRate(value);
    if (!validRate(rate)) {
      setFieldError(field, numberError(RULES.rate));
      return;
    }
    settings.manualRate = rate;
    setFieldError(field, '');
    syncRateInputs({ skip: index });
    syncSlider();
    change(true);
  });
  field.input.addEventListener('blur', () => syncRateInputs({ preserveInvalid: true }));
});
for (const control of directions) {
  control.addEventListener('change', () => {
    settings.scenarioDirection = control.value;
    syncSlider();
    change(true);
  });
}
slider.addEventListener('input', () => {
  const rate = quotedRate(Number(slider.value), settings.scenarioDirection);
  if (!validRate(rate)) return;
  settings.manualRate = rate;
  syncRateInputs();
  syncSlider(false);
  change(true);
});

const displayTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

function renderRate({ kind }) {
  const status = byId('rate-kind');
  status.dataset.kind = kind;
  status.textContent = RATE_LABELS[kind];
  byId('refresh-rate').disabled = Boolean(request);
  let message = '';
  if (!navigator.onLine) message = '当前离线。';
  else if (request) message = '正在获取参考汇率…';
  else if (requestFailed) message = '暂时无法获取新的参考汇率。';
  if (kind === 'manual') message += quote ? '正在使用模拟汇率。来源和日期对应最近的参考数据。' : '正在使用模拟汇率。';
  byId('rate-message').textContent = message;
  const source = byId('rate-source');
  const provider = quote && PROVIDERS[quote.provider];
  if (provider) {
    const link = element('a', '', provider.attribution ?? provider.name);
    link.href = provider.link;
    source.replaceChildren(link);
  } else source.textContent = '内置参考值';
  const date = !quote ? '—' : quote.provider === 'frankfurter' ? new Date(quote.asOf).toISOString().slice(0, 10) : displayTime.format(quote.asOf);
  const fetched = quote ? displayTime.format(quote.fetchedAt) : '—';
  byId('rate-date').textContent = date;
  byId('rate-fetched').textContent = fetched;
  return [RATE_LABELS[kind], provider?.name, quote && date, quote && fetched].filter(Boolean).join(' · ');
}

function error(id, message) {
  const node = byId(id);
  node.hidden = !message;
  node.textContent = message;
}

function render() {
  forms.visibility();
  const rate = activeRate();
  const rateLabel = renderRate(rate);
  const salaryInvalid = forms.invalid('salary');
  const salary = salaryInvalid ? null : calculateSalary(settings.salary);
  error('salary-error', salary ? '' : salaryInvalid ? '请更正标记的薪资设置。' : '常规工时和额外残业合计须在 744 小时以内。');

  const income = budgetIncome(salary, settings.budget);
  const invalidBudget = forms.invalid('budget');
  const budget = invalidBudget || income === undefined ? null : calculateBudget(income, settings.budget.expenses);
  error('budget-error', invalidBudget ? '请更正标记的收支金额。' : budget ? '' : '请填写有效的薪资，或手动输入月到手收入。');

  const direction = settings.scenarioDirection;
  const scenarioChanged = !currentReport || currentReport.rate !== rate.rate || currentReport.direction !== direction
    || currentReport.salary?.net.annual !== salary?.net.annual;
  const scenario = scenarioChanged ? (salary ? simulateRates(salary.net, rate.rate, direction) : []) : currentReport.scenario;
  renderSalary(salary, rate.rate);
  if (scenarioChanged) renderScenario(scenario, rate.rate, direction);
  renderBudget(budget, rate.rate);
  byId('storage-status').textContent = !storage.available ? '浏览器存储不可用，本次输入无法自动保存。'
    : storage.recovered ? '已用有效的可读数据或默认值恢复本页设置。' : '';
  currentReport = { salary, budget, scenario, direction, rate: rate.rate, rateLabel };
}

async function refreshRate() {
  if (!navigator.onLine) {
    render();
    return;
  }
  if (request) return;
  const generation = requestGeneration;
  requestFailed = false;
  request = fetchLatestRate();
  render();
  try {
    const next = await request;
    if (generation !== requestGeneration) return;
    if (!quote || next.asOf >= quote.asOf) {
      quote = next;
      fetchedInSession = true;
      storage.saveQuote(quote);
    } else {
      fetchedInSession = false;
    }
  } catch {
    if (generation !== requestGeneration) return;
    fetchedInSession = false;
    requestFailed = true;
  } finally {
    if (generation === requestGeneration) {
      request = null;
      if (settings.manualRate === null) {
        syncRateInputs({ preserveInvalid: true });
        syncSlider();
      }
      render();
    }
  }
}

byId('refresh-rate').addEventListener('click', refreshRate);
byId('restore-rate').addEventListener('click', () => {
  settings.manualRate = null;
  syncRateInputs();
  syncSlider();
  change(true);
  if (!fetchedInSession || requestFailed) refreshRate();
});
window.addEventListener('online', refreshRate);
window.addEventListener('offline', render);
theme.addEventListener('change', () => {
  settings.theme = theme.value;
  applyTheme();
  change(true);
});
prefersDark.addEventListener('change', applyTheme);

let feedbackTimer;
function feedback(message) {
  const notice = byId('feedback');
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { notice.hidden = true; }, 3500);
}

byId('copy').addEventListener('click', async () => {
  const lines = reportRows(currentReport).map(row => row.join('\t')).join('\n');
  try {
    await navigator.clipboard.writeText(lines);
    feedback('计算结果已复制。');
  } catch {
    const dialog = byId('copy-dialog');
    const text = byId('copy-text');
    text.value = lines;
    dialog.showModal();
    text.focus();
    text.select();
  }
});

byId('export').addEventListener('click', () => {
  const csv = reportRows(currentReport).map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const link = element('a');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
  link.href = url;
  link.download = 'jpy-salary-results.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  feedback('CSV 已生成。');
});

byId('reset').addEventListener('click', () => {
  if (!window.confirm('清除本设备上的薪资、开支、汇率和主题设置？')) return;
  storage.clear();
  settings = defaultSettings();
  quote = null;
  requestGeneration += 1;
  request = null;
  requestFailed = false;
  fetchedInSession = false;
  initialize();
  feedback('已恢复默认设置。');
  refreshRate();
});

async function registerWorker() {
  if (!('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  let hadController = Boolean(workers.controller);
  let applying = false;
  workers.addEventListener('controllerchange', () => {
    if (hadController || applying) location.reload();
    hadController = true;
  });
  try {
    const registration = await workers.register('./sw.js', { updateViaCache: 'none' });
    const notice = byId('update');
    const showUpdate = () => { if (registration.waiting && workers.controller) notice.hidden = false; };
    const watchWorker = worker => worker?.addEventListener('statechange', showUpdate);
    watchWorker(registration.installing);
    registration.addEventListener('updatefound', () => watchWorker(registration.installing));
    showUpdate();
    byId('apply-update').addEventListener('click', () => {
      if (!registration.waiting) return;
      applying = true;
      registration.waiting.postMessage('ACTIVATE_UPDATE');
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && navigator.onLine) registration.update().catch(() => {});
    });
  } catch (reason) {
    console.warn('Service Worker registration failed:', reason);
  }
}

function initialize() {
  applyTheme();
  forms.sync();
  for (const control of directions) control.checked = control.value === settings.scenarioDirection;
  syncRateInputs();
  syncSlider();
  render();
}

initialize();
refreshRate();
registerWorker();
