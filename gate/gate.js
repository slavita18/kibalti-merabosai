// Entry gate of the published build. The book data in this repository is encrypted; the code opens it on this device.
// Nothing here knows the code: a wrong one simply fails to open the few sealed bytes of CFG.check.
const CFG = {"salt": "RppURHhIQS+3dIjp5haw4Q==", "iter": 600000, "build": "c80d97357c97", "check": "51SpIKldkU4ysMf0ty2XWVRAQfDammQahJb0vL19T1mKQJ8="};      // { salt, iter, build, check } written by scripts/publish/build.py
const here = new URL('./', import.meta.url), root = new URL('../', import.meta.url);
const enc = new TextEncoder();
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// some iOS versions never answer the first indexedDB.open of a page: give up after a moment instead of hanging
function idb() { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('indexedDB timeout')), 4000); const r = indexedDB.open('km-gate', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { clearTimeout(t); res(r.result); }; r.onerror = r.onblocked = () => { clearTimeout(t); rej(r.error); }; }); }
async function idbDo(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('kv', mode); const q = fn(tx.objectStore('kv')); tx.oncomplete = () => { db.close(); res(q.result); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); }; }); }
const AES = { name: 'AES-GCM', length: 256 };
// stored either as a CryptoKey, or (where the browser cannot store one) as its 32 raw bytes
const loadKey = async () => { try { const v = await idbDo('readonly', (s) => s.get('key')); if (!v) return null; return v instanceof CryptoKey ? v : crypto.subtle.importKey('raw', v, AES, false, ['decrypt']); } catch (e) { return null; } };
const saveKey = (k) => idbDo('readwrite', (s) => s.put(k, 'key'));
const dropKey = async () => { try { await idbDo('readwrite', (s) => s.delete('key')); } catch (e) { /* nothing stored */ } };

const kdf = () => ({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(CFG.salt), iterations: CFG.iter });
async function derive(code) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(kdf(), base, AES, false, ['decrypt']);
}
/** keep the key on the device; where a CryptoKey cannot be stored, its bytes are stored instead */
async function remember(key, code) {
  try { await saveKey(key); const back = await idbDo('readonly', (s) => s.get('key')); if (back instanceof CryptoKey) return; } catch (e) { /* try the bytes */ }
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  await saveKey(await crypto.subtle.deriveBits(kdf(), base, 256));
}
/** does the key open this site? needs no network */
async function verify(key) {
  const buf = b64(CFG.check);
  try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: enc.encode('gate/check') }, key, buf.slice(12)); return true; } catch (e) { return false; }
}

const MARK = `<div class="gate-mark"><span>עריכה · עיצוב · הדפסה</span><span class="chip"><img src="${new URL('assets/slavita-he.png', root).href}" width="564" height="199" alt="סלאוויטא, Slavita Publishing"></span></div>`;
function screen(inner) {
  document.body.classList.add('gate-on');
  let g = document.getElementById('km-gate'); if (!g) { g = document.createElement('div'); g.id = 'km-gate'; g.className = 'gate leather'; document.body.append(g); }
  g.innerHTML = inner; return g;
}
function plain(text, extra = '') { return screen(`<div class="gate-card"><div class="gate-arch"><h1 class="gate-title">קבלתי מרבותי</h1></div><p class="gate-plain" role="alert">${text}</p>${extra}${MARK}</div>`); }
/** opened inside another app (WhatsApp, Instagram and the like on an iPhone): tell how to get to the real browser */
function unsupported() {
  const g = plain('כדי לפתוח את הספרים צריך את הדפדפן הרגיל של המכשיר (ספארי או כרום). החלון הזה, שנפתח מתוך יישומון אחר, אינו מספיק.',
    `<p class="gate-how">לוחצים על שלוש הנקודות או על סמל השיתוף שבפינת המסך, ובוחרים "פתח בדפדפן" או "פתח בספארי".</p>
     <button class="gate-go" type="button" id="gate-copy">העתקת הקישור</button>
     <p class="gate-msg" id="gate-msg" role="status" aria-live="polite">אפשר גם להעתיק את הקישור ולהדביק אותו בדפדפן.</p>
     <p class="gate-link" dir="ltr">${location.href.replace(/[<>&"]/g, '')}</p>`);
  g.querySelector('#gate-copy').addEventListener('click', async () => {
    let ok = false; const url = location.href;
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(url); ok = true; } } catch (e) { ok = false; }
    if (!ok) { const ta = document.createElement('textarea'); ta.value = url; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.append(ta); ta.select(); ta.setSelectionRange(0, url.length); try { ok = document.execCommand('copy'); } catch (e) { ok = false; } ta.remove(); }
    g.querySelector('#gate-msg').textContent = ok ? 'הקישור הועתק. עכשיו פותחים את הדפדפן ומדביקים אותו בשורת הכתובת.' : 'לא ניתן היה להעתיק. אפשר לסמן את הקישור שלמטה ולהעתיק אותו ביד.';
  });
}

