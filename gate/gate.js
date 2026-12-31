// Entry gate of the published build. The book data in this repository is encrypted; the code opens it on this device.
// Nothing here knows the code: a wrong one simply fails to decrypt gate/check.bin.
const CFG = {"salt": "RppURHhIQS+3dIjp5haw4Q==", "iter": 600000, "build": "395c5f630205"};      // { salt, iter, build } written by scripts/publish/build.py
const here = new URL('./', import.meta.url), root = new URL('../', import.meta.url);
const enc = new TextEncoder();
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function idb() { return new Promise((res, rej) => { const r = indexedDB.open('km-gate', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbDo(mode, fn) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('kv', mode); const q = fn(tx.objectStore('kv')); tx.oncomplete = () => { db.close(); res(q.result); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); }; }); }
const loadKey = async () => { try { return await idbDo('readonly', (s) => s.get('key')); } catch (e) { return null; } };
const saveKey = (k) => idbDo('readwrite', (s) => s.put(k, 'key'));
const dropKey = async () => { try { await idbDo('readwrite', (s) => s.delete('key')); } catch (e) { /* nothing stored */ } };

async function derive(code) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(CFG.salt), iterations: CFG.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
/** true: key opens the check file · false: it does not · null: could not fetch it (offline) */
async function verify(key) {
  let buf; try { const r = await fetch(new URL('check.bin', here), { cache: 'no-store' }); if (!r.ok) return null; buf = await r.arrayBuffer(); } catch (e) { return null; }
  try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: enc.encode('gate/check.bin') }, key, buf.slice(12)); return true; } catch (e) { return false; }
}

const MARK = `<div class="gate-mark"><span>עריכה · עיצוב · הדפסה</span><span class="chip"><img src="${new URL('assets/slavita-he.png', root).href}" width="564" height="199" alt="סלאוויטא, Slavita Publishing"></span></div>`;
function screen(inner) {
  document.body.classList.add('gate-on');
  let g = document.getElementById('km-gate'); if (!g) { g = document.createElement('div'); g.id = 'km-gate'; g.className = 'gate leather'; document.body.append(g); }
  g.innerHTML = inner; return g;
}
function plain(text) { screen(`<div class="gate-card"><div class="gate-arch"><h1 class="gate-title">קבלתי מרבותי</h1></div><p class="gate-plain" role="alert">${text}</p>${MARK}</div>`); }

function ask(note) {
  const g = screen(`<form class="gate-card" id="gate-form" novalidate>
      <div class="gate-arch"><h1 class="gate-title">קבלתי מרבותי</h1></div>
      <label for="gate-code">קוד הכניסה</label>
      <input class="gate-code plate" id="gate-code" name="code" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="······" aria-describedby="gate-msg" required>
      <button class="gate-go" type="submit" id="gate-go">כניסה</button>
      <p class="gate-msg" id="gate-msg" role="status" aria-live="assertive">${note || 'מקישים את הקוד פעם אחת, והמכשיר יזכור אותו.'}</p>
      ${MARK}
    </form>`);
  const form = g.querySelector('form'), input = g.querySelector('input'), go = g.querySelector('button'), msg = g.querySelector('#gate-msg');
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
  input.addEventListener('input', () => { const d = input.value.replace(/\D/g, ''); if (d !== input.value) input.value = d; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const code = input.value.trim();
    if (!code) { say('נא להקיש את הקוד.', true); input.focus(); return; }
    go.disabled = true; say('בודק…');
    try {
      const key = await derive(code); const ok = await verify(key);
      if (ok === true) { try { await saveKey(key); } catch (err) { say('הדפדפן אינו מאפשר לשמור את הקוד במכשיר (אולי מצב גלישה פרטית). אפשר לנסות בחלון רגיל.', true); go.disabled = false; return; } say('נפתח…'); await start(); return; }
      if (ok === null) say('אין חיבור לרשת כרגע. נסו שוב בעוד רגע.', true);
      else { say('הקוד אינו נכון. נסו שוב.', true); input.value = ''; }
    } catch (err) { say('אירעה תקלה בבדיקת הקוד. נסו שוב.', true); }
    go.disabled = false; input.focus();
  });
  input.focus();
}

