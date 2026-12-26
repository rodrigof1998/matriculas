// Offline + cabeçalhos de isolamento. O GitHub Pages não deixa definir cabeçalhos,
// e sem COOP/COEP o motor de IA só pode usar um núcleo do processador.
const VERSION = 'v3';
const APP = `app-${VERSION}`, HEAVY = 'heavy-v1';
const SHELL = ['./', 'index.html', 'app.js', 'match.js', 'worker.js', 'manifest.webmanifest', 'icons/icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== APP && k !== HEAVY) await caches.delete(k);
    await self.clients.claim();
  })());
});

function isolate(res) {
  if (!res || res.status === 0) return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

async function handle(req, e) {
  const heavy = /\/(models|vendor)\//.test(new URL(req.url).pathname);
  const cache = await caches.open(heavy ? HEAVY : APP);
  if (heavy) {
    const hit = await cache.match(req);
    if (hit) return isolate(hit);
  }
  try {
    // A app é sempre confirmada no servidor, para nunca misturar ficheiros de versões diferentes.
    const res = await (heavy ? fetch(req) : fetch(req, { cache: 'no-cache' }));
    if (res.status === 200) e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
    return isolate(res);
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return isolate(hit);
    throw err;
  }
}

self.addEventListener('fetch', e => {
  if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(handle(e.request, e));
});
