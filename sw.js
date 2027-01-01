// Service worker of the published build: opens data/, pages/, pdf/ and js/ for the page, its workers and images.
//
// One version at a time. CFG.build is made of everything that is published. A new worker first brings its plain files and the
// sealed core bundle (all program files, the list of books, the small indexes, the content id of everything else), checks each
// of them against the ids below, and only then counts as installed. It takes over when the page says so (gate.js), so an open
// book is never left with half of one version and half of another.
const CFG = {"later": {"assets/fonts/DavidLibre-Bold.woff2": "0-OAAe2q", "assets/fonts/DavidLibre-Medium.woff2": "A7jazskh", "assets/fonts/DavidLibre-Regular.woff2": "RYA7Ib3C", "assets/fonts/NotoRashiHebrew.woff2": "u7Lbn_of", "assets/fonts/TaameyFrankCLM-Bold.woff2": "bjn8JPyN", "assets/fonts/TaameyFrankCLM-Medium.woff2": "dtKx_Bh4", "assets/slavita-en.png": "0egK4tk5"}, "build": "9fd442741bb5", "remote": {"pages/": "../kibalti-merabosai-pages/"}, "shell": {"assets/fonts/BA-Slavita.woff2": "k20gTh04", "assets/fonts/FrankRuhlLibre.woff2": "PLUH5Obz", "assets/icon.svg": "yk0D1SNy", "assets/slavita-he.png": "y62hZR2i", "css/base.css": "Vexxcs2l", "css/home.css": "CLxvaeAN", "css/pdf.css": "03-p4jKQ", "css/reader.css": "dZeVhkIm", "css/search.css": "vDBI0fWq", "css/topics.css": "LyiEkuXx", "css/volume.css": "HXCtI-QE", "gate/app.webmanifest": "iMEDHejK", "gate/gate.css": "4YuxM37T", "gate/gate.js": "vjJ84CXf", "gate/offline.css": "Jk5dTrQ1", "gate/offline.js": "6DmpzNXq", "index.html": "9DgczFtG"}, "core": "qTv90O3h"};      // { build, core, shell: {file: id}, later: {file: id}, remote: { 'pages/': '../other-site/' } } from scripts/publish/build.py
const BUILD = CFG.build, ENC = ['data/', 'pages/', 'pdf/', 'js/'], Z = ['data/', 'js/'];
const ROOT = new URL('./', self.location), SCOPE = ROOT.pathname;
const C_CORE = 'km-core-' + BUILD;                                   // this version: plain files, core bundle, lists of the volumes
const C_DATA = 'km-store', C_PAGES = 'km-images';                    // what was read, kept from version to version by content id
const C_SAVED = 'km-saved-';                                         // + volume (or "search"): saved on purpose, never cleared by itself
const MAX_DATA = 1500, MAX_PAGES = 400;
const MIME = { json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf', bin: 'application/octet-stream', js: 'text/javascript; charset=utf-8' };
const enc = new TextEncoder(), dec = new TextDecoder();
const abs = (rel) => new URL(encodeURI(rel), ROOT).href;
const remote = (rel) => { const d = ENC.find((p) => rel.startsWith(p)); return new URL(encodeURI(rel), CFG.remote && CFG.remote[d] ? new URL(CFG.remote[d], ROOT) : ROOT).href; };
const cid = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf, 0, 6))).replace(/\+/g, '-').replace(/\//g, '_');
const hashId = async (buf) => cid(await crypto.subtle.digest('SHA-256', buf));

/* ---------------- key ---------------- */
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

/* ---------------- opening a sealed file ---------------- */
// Plain JavaScript inflate (RFC 1951), for browsers without DecompressionStream (iOS before 16.4).
const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
function inflateJS(src) {
  let out = new Uint8Array(Math.max(1024, src.length * 5)), n = 0, pos = 0, bit = 0, cnt = 0;
  const need = (k) => { if (n + k > out.length) { const b = new Uint8Array(Math.max(out.length * 2, n + k)); b.set(out); out = b; } };
  const bits = (k) => { while (cnt < k) { if (pos >= src.length) throw new Error('inflate: end of data'); bit |= src[pos++] << cnt; cnt += 8; } const v = bit & ((1 << k) - 1); bit >>>= k; cnt -= k; return v; };
  // table of 2^max entries, index = next bits, value = symbol << 4 | length
  const table = (lens) => {
    let max = 1; for (const l of lens) if (l > max) max = l;
    const count = new Uint16Array(17), next = new Uint16Array(17), t = new Uint32Array(1 << max); for (const l of lens) count[l]++; count[0] = 0;
    for (let i = 1, c = 0; i <= 16; i++) { c = (c + count[i - 1]) << 1; next[i] = c; }
    for (let s = 0; s < lens.length; s++) { const l = lens[s]; if (!l) continue; let c = next[l]++, r = 0; for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; } for (let i = r; i < t.length; i += 1 << l) t[i] = (s << 4) | l; }
    return { t, max };
  };
  const sym = (h) => { while (cnt < h.max && pos < src.length) { bit |= src[pos++] << cnt; cnt += 8; } const e = h.t[bit & ((1 << h.max) - 1)], l = e & 15; if (!l || l > cnt) throw new Error('inflate: bad code'); bit >>>= l; cnt -= l; return e >>> 4; };
  let fl, fd, last;
  do {
    last = bits(1); const type = bits(2);
    if (type === 0) { bit = 0; cnt = 0; const len = src[pos] | (src[pos + 1] << 8); pos += 4; if (!(pos + len <= src.length)) throw new Error('inflate: end of data'); need(len); out.set(src.subarray(pos, pos + len), n); pos += len; n += len; continue; }
    if (type === 3) throw new Error('inflate: bad block');
    let hl, hd;
    if (type === 1) { if (!fl) { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280); fl = table(l); fd = table(new Uint8Array(30).fill(5)); } hl = fl; hd = fd; }
    else {
      const a = bits(5) + 257, b = bits(5) + 1, c = bits(4) + 4, cl = new Uint8Array(19); for (let i = 0; i < c; i++) cl[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3);
      const hc = table(cl), l = new Uint8Array(a + b); for (let i = 0; i < a + b;) { const s = sym(hc); if (s < 16) l[i++] = s; else { const v = s === 16 ? l[i - 1] : 0; let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (k--) l[i++] = v; } }
      hl = table(l.subarray(0, a)); hd = table(l.subarray(a));
    }
    for (;;) { const s = sym(hl); if (s < 256) { if (n === out.length) need(1); out[n++] = s; } else if (s === 256) break; else { let k = LB[s - 257] + bits(LX[s - 257]); const d = sym(hd), back = DB[d] + bits(DX[d]); if (back > n) throw new Error('inflate: bad distance'); need(k); while (k--) { out[n] = out[n - back]; n++; } } }
  } while (!last);
  return out.slice(0, n).buffer;
}
let native; try { new DecompressionStream('deflate-raw'); native = true; } catch (e) { native = false; }
const inflate = (buf) => (native ? new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer() : inflateJS(new Uint8Array(buf)));
/** sealed bytes → plain bytes; throws when the key does not fit */
async function unseal(key, rel, buf) {
  const z = rel.endsWith('#z') || Z.some((p) => rel.startsWith(p)), aad = z && !rel.endsWith('#z') ? rel + '#z' : rel;
  const d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: enc.encode(aad) }, key, buf.slice(12));
  return z ? inflate(d) : d;
}
async function head(buf) {                                          // bundle: length, deflated json, files
  const n = new DataView(buf).getUint32(0); return { at: 4 + n, head: JSON.parse(dec.decode(await inflate(buf.slice(4, 4 + n)))) };
}