/** the service worker decrypts data/, pages/, pdf/ and js/; the app starts only once it controls this page */
async function start() {
  const reg = await navigator.serviceWorker.register(new URL('sw.js', root), { scope: root.pathname, updateViaCache: 'none' });
  reg.update().catch(() => {});
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    const got = new Promise((res) => navigator.serviceWorker.addEventListener('controllerchange', () => res(true), { once: true }));
    const sw = reg.active || (await navigator.serviceWorker.ready).active; if (sw) sw.postMessage({ type: 'claim' });
    const ok = await Promise.race([got, new Promise((res) => setTimeout(() => res(false), 4000))]);
    if (!ok && !navigator.serviceWorker.controller) {
      // a forced reload leaves the page without its worker; one ordinary reload brings it back
      let tried = false; try { tried = sessionStorage.getItem('km-reload') === '1'; sessionStorage.setItem('km-reload', '1'); } catch (e) { tried = true; }
      if (!tried) { location.reload(); return; }
      plain('לא ניתן היה להפעיל את האתר בדפדפן הזה. נסו לרענן את הדף, או לפתוח אותו בדפדפן אחר.'); return;
    }
  }
  try { sessionStorage.removeItem('km-reload'); } catch (e) { /* ignore */ }
  window.kmGate = { build: CFG.build, logout };
  const g = document.getElementById('km-gate'); if (g) g.remove(); document.body.classList.remove('gate-on');
  await import(new URL('js/app.js', root).href);
  // what was loaded before the worker took control (this document, styles, fonts) is fetched once more through it,
  // so the next visit opens even with no network
  setTimeout(() => {
    const seen = new Set([location.href.split('#')[0], root.href]);
    for (const e of performance.getEntriesByType('resource')) if (e.name.startsWith(root.href) && !/\/(data|pages|pdf|js)\//.test(e.name.slice(root.href.length - 1))) seen.add(e.name);
    for (const u of seen) fetch(u).catch(() => {});
  }, 1500);
}

// Saving a book: the browser's own download does not pass through the service worker, so links to pdf/ are fetched
// here (decrypted on the way) and handed over as a file.
document.addEventListener('click', async (e) => {
  const a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a || e.defaultPrevented || !window.kmGate) return;
  const url = new URL(a.href, location.href); if (url.origin !== location.origin || !url.pathname.startsWith(root.pathname)) return;
  const rel = url.pathname.slice(root.pathname.length); if (!rel.startsWith('pdf/') || a.dataset.kmBusy) return;
  e.preventDefault();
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
  await dropKey();
  try { const c = navigator.serviceWorker.controller; if (c) { const done = new Promise((res) => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); c.postMessage({ type: 'forget' }, [ch.port2]); setTimeout(res, 1500); }); await done; } } catch (e) { /* ignore */ }
  location.hash = '#/'; location.reload();
}

(async () => {
  if (!('serviceWorker' in navigator) || !window.crypto || !crypto.subtle || !window.indexedDB) {
    plain('הדפדפן הזה אינו יכול לפתוח את האתר (חסרה בו תמיכה הדרושה לפענוח הספרים). נא לפתוח את הקישור בדפדפן כרום, ספארי, אדג׳ או פיירפוקס מעודכן, ולא בחלון פנימי של יישומון אחר.'); return;
  }
  const key = await loadKey();
  if (key) { const ok = await verify(key); if (ok !== false) { await start(); return; } await dropKey(); ask('הקוד שנשמר במכשיר אינו פותח עוד את האתר. נא להקיש את הקוד העדכני.'); return; }
  ask();
})().catch((e) => { console.error(e); plain('אירעה תקלה בפתיחת האתר. נסו לרענן את הדף.'); });
