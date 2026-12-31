// Service worker of the published build: decrypts data/, pages/, pdf/ and js/ for the page, its workers and images.
const CFG = {"build": "90ec67a6fcb1", "remote": {"pages/": "../kibalti-merabosai-pages/"}};      // { build, remote: { 'pages/': '../other-site/' } } written by scripts/publish/build.py
const BUILD = CFG.build, ENC = ['data/', 'pages/', 'pdf/', 'js/'];
const ROOT = new URL('./', self.location), SCOPE = ROOT.pathname;
const C_SHELL = 'km-shell-' + BUILD, C_DATA = 'km-data-' + BUILD, C_PAGES = 'km-pages-' + BUILD, MAX_PAGES = 400;
const MIME = { json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf', bin: 'application/octet-stream', js: 'text/javascript; charset=utf-8' };
const enc = new TextEncoder();
let keyP = null;

function readKey() {
  return new Promise((res) => {
    const t = setTimeout(() => res(null), 4000);                 // some iOS versions never answer: do not hang the request
    const done = (v) => { clearTimeout(t); res(v); };
    let r; try { r = indexedDB.open('km-gate', 1); } catch (e) { done(null); return; }
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = r.onblocked = () => done(null);
    r.onsuccess = () => { const db = r.result; try { const q = db.transaction('kv', 'readonly').objectStore('kv').get('key'); q.onsuccess = () => { db.close(); done(q.result || null); }; q.onerror = () => { db.close(); done(null); }; } catch (e) { db.close(); done(null); } };
  });
}
// the worker may be stopped at any time and lose its memory: the key is read again from IndexedDB when needed.
// It is stored as a CryptoKey, or as raw bytes where the browser cannot store a CryptoKey.
async function getKey() {
  if (!keyP) keyP = readKey().then((v) => (!v ? null : v instanceof CryptoKey ? v : crypto.subtle.importKey('raw', v, { name: 'AES-GCM', length: 256 }, false, ['decrypt']))).catch(() => null);
  const k = await keyP; if (!k) keyP = null; return k;
}
async function tellLocked() { try { for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'locked' }); } catch (e) { /* nobody to tell */ } }

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // a new deploy replaces the old one; the plain files the device already had are fetched again so it still opens offline
  for (const n of await caches.keys()) {
    if (!n.startsWith('km-') || n.endsWith('-' + BUILD)) continue;
    if (n.startsWith('km-shell-')) {
      try { const old = await caches.open(n), now = await caches.open(C_SHELL);
        await Promise.allSettled((await old.keys()).map((k) => fetch(k.url, { cache: 'no-cache' }).then((r) => (r.ok ? now.put(k.url, r) : null)))); } catch (err) { /* best effort */ }
    }
    await caches.delete(n);
  }
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => {
  const t = e.data && e.data.type;
  if (t === 'claim') e.waitUntil(self.clients.claim());
  if (t === 'forget') e.waitUntil((async () => { keyP = null; for (const n of await caches.keys()) if (n.startsWith('km-data-') || n.startsWith('km-pages-')) await caches.delete(n); if (e.ports && e.ports[0]) e.ports[0].postMessage('ok'); })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== ROOT.origin || !url.pathname.startsWith(SCOPE)) return;
  let rel; try { rel = decodeURIComponent(url.pathname.slice(SCOPE.length)); } catch (err) { return; }
  if (ENC.some((p) => rel.startsWith(p))) e.respondWith(sealed(rel));
  else e.respondWith(shell(req));
});

// plain files of the site: the network first (a new deploy shows at once), the last good copy when offline
async function shell(req) {
  try {
    const r = await fetch(req);
    if (r.ok && r.type === 'basic') { const c = await caches.open(C_SHELL); c.put(req, r.clone()).catch(() => {}); }
    return r;
  } catch (err) {
    const c = await caches.open(C_SHELL);
    const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' }) || (req.mode === 'navigate' ? await c.match(ROOT.href) || await c.match(ROOT.href + 'index.html') : null);
    if (hit) return hit; throw err;
  }
}

async function sealed(rel) {
  const dir = ENC.find((p) => rel.startsWith(p));
  const src = new URL(encodeURI(rel), CFG.remote && CFG.remote[dir] ? new URL(CFG.remote[dir], ROOT) : ROOT).href;
  const cacheName = dir === 'pdf/' ? null : dir === 'pages/' ? C_PAGES : C_DATA;       // whole books are not kept on the device
  const cache = cacheName ? await caches.open(cacheName) : null;
  let resp = cache ? await cache.match(src) : null, fresh = false;
  if (!resp) {
    try { resp = await fetch(src, { cache: 'no-cache', credentials: 'same-origin' }); } catch (err) { return new Response('offline', { status: 503, statusText: 'offline' }); }
    if (!resp.ok) return new Response('', { status: resp.status, statusText: resp.statusText });
    fresh = true;
  }
  const keep = fresh && cache ? resp.clone() : null;
  const buf = await resp.arrayBuffer();
  const key = await getKey(); if (!key) { tellLocked(); return new Response('locked', { status: 401, statusText: 'locked' }); }
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: enc.encode(rel) }, key, buf.slice(12)); }
  catch (err) { if (cache && !fresh) await cache.delete(src); return new Response('cannot open', { status: 403, statusText: 'cannot open' }); }
  if (keep) { cache.put(src, keep).then(() => (dir === 'pages/' ? trim(cache) : null)).catch(() => {}); }
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': String(plain.byteLength), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (ext === 'pdf') headers['Content-Disposition'] = `inline; filename="kibalti-merabosai-${rel.slice(rel.lastIndexOf('/') + 1).replace(/[^\w.-]/g, '')}"`;
  return new Response(plain, { status: 200, headers });
}
async function trim(cache) { const keys = await cache.keys(); if (keys.length > MAX_PAGES) for (const k of keys.slice(0, keys.length - MAX_PAGES + 50)) await cache.delete(k); }