/* ---------------- the core of this version ---------------- */
/** a file of this version, fetched and checked against its id. The page itself may carry lines added on the way by a web filter
 *  (Etrog and others, common among the readers): it is of this version when it names this version, and is kept as the filter gave it */
async function bring(rel, id, url) {
  const u = url || abs(rel);
  for (const cache of ['default', 'reload']) {                      // the browser may still hold the file of the version before
    const r = await fetch(rel.startsWith('gate/') || rel.startsWith('css/') ? u + '?v=' + (rel.startsWith('css/') ? id : BUILD) : u, { cache }); if (!r.ok) continue;
    const buf = await r.arrayBuffer(); if (await hashId(buf) === id || rel === 'index.html' && dec.decode(buf).includes('gate/gate.js?v=' + BUILD + '"')) return new Response(buf, { headers: { 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream', 'X-Km-Id': id } });
  }
  throw new Error('not the file of this version: ' + rel);
}
async function previous(rel, id) {                                  // the same file, already here from another version
  for (const n of await caches.keys()) if (n.startsWith('km-core-') && n !== C_CORE) { const h = await (await caches.open(n)).match(abs(rel)); if (h && h.headers.get('X-Km-Id') === id) return h; }
  return null;
}
async function keep(rel, id) {
  const c = await caches.open(C_CORE); if (await c.match(abs(rel))) return;
  await c.put(abs(rel), await previous(rel, id) || await bring(rel, id));
}
let coreP = null;
/** → { files: Map(name → bytes), vols, ids, search } · null: no key · throws: cannot be fetched or opened */
function core() {
  if (!coreP) { coreP = openCore(); coreP.then((v) => { if (!v) coreP = null; }, () => { coreP = null; }); }
  return coreP;
}
async function openCore() {
  const key = await getKey(); if (!key) return null;
  const c = await caches.open(C_CORE); let r = await c.match(abs('gate/core.bin'));
  if (!r) { r = await bring('gate/core.bin', CFG.core); await c.put(abs('gate/core.bin'), r.clone()).catch(() => {}); }
  let plain; try { plain = await unseal(key, 'gate/core.bin#z', await r.arrayBuffer()); } catch (e) { throw Object.assign(new Error('the key does not open this version'), { wrong: true }); }
  const { at, head: h } = await head(plain); const files = new Map(); for (const [rel, [o, n]] of Object.entries(h.files)) files.set(rel, new Uint8Array(plain, at + o, n));
  return { ...h, files };
}
const lists = new Map();
/** content ids of one volume; local: only when it is already on the device */
function list(vol, local) {
  if (lists.has(vol)) return lists.get(vol);
  const p = (async () => {
    const k = await core(); const v = k && k.vols[vol]; if (!v) return null; const rel = `gate/m/${vol}.bin`, c = await caches.open(C_CORE);
    let r = await c.match(abs(rel)); if (!r) r = await previous(rel, v.m); if (!r && local) return undefined;
    if (!r) { r = await bring(rel, v.m); } c.put(abs(rel), r.clone()).catch(() => {});
    return JSON.parse(dec.decode(await unseal(await getKey(), rel + '#z', await r.arrayBuffer())));
  })();
  lists.set(vol, p); p.then((v) => { if (!v) lists.delete(vol); }, () => lists.delete(vol)); return p;
}
const nth = (s, p) => { const id = s.substr((p - 1) * 8, 8); return id && id !== '--------' ? id : null; };
/** content id of a file in this version: string · null: it has none (or is not in this version) · undefined: not known here yet */
async function idOf(rel, local) {
  let m;
  if ((m = rel.match(/^data\/text\/([^/]+)\/([^/]+)\.json$/))) { const l = await list(m[1], local); return l === undefined ? undefined : l && l.t[m[2]] || null; }
  if ((m = rel.match(/^data\/words\/([^/]+)\/(\d+)\.json$/))) { const l = await list(m[1], local); return l === undefined ? undefined : l && nth(l.w, +m[2]); }
  if ((m = rel.match(/^pages\/([^/]+)\/(\d+)(\.th)?\.webp$/))) { const l = await list(m[1], local); return l === undefined ? undefined : l && nth(m[3] ? l.h : l.p, +m[2]); }
  const k = await core(); return k && k.ids[rel] || null;
}

/* ---------------- life cycle ---------------- */
self.addEventListener('install', (e) => e.waitUntil((async () => {
  // visitors of the first edition of this worker (its caches are named km-shell-…) have pages that cannot ask for the change
  const old = (await caches.keys()).some((n) => n.startsWith('km-shell-'));
  await Promise.all([...Object.entries(CFG.shell).map(([rel, id]) => keep(rel, id)), keep('gate/core.bin', CFG.core)]);
  for (const [rel, id] of Object.entries(CFG.later)) { const h = await previous(rel, id); if (h) await (await caches.open(C_CORE)).put(abs(rel), h); }
  if (old || !self.registration.active) { await self.skipWaiting(); return; }
  try { await refresh(); } catch (err) { /* no key yet, or a weak line: done later, by the page */ }
})()));
/** before this version takes over: the lists of the volumes of which something is kept, and the saved texts */
async function refresh() {
  const k = await core(); if (!k) return; const names = await caches.keys(), vols = new Set(names.filter((n) => n.startsWith(C_SAVED)).map((n) => n.slice(C_SAVED.length)));
  for (const n of [C_DATA, C_PAGES]) for (const r of await (await caches.open(n)).keys()) { const m = r.url.match(/\/(?:data\/(?:text|words)|pages)\/([^/]+)\//); if (m) vols.add(m[1]); }
  await Promise.allSettled([...vols].filter((v) => k.vols[v]).map((v) => list(v)));
  for (const n of names) if (n.startsWith(C_SAVED)) await savePack(n.slice(C_SAVED.length)).catch(() => {});
}
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (/^km-(shell|data|pages)-/.test(n) || (n.startsWith('km-core-') && n !== C_CORE)) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => {
  const d = e.data || {}, reply = (v) => { if (e.ports && e.ports[0]) e.ports[0].postMessage(v); };
  if (d.type === 'claim') e.waitUntil(self.clients.claim());
  if (d.type === 'activate') e.waitUntil(self.skipWaiting());
  if (d.type === 'later') e.waitUntil((async () => { for (const [rel, id] of Object.entries(CFG.later)) await keep(rel, id).catch(() => {});
    // the last work of the version before may have made its store once more after it was deleted
    if (!self.registration.waiting && !self.registration.installing) for (const n of await caches.keys()) if (n.startsWith('km-core-') && n !== C_CORE) await caches.delete(n); })());       // the remaining fonts, so that reading looks the same with no network
  if (d.type === 'hello') e.waitUntil((async () => { keyP = null; let open = null; try { open = !!(await core()); } catch (err) { open = err.wrong ? false : null; } reply({ build: BUILD, open }); })());
  // leaving: the key is gone (gate.js); what was read by the way is deleted. Saved volumes stay, sealed, until they are deleted by hand.
  if (d.type === 'forget') e.waitUntil((async () => { keyP = coreP = null; lists.clear(); await caches.delete(C_DATA); await caches.delete(C_PAGES); reply('ok'); })());
  const run = { 'saved-state': () => savedState(), 'saved-pack': () => savePack(d.what), 'saved-list': () => missingImages(d.what), 'saved-delete': () => { packs.delete(d.what); return caches.delete(C_SAVED + d.what); } }[d.type];
  if (run) e.waitUntil(run().then((v) => reply({ ok: true, v }), (err) => reply({ ok: false, error: String(err && err.message || err), full: err && err.name === 'QuotaExceededError' })));
});
async function tell(type) { try { for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type, build: BUILD }); } catch (e) { /* nobody to tell */ } }

/* ---------------- requests ---------------- */
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== ROOT.origin || !url.pathname.startsWith(SCOPE)) return;
  let rel; try { rel = decodeURIComponent(url.pathname.slice(SCOPE.length)); } catch (err) { return; }
  if (req.headers.get('X-Km-Save')) e.respondWith(saveImage(rel, req.headers.get('X-Km-Save')));
  else if (ENC.some((p) => rel.startsWith(p))) e.respondWith(sealed(rel));
  else e.respondWith(shell(req, rel || 'index.html'));
});

