/* Service worker OPEN Computers: приложение открывается без интернета.
   Свои файлы — «сначала сеть»: при наличии интернета всегда берётся свежая версия,
   без интернета — сохранённая копия. Шрифты — из кэша.
   Важно для iPhone/iPad: Safari не открывает страницу, если service worker отдаёт
   ответ-перенаправление (Netlify перенаправляет /index.html → /). Поэтому все ответы
   «очищаются» от перенаправлений, а саму страницу храним только под адресом «./». */
const CACHE = 'open-computers-v7.14';
// значки и манифест из логотипа компании рисует само приложение (applyHomeIcon в app.js) и кладёт в этот кэш
const ICON_CACHE = 'open-computers-icons';
const SHELL = ['./', 'boot.js?v=1', 'styles.css?v=5.92', 'update.css?v=1', 'catalog.js?v=3.9', 'catalog-gpu.js?v=3.14', 'catalog-ram.js?v=3.15', 'catalog-drives.js?v=3.16',
  'catalog-psu.js?v=3.21', 'catalog-case.js?v=3.22', 'sheets-script.js?v=3.68', 'feedback.js?v=2', 'qr.js?v=1', 'license.js?v=3', 'app.js?v=6.12', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'icons/mp/market.png', 'icons/mp/ozon.png', 'icons/mp/wb.png', 'icons/mp/avito.png', 'icons/mp/atol.png',
  // приложение для телефона и планшета (mobile.html)
  'mobile-boot.js?v=2', 'mobile.css?v=50', 'mobile.js?v=55', 'mobile.webmanifest'];

/* копия ответа без признака «перенаправлен» — такой Safari принимает */
async function clean(res) {
  if (!res || !res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('install', e => {
  // каждый файл кэшируется отдельно: если один не скачался, остальные всё равно сохранятся
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u =>
    fetch(u, { cache: 'reload' }).then(async r => { if (r.ok) await c.put(u, await clean(r)); }).catch(() => {})
  ))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== ICON_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const pageKey = url => /\/worker\.html$/.test(url.pathname) ? './worker.html' : /\/mobile\.html$/.test(url.pathname) ? './mobile.html' : './';

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // открытие приложения: свежая страница из сети, без сети — сохранённая
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        // приложение сотрудника — своя страница, её нельзя сохранять вместо главной
        const key = pageKey(url);
        const res = await clean(await fetch(req));
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
        return res;
      } catch (err) {
        const hit = await caches.match(pageKey(url));
        return hit || Response.error();
      }
    })());
    return;
  }

  // значки и манифест: если есть свои, из логотипа — отдаём их (?orig=1 — запрос приложения за исходным манифестом)
  if (url.origin === location.origin && /\/(icons\/[^/]+\.png|manifest\.webmanifest)$/.test(url.pathname) && !url.searchParams.has('orig')) {
    e.respondWith(caches.open(ICON_CACHE).then(c => c.match(url.origin + url.pathname)).then(hit => hit || fetch(req).catch(() => caches.match(req, { ignoreSearch: true }).then(h => h || Response.error()))));
    return;
  }

  if (url.origin === location.origin) {
    e.respondWith((async () => {
      try {
        const res = await clean(await fetch(req));
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      } catch (err) {
        return (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true })) || Response.error();
      }
    })());
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy));
      return res;
    })));
  }
});