function ask(note) {
  const g = screen(`<form class="gate-card" id="gate-form" novalidate>
      <div class="gate-arch"><h1 class="gate-title">קבלתי מרבותי</h1></div>
      <label for="gate-code">קוד הכניסה</label>
      <input class="gate-code plate" id="gate-code" name="code" type="text" inputmode="numeric" pattern="[0-9]*" enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="······" aria-describedby="gate-msg" required>
      <button class="gate-go" type="submit" id="gate-go">כניסה</button>
      <p class="gate-msg" id="gate-msg" role="status" aria-live="assertive">${note || 'מקישים את הקוד פעם אחת, והמכשיר יזכור אותו.'}</p>
      ${MARK}
    </form>`);
  const form = g.querySelector('form'), input = g.querySelector('input'), go = g.querySelector('button'), msg = g.querySelector('#gate-msg');
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
  // digits of any kind are accepted (a pasted code with spaces, the digits of an Arabic or Persian keyboard)
  const clean = (t) => t.replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, (c) => String((c.charCodeAt(0) & 15) % 10)).replace(/\D/g, '');
  let busy = false, quiet = 0, tried = '';
  async function enter(key, code) {
    busy = true; go.disabled = true; say('נפתח…');
    try { await remember(key, code); } catch (err) { say('הדפדפן אינו מאפשר לשמור את הקוד במכשיר (אולי מצב גלישה פרטית). אפשר לנסות בחלון רגיל.', true); busy = false; go.disabled = false; return; }
    try { await start(); } catch (err) { console.error(err); busy = false; go.disabled = false; say(navigator.onLine === false ? 'אין חיבור לרשת כרגע. נסו שוב בעוד רגע.' : 'לא ניתן היה להביא את הספרים. בדקו את החיבור לרשת ונסו שוב.', true); }
  }
  input.addEventListener('input', () => {
    const d = clean(input.value); if (d !== input.value) input.value = d;
    if (msg.classList.contains('bad')) say('');
    // the right code opens by itself, without looking for the button; a wrong one is only told after the button
    clearTimeout(quiet); if (d.length >= 4 && d !== tried) quiet = setTimeout(async () => { tried = d; try { const key = await derive(d); if (!busy && input.value === d && await verify(key) && !busy) await enter(key, d); } catch (e) { /* the button will tell */ } }, 220);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy) return; clearTimeout(quiet); const code = clean(input.value);
    if (!code) { say('נא להקיש את הקוד.', true); input.focus(); return; }
    busy = true; go.disabled = true; say('בודק…');
    try {
      const key = await derive(code);
      if (await verify(key)) { await enter(key, code); return; }
      say('הקוד אינו נכון. נסו שוב.', true); input.value = ''; tried = '';
    } catch (err) { say('אירעה תקלה בבדיקת הקוד. נסו שוב.', true); }
    busy = false; go.disabled = false; input.focus();
  });
  input.focus();
}

/* ---------------- the service worker, and changing from one version to the next ---------------- */
// Registered at once, while the code is being typed: by the time the code is in, the site is already on the device.
let regP = null;
const register = () => (regP ||= navigator.serviceWorker.register(new URL('sw.js', root), { scope: root.pathname, updateViaCache: 'none' }).catch((e) => { regP = null; throw e; }));
/** a question to a worker; null when it does not answer (the first edition of the worker knows no questions) */
function askWorker(w, msg, ms = 6000) { return new Promise((res) => { const ch = new MessageChannel(), t = setTimeout(() => res(null), ms); ch.port1.onmessage = (e) => { clearTimeout(t); res(e.data); }; try { w.postMessage(msg, [ch.port2]); } catch (e) { clearTimeout(t); res(null); } }); }
const changed = (ms) => new Promise((res) => { const t = setTimeout(() => res(false), ms); navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); res(true); }, { once: true }); });
/** reload, but never round and round */
function reloadOnce(why) { let n = 9; try { const o = JSON.parse(sessionStorage.getItem('km-reload') || '{}'); n = Date.now() - (o.t || 0) < 30000 ? (o.n || 0) + 1 : 1; sessionStorage.setItem('km-reload', JSON.stringify({ n, t: Date.now(), why })); } catch (e) { /* no memory: do not risk a loop */ } if (n > 2) return false; location.reload(); return true; }
const never = () => new Promise(() => {});

/** the first installation may fail on a weak line: say so, instead of waiting for ever */
async function active(again) {
  const reg = await register(); if (reg.active) return reg; const w = reg.installing || reg.waiting;
  if (!w) { regP = null; if (again) throw new Error('no worker'); return active(true); }              // it failed before anybody looked: once more
  return new Promise((res, rej) => { const look = () => { if (w.state === 'activated' || reg.active) res(reg); else if (w.state === 'redundant') { regP = null; rej(new Error('the site could not be fetched')); } }; w.addEventListener('statechange', look); look(); });
}