// plain files of this version come from the device, at once; what is not part of the kept set comes from the network and is kept too
async function shell(req, rel) {
  const c = await caches.open(C_CORE), hit = await c.match(abs(rel)); if (hit) return hit;
  try {
    const r = await fetch(req); if (r.ok && r.type === 'basic' && rel.startsWith('assets/')) c.put(abs(rel), r.clone()).catch(() => {});
    return r;
  } catch (err) {
    if (rel.startsWith('assets/')) for (const n of await caches.keys()) { if (!n.startsWith('km-core-')) continue; const h = await (await caches.open(n)).match(abs(rel)); if (h) return h; }
    const home = req.mode === 'navigate' && await c.match(abs('index.html')); if (home) return home; throw err;
  }
}

const say = (status, text) => new Response(text, { status, statusText: text });
function answer(rel, body) {
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': String(body.byteLength), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (ext === 'pdf') headers['Content-Disposition'] = `inline; filename="kibalti-merabosai-${rel.slice(rel.lastIndexOf('/') + 1).replace(/[^\w.-]/g, '')}"`;
  return new Response(body, { status: 200, headers });
}
const copy = async (name, k, buf, max) => { try { const c = await caches.open(name); await c.put(k, new Response(buf)); if (max) await trim(c, max); } catch (e) { /* the device is full: read on without keeping */ } };
let trimAt = 0;
async function trim(c, max) { if (++trimAt % 20) return; const keys = await c.keys(); if (keys.length > max) for (const k of keys.slice(0, keys.length - Math.round(max * 0.85))) await c.delete(k); }

