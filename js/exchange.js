import { RULES } from './calculator.js';

export const DEFAULT_RATE = 4.3;
const DAY = 86_400_000;

export const PROVIDERS = {
  exchange: {
    name: 'ExchangeRate-API', attribution: 'Rates By Exchange Rate API',
    link: 'https://www.exchangerate-api.com', url: 'https://open.er-api.com/v6/latest/JPY',
  },
  frankfurter: { name: 'Frankfurter', link: 'https://frankfurter.dev', url: 'https://api.frankfurter.dev/v1/latest?base=JPY&symbols=CNY' },
};

export function validRate(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= RULES.rate.min && value <= RULES.rate.max;
}

export function validateQuote(quote, now = Date.now()) {
  if (!quote || !Object.hasOwn(PROVIDERS, quote.provider) || !validRate(quote.rate)) return null;
  const { provider, rate, asOf, fetchedAt } = quote;
  if (!Number.isFinite(asOf) || asOf <= 0 || asOf > now + DAY) return null;
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0 || fetchedAt > now + DAY || asOf > fetchedAt + DAY) return null;
  return { provider, rate, asOf, fetchedAt };
}

export function parseQuote(provider, payload, fetchedAt) {
  const cny = payload?.rates?.CNY;
  if (typeof cny !== 'number') return null;
  const rate = Number((cny * 100).toFixed(12));
  let asOf;
  if (provider === 'exchange' && payload.result === 'success' && payload.base_code === 'JPY') {
    if (typeof payload.time_last_update_unix !== 'number') return null;
    asOf = payload.time_last_update_unix * 1000;
  }
  if (provider === 'frankfurter' && payload.base === 'JPY' && payload.amount === 1
      && typeof payload.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
    asOf = Date.parse(payload.date);
    if (Number.isFinite(asOf) && new Date(asOf).toISOString().slice(0, 10) !== payload.date) return null;
  }
  return validateQuote({ provider, rate, asOf, fetchedAt }, fetchedAt);
}

async function fetchQuote(provider, { fetchImpl, timeout, now }) {
  const controller = new AbortController();
  let timer;
  const request = async () => {
    const response = await fetchImpl(PROVIDERS[provider].url, {
      signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('Exchange provider HTTP error');
    const quote = parseQuote(provider, await response.json(), now());
    if (!quote) throw new Error('Invalid exchange quote');
    return quote;
  };
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Exchange provider timeout'));
    }, timeout);
  });
  try {
    return await Promise.race([request(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLatestRate({ fetchImpl = globalThis.fetch, timeout = 4_000, now = Date.now } = {}) {
  const errors = [];
  for (const provider of Object.keys(PROVIDERS)) {
    try {
      return await fetchQuote(provider, { fetchImpl, timeout, now });
    } catch (error) {
      errors.push(error);
    }
  }
  throw new AggregateError(errors, 'Exchange providers unavailable');
}

export function effectiveRate(manual, quote, fetchedInSession, online = true) {
  if (validRate(manual)) return { rate: manual, kind: 'manual' };
  if (quote) return { rate: quote.rate, kind: online && fetchedInSession ? 'latest' : 'cached' };
  return { rate: DEFAULT_RATE, kind: 'default' };
}
