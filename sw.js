// Lets the installed app open without a connection.
// The page always comes from the saved copy. Once it has loaded, a fresh copy of every file is fetched
// together for next time, so files from two versions are never mixed.
const SHELL = 'shell', FONTS = 'fonts';
const FILES = ['index.html', 'style.css', 'logic.js', 'merge.js', 'seal.js', 'qr.js', 'store.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const here = f => new URL(f, registration.scope).href;
const refresh = async () => (await caches.open(SHELL)).addAll(FILES.map(f => new Request(here(f), { cache: 'no-cache' })));

addEventListener('install', e => { skipWaiting(); e.waitUntil(refresh()); });
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('message', e => { if (e.data === 'refresh') e.waitUntil(refresh().catch(() => {})); });
addEventListener('fetch', e => {
  const url = new URL(e.request.url), at = url.origin + url.pathname;
  if (e.request.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
  } else if (at === here('') || FILES.some(f => at === here(f))) {
    const file = at === here('') ? here('index.html') : at;
    e.respondWith(caches.open(SHELL).then(c => c.match(file)).then(hit => hit || fetch(e.request)));
  }
});