async function sealed(rel) {
  const key = await getKey(); if (!key) { tell('locked'); return say(401, 'locked'); }
  let k = null; try { k = await core(); } catch (e) { if (e.wrong) { tell('locked'); return say(403, 'cannot open'); } }
  if (k && k.files.has(rel)) return answer(rel, k.files.get(rel));
  const src = remote(rel), pdf = rel.startsWith('pdf/'), img = rel.startsWith('pages/'), versioned = /^data\/search\/[^/]+\//.test(rel);
  const place = img ? C_PAGES : C_DATA, name = (id) => (id ? src + '?i=' + id : src);
  let id = null; if (k && !pdf && !versioned) { try { id = await idOf(rel, true); } catch (e) { id = undefined; } }
  let buf = null;
  if (!pdf && (id || versioned)) {
    buf = await fromSaved(rel, id, k); if (!buf) { const h = await (await caches.open(place)).match(name(id)); if (h) buf = await h.arrayBuffer(); }
    if (buf) { try { return answer(rel, await unseal(key, rel, buf)); } catch (e) { (await caches.open(place)).delete(name(id)).catch(() => {}); } }
  }
  const idLater = id === undefined ? idOf(rel).catch(() => undefined) : Promise.resolve(id);     // the list and the file together
  let r; try { r = await fetch(src, { cache: 'no-cache', credentials: 'same-origin' }); } catch (e) { return say(503, 'offline'); }
  if (!r.ok) { if (r.status === 404 && (versioned || id) && await newer()) return say(503, 'new version'); return say(r.status, r.statusText); }
  buf = await r.arrayBuffer(); id = await idLater;
  let plain; try { plain = await unseal(key, rel, buf); } catch (e) { return (await newer()) ? say(503, 'new version') : say(403, 'cannot open'); }
  const same = versioned || (id && cid(buf) === id);
  if (!same && k && !pdf) {
    // (or the list of this version could not be had any more.) The server already holds a newer version than this one: change over, rather than set its text under the old headings
    if (await newer()) return say(503, 'new version');
    if (!img && !fits(rel, plain, k)) return say(503, 'new version');
  }
  if (same && !pdf) copy(place, name(id), buf, img ? MAX_PAGES : MAX_DATA);
  return answer(rel, plain);
}
/** true when another version is ready to take over (the pages are told, and change over) */
async function newer() {
  try { await self.registration.update(); } catch (e) { return false; }
  const w = self.registration.installing; if (w) await new Promise((res) => { const t = setTimeout(res, 20000); w.addEventListener('statechange', () => { if (w.state !== 'installing') { clearTimeout(t); res(); } }); });
  if (self.registration.waiting) { await tell('newer'); return true; } return false;
}
function fits(rel, plain, k) {
  const m = rel.match(/^data\/text\/([^/]+)\/([^/]+)\.json$/); if (!m) return true;
  try { const v = JSON.parse(dec.decode(k.files.get('data/books.json'))).volumes.find((x) => x.id === m[1]), s = v.sections.find((x) => x.id === m[2]); return JSON.parse(dec.decode(plain)).title === s.title; } catch (e) { return true; }
}