async function start() {
  const reg = await active(), sw = navigator.serviceWorker;
  // a newer version is waiting: no book is open in this tab yet, so this is the moment
  if (reg.waiting) { const c = changed(5000); going = true; reg.waiting.postMessage({ type: 'activate' }); await c; if (reloadOnce('waiting')) await never(); going = false; }
  if (!sw.controller) {
    const got = changed(4000); const w = reg.active; if (w) w.postMessage({ type: 'claim' });
    if (!(await got) && !sw.controller) {
      // a forced reload leaves the page without its worker; one ordinary reload brings it back
      if (reloadOnce('no worker')) await never();
      plain('לא ניתן היה להפעיל את האתר בדפדפן הזה. נסו לרענן את הדף, או לפתוח אותו בדפדפן אחר.'); return;
    }
  }
  let h = await askWorker(sw.controller, { type: 'hello' });
  if (!h || h.build !== CFG.build) {
    // this page and the worker are of two versions: bring the worker up to the page
    await reg.update().catch(() => {}); const w = reg.installing || reg.waiting;
    if (w) { const c = changed(25000); if (w.state === 'installed') w.postMessage({ type: 'activate' }); else w.addEventListener('statechange', () => { if (w.state === 'installed') w.postMessage({ type: 'activate' }); }); going = true; await c; going = false; h = await askWorker(sw.controller, { type: 'hello' }); }
    if (h && h.build !== CFG.build && reloadOnce('two versions')) await never();
  }
  if (h && h.open === false) { await dropKey(); ask('הקוד שנשמר במכשיר אינו פותח עוד את האתר. נא להקיש את הקוד העדכני.'); return; }
  if (h && h.open === null && !(await fetch(new URL('data/books.json', root)).then((r) => r.ok, () => false))) throw new Error('the books cannot be fetched');
  window.kmGate = { build: CFG.build, logout, worker: (msg, ms) => askWorker(sw.controller, msg, ms), busy: false };
  // Firefox asks the reader a question for this, so there it waits until a volume is saved (offline.js)
  try { if (navigator.storage && navigator.storage.persist && !/Firefox/.test(navigator.userAgent)) navigator.storage.persist().catch(() => {}); } catch (e) { /* optional */ }
  follow(reg);
  const g = document.getElementById('km-gate'); if (g) g.remove(); document.body.classList.remove('gate-on');
  await import(new URL('js/app.js', root).href);
  putBack(); offlineParts(); setTimeout(() => sw.controller && sw.controller.postMessage({ type: 'later' }), 4000);
}

/* A new version is brought in the background and takes over when nobody is disturbed: when the tab goes out of sight, or at the
   next step to another page of the site. Never under the eyes of a reader, and never over something half written. */
let going = false, leaving = false;
function follow(reg) {
  const sw = navigator.serviceWorker; let touched = false, other = false, lastLook = Date.now();
  for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(t, () => { touched = true; }, { once: true, passive: true, capture: true });
  const writing = () => { const a = document.activeElement; return window.kmGate.busy || [...document.querySelectorAll('textarea')].some((t) => t.value !== t.defaultValue) || !!(a && a.isContentEditable); };
  const due = () => other || !!reg.waiting;
  function change() {
    if (going || leaving) return; going = true;
    try { sessionStorage.setItem('km-place', JSON.stringify({ h: location.hash, y: scrollY, t: Date.now() })); } catch (e) { /* ignore */ }
    const go = () => { if (!reloadOnce('new version')) { going = false; other = false; } };
    if (reg.waiting) { changed(4000).then(go); reg.waiting.postMessage({ type: 'activate' }); } else go();
  }
  const ready = () => { if (document.hidden ? !writing() : !touched && performance.now() < 6000) change(); };
  const look = (w) => { if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) ready(); }); };
  look(reg.installing); reg.addEventListener('updatefound', () => look(reg.installing)); reg.update().catch(() => {});
  sw.addEventListener('controllerchange', () => { if (going) return; other = true; if (document.hidden) ready(); });       // another tab changed over
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (due() && !writing()) change(); } else if (Date.now() - lastLook > 3600e3) { lastLook = Date.now(); reg.update().catch(() => {}); }
  });
  addEventListener('hashchange', (e) => { if (due() && !writing()) { e.stopImmediatePropagation(); change(); } });             // before the site's own listener
  sw.addEventListener('message', (e) => {
    const t = e.data && e.data.type; if (leaving) return;
    if (t === 'newer') change();
    // the browser may clear a site's storage after weeks without a visit; if the key is gone mid-visit, ask for the code again
    if (t === 'locked') { let last = 0; try { last = +sessionStorage.getItem('km-locked') || 0; sessionStorage.setItem('km-locked', String(Date.now())); } catch (err) { /* ignore */ } if (Date.now() - last > 30000) location.reload(); }
  });
}
/** after changing over: the same place on the page */
function putBack() {
  let o = null; try { o = JSON.parse(sessionStorage.getItem('km-place')); sessionStorage.removeItem('km-place'); } catch (e) { /* ignore */ }
  if (!o || o.h !== location.hash || !(o.y > 0) || Date.now() - o.t > 60000) return;
  let stop = false, n = 0; for (const t of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(t, () => { stop = true; }, { once: true, passive: true });
  const step = () => { if (stop || n++ > 25) return; if (document.documentElement.scrollHeight - innerHeight >= o.y && Math.abs(scrollY - o.y) > 2) scrollTo(0, o.y); setTimeout(step, 120); }; step();
}
/** saving volumes on the device: loaded when a page offers a place for it, <div data-offline="VOL"> or <div data-offline="all"> */
let offP = null;
function offlineParts() {
  const find = () => { for (const n of document.querySelectorAll('[data-offline]:not([data-offline-on])')) { n.dataset.offlineOn = ''; (offP ||= import(new URL('offline.js?v=' + CFG.build, here).href)).then((m) => m.mount(n), () => { offP = null; delete n.dataset.offlineOn; }); } };
  new MutationObserver(find).observe(document.getElementById('app') || document.body, { childList: true, subtree: true }); find();
}
let installer = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; window.kmInstall = async () => { if (!installer) return false; const i = installer; installer = null; window.kmInstall = null; i.prompt(); const c = await i.userChoice; return c && c.outcome === 'accepted'; }; dispatchEvent(new Event('km-install')); });

