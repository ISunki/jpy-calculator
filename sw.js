// Bump this version whenever a precached asset changes.
const VERSION = '2.0.5';
const SCOPE = self.registration.scope;
const CACHE_PREFIX = `jpy-calculator:${SCOPE}:`;
const CACHE_NAME = CACHE_PREFIX + VERSION;
const ASSETS = [
  './index.html', './manifest.json', './assets/styles.css', './assets/icon-192.png',
  './assets/icon-512.png', './assets/icon-maskable-512.png', './assets/apple-touch-icon.png',
  './js/app.js', './js/calculator.js', './js/exchange.js', './js/forms.js', './js/storage.js', './js/views.js',
];
const urls = new Set(ASSETS.map(path => new URL(path, SCOPE).href));
const shell = new URL('./index.html', SCOPE).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache =>
    cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const target = request.mode === 'navigate' && (url.pathname === new URL(SCOPE).pathname || url.pathname === new URL(shell).pathname)
    ? shell : url.href;
  if (!urls.has(target)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(target) ?? fetch(request);
  })());
});