/* ---------------- saved on the device: a volume (text, and if wanted its pages), or the search index ---------------- */
const packs = new Map();                                             // what → { id, files, blob, at }
const packUrl = (what) => abs(`gate/p/${what}.bin`);
const packOf = (k, what) => (what === 'search' ? k.search : k.vols[what] && k.vols[what].t);
async function pack(what) {
  if (packs.has(what)) return packs.get(what);
  const p = (async () => {
    if (!(await caches.has(C_SAVED + what))) return null;
    const r = await (await caches.open(C_SAVED + what)).match(packUrl(what)); if (!r) return null;
    const blob = await r.blob(), n = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0), h = JSON.parse(dec.decode(await inflate(await blob.slice(4, 4 + n).arrayBuffer())));
    return { id: r.headers.get('X-Km-Id'), files: h.files, blob, at: 4 + n };
  })().catch(() => null);
  packs.set(what, p); p.then((v) => { if (!v) packs.delete(what); }); return p;
}
async function fromSaved(rel, id, k) {
  const m = rel.match(/^(?:data\/(?:text|words)|pages)\/([^/]+)\//), what = m ? m[1] : rel.startsWith('data/search/') ? 'search' : null; if (!what) return null;
  if (rel.startsWith('pages/')) { if (!(await caches.has(C_SAVED + what))) return null; const h = await (await caches.open(C_SAVED + what)).match(remote(rel) + '?i=' + id); return h ? h.arrayBuffer() : null; }
  const p = await pack(what), f = p && p.files[rel]; if (!f) return null;
  const buf = await p.blob.slice(p.at + f[0], p.at + f[0] + f[1]).arrayBuffer(); return !id || cid(buf) === id ? buf : null;
}
/** the text bundle of a volume, or the search index: fetched as one file, in place of the one of an earlier version */
async function savePack(what) {
  const k = await core(); const want = k && packOf(k, what); if (!want) throw new Error('unknown: ' + what);
  const c = await caches.open(C_SAVED + what), have = await c.match(packUrl(what)); if (have && have.headers.get('X-Km-Id') === want[0]) return true;
  const r = await bring(`gate/p/${what}.bin`, want[0]); await c.put(packUrl(what), r); packs.delete(what);
  if (what !== 'search') await list(what);
  return true;
}
/** one page image, sealed, into the saved volume; answers 204, 507 when the device is full */
async function saveImage(rel, vol) {
  try {
    const id = await idOf(rel); if (!id) return new Response(null, { status: 204 });
    const c = await caches.open(C_SAVED + vol), k = remote(rel) + '?i=' + id; if (await c.match(k)) return new Response(null, { status: 204 });
    let h = await (await caches.open(C_PAGES)).match(k), buf;
    if (h) buf = await h.arrayBuffer(); else { h = await fetch(remote(rel), { cache: 'no-cache' }); if (!h.ok) return say(h.status, 'missing'); buf = await h.arrayBuffer(); if (cid(buf) !== id) return say(409, 'other version'); }
    await c.put(k, new Response(buf)); return new Response(null, { status: 204 });
  } catch (e) { return e && e.name === 'QuotaExceededError' ? say(507, 'full') : say(503, 'offline'); }
}
const images = (vol, l) => { const a = []; for (const [s, t] of [[l.p, ''], [l.h, '.th']]) for (let p = 1; p * 8 <= s.length; p++) { const id = nth(s, p); if (id) { const rel = `pages/${vol}/${String(p).padStart(4, '0')}${t}.webp`; a.push([rel, remote(rel) + '?i=' + id]); } } return a; };
/** page images of a volume not yet saved; images of an earlier version are removed on the way */
async function missingImages(vol) {
  const l = await list(vol); if (!l) throw new Error('unknown: ' + vol); const c = await caches.open(C_SAVED + vol), all = images(vol, l), want = new Set(all.map((x) => x[1])), have = new Set();
  for (const r of await c.keys()) { if (want.has(r.url)) have.add(r.url); else if (/\/pages\//.test(r.url)) await c.delete(r); }
  return { total: all.length, missing: all.filter((x) => !have.has(x[1])).map((x) => x[0]) };
}
/** { search: {size, saved, current}, vols: { id: {text, pages, n, saved, current, images, total} } } */
async function savedState() {
  const k = await core(); if (!k) throw new Error('locked'); const names = new Set(await caches.keys()), out = { build: BUILD, vols: {} };
  const one = async (what) => { if (!names.has(C_SAVED + what)) return { saved: false }; const r = await (await caches.open(C_SAVED + what)).match(packUrl(what)); return { saved: !!r, current: !!r && r.headers.get('X-Km-Id') === packOf(k, what)[0] }; };
  out.search = { size: k.search[1], ...(await one('search')) };
  for (const [v, x] of Object.entries(k.vols)) {
    const o = { text: x.t[1], pages: x.p[1], n: x.p[0], ...(await one(v)) };
    if (o.saved) { const c = await caches.open(C_SAVED + v), l = await list(v, true).catch(() => null), have = new Set((await c.keys()).map((r) => r.url)); o.images = [...have].filter((u) => /\/pages\//.test(u)).length; if (l) { const a = images(v, l); o.total = a.length; o.images = a.filter((y) => have.has(y[1])).length; } }
    out.vols[v] = o;
  }
  return out;
}