// Saving a book: the browser's own download does not pass through the service worker, so links to pdf/ are fetched
// here (decrypted on the way) and handed over as a file.
document.addEventListener('click', async (e) => {
  const a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a || e.defaultPrevented || !window.kmGate) return;
  const url = new URL(a.href, location.href); if (url.origin !== location.origin || !url.pathname.startsWith(root.pathname)) return;
  const rel = url.pathname.slice(root.pathname.length); if (!rel.startsWith('pdf/') || a.dataset.kmBusy) return;
  e.preventDefault();
  // iPhone / iPad: a file saved from memory often cannot be kept; the book opens in its own tab (decrypted by the
  // service worker) and is saved from there with the share button
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) { const w = window.open(url.href, '_blank'); if (!w) location.href = url.href; return; }
  const say = (t) => { try { window.KM && window.KM.toast && window.KM.toast(t); } catch (err) { /* no toast */ } };
  const tab = !a.hasAttribute('download') ? window.open('', a.target || '_blank') : null;
  a.dataset.kmBusy = '1'; a.setAttribute('aria-busy', 'true'); say('הקובץ מוכן בעוד רגע…');
  try {
    const r = await fetch(url.href); if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob(), obj = URL.createObjectURL(blob);
    if (tab) tab.location.href = obj;
    else { const t = document.createElement('a'); t.href = obj; t.download = a.getAttribute('download') || rel.slice(4); document.body.append(t); t.click(); t.remove(); }
    setTimeout(() => URL.revokeObjectURL(obj), 120000);
  } catch (err) { if (tab) tab.close(); say('לא ניתן היה להוריד את הקובץ. נסו שוב.'); }
  delete a.dataset.kmBusy; a.removeAttribute('aria-busy');
}, true);

async function logout() {
  leaving = true; await dropKey();
  try { const c = navigator.serviceWorker.controller; if (c) { const done = new Promise((res) => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); c.postMessage({ type: 'forget' }, [ch.port2]); setTimeout(res, 1500); }); await done; } } catch (e) { /* ignore */ }
  location.hash = '#/'; location.reload();
}

(async () => {
  if (!navigator.serviceWorker || !window.crypto || !crypto.subtle || !window.indexedDB) { unsupported(); return; }
  register().catch(() => {});                        // tried again, and told, in start()
  const key = await loadKey();
  if (key) { if (await verify(key)) { await start(); return; } await dropKey(); ask('הקוד שנשמר במכשיר אינו פותח עוד את האתר. נא להקיש את הקוד העדכני.'); return; }
  ask();
})().catch((e) => {
  console.error(e);
  const g = plain(navigator.onLine === false ? 'אין חיבור לרשת, והאתר עוד לא נשמר במכשיר הזה. נסו שוב כשיהיה חיבור.' : 'אירעה תקלה בפתיחת האתר. נסו לרענן את הדף.', '<button class="gate-go" type="button" id="gate-again">לנסות שוב</button>');
  g.querySelector('#gate-again').onclick = () => location.reload();
});
