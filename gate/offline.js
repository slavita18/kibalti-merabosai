// Saving volumes on the device, for reading where there is no network. Published build only (loaded by gate.js).
//   <div data-offline="VOL">  one volume: a folded line with its size, saving, progress, deleting
//   <div data-offline="all">  everything that is saved, the search, and putting the site on the home screen
// The worker keeps the files (sw.js); they stay encrypted on the device like everything else.
const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('offline.css', import.meta.url).href + new URL(import.meta.url).search; document.head.append(css);
const ask = (msg, ms) => window.kmGate.worker(msg, ms).then((r) => { if (r && r.ok) return r.v; throw Object.assign(new Error((r && r.error) || 'no answer'), { full: r && r.full }); });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const mb = (n) => `${n < 10485760 ? Math.max(0.1, Math.round(n / 104857.6) / 10) : Math.round(n / 1048576)} מ"ב`;
const name = (id) => { const v = window.KM && window.KM.vol(id); return v ? v.name : id; };
const places = new Set();
let state = null, job = null;                                      // job: { what, done, total, stop }

async function refresh() { try { state = await ask({ type: 'saved-state' }, 20000); } catch (e) { state = null; } draw(); }
function draw() { for (const p of [...places]) { if (!p.node.isConnected) places.delete(p); else p.draw(); } }
function tellOnce(text) { const t = window.KM && window.KM.toast; if (t) t(text, { ms: 6000 }); }

async function room(bytes) { try { const e = await navigator.storage.estimate(); if (e && e.quota) return e.quota - e.usage > bytes * 1.05; } catch (e) { /* unknown: try */ } return true; }
async function images(vol, j) {
  const m = await ask({ type: 'saved-list', what: vol }, 30000); j.total = m.total; j.done = m.total - m.missing.length; draw();
  const q = m.missing.slice(); let bad = null, weak = 0;
  const one = async () => { while (q.length && !j.stop && !bad) { const rel = q.shift(); let r = null; try { r = await fetch(new URL('../' + rel, import.meta.url), { headers: { 'X-Km-Save': vol } }); } catch (e) { /* as no network */ }
    if (r && r.status === 204) { j.done++; weak = 0; if (j.done % 8 === 0 || !q.length) draw(); } else if (r && r.status === 507) bad = 'full'; else if (r && (r.status === 404 || r.status === 409)) bad = 'version'; else { q.push(rel); if (++weak > 12) bad = 'net'; else await new Promise((res) => setTimeout(res, 400 * weak)); } } };
  await Promise.all([1, 2, 3, 4, 5, 6].map(one)); if (bad) throw Object.assign(new Error(bad), { full: bad === 'full', net: bad === 'net' });
}
async function save(what, pages) {
  if (job) return; const s = what === 'search' ? state.search : state.vols[what];
  const size = (s.saved && s.current ? 0 : what === 'search' ? s.size : s.text) + (pages ? s.pages * (1 - (s.images || 0) / (s.total || 1)) : 0);
  if (!(await room(size))) { tellOnce(`אין די מקום פנוי במכשיר (צריך ${mb(size)}).`); return; }
  job = { what, done: 0, total: 0, stop: false }; window.kmGate.busy = true; draw();
  let lock = null; try { lock = await Promise.race([navigator.wakeLock.request('screen'), new Promise((r) => setTimeout(r, 1500))]); } catch (e) { /* the screen may go dark; saving can be continued */ }
  try {
    try { navigator.storage.persist().catch(() => {}); } catch (e) { /* optional; not awaited: Firefox answers only when the reader does */ }
    await ask({ type: 'saved-pack', what }, 600000); if (pages && !job.stop) await images(what, job);
    if (!job.stop) tellOnce(what === 'search' ? 'החיפוש נשמר במכשיר.' : `הכרך ${name(what)} נשמר במכשיר.`);
  } catch (e) { tellOnce(e.full ? 'המקום הפנוי במכשיר נגמר. מה שנשמר עד כאן נשאר.' : 'השמירה נפסקה, כנראה מפני החיבור לרשת. אפשר להמשיך מאותו מקום.'); }
  if (lock) lock.release().catch(() => {}); job = null; window.kmGate.busy = false; await refresh();
}
async function drop(what) { try { await ask({ type: 'saved-delete', what }, 30000); } catch (e) { tellOnce('לא ניתן היה למחוק. נסו שוב.'); } await refresh(); }

/* ---------- pieces ---------- */
const btn = (act, text, cls = '', what = '') => `<button type="button" class="btn ${cls}" data-act="${act}" data-what="${what}">${text}</button>`;
const bar = (j) => { const pc = j.total ? Math.floor(j.done / j.total * 100) : 0; return `<div class="off-run"><progress aria-label="התקדמות השמירה" ${j.total ? `max="100" value="${pc}"` : ''}></progress><span role="status">${j.total ? `נשמר ${pc}%` : 'מתחיל…'}</span>${btn('stop', 'להפסיק')}</div>`; };
const full = (s) => s.saved && s.total && s.images >= s.total;
function tellState(id, s) {
  if (!s.saved) return 'לא שמור';
  if (full(s)) return `הטקסט והעמודים שמורים, ${mb(s.text + s.pages)}`;
  if (s.images) return `הטקסט שמור, ומן העמודים נשמרו ${Math.floor(s.images / s.total * 100)}%`;
  return `הטקסט שמור, ${mb(s.text)}`;
}
function actions(id, s, sure) {
  if (sure) return `<span class="off-sure">למחוק מן המכשיר?</span>${btn('yes', 'כן, למחוק', '', id)}${btn('no', 'לא')}`;
  let h = ''; const rest = s.pages * (1 - (s.images || 0) / (s.total || 1));
  if (!s.saved) h = btn('text', `הטקסט בלבד, ${mb(s.text)}`, '', id) + btn('pages', `הטקסט והעמודים, ${mb(s.text + s.pages)}`, '', id);
  else { if (!s.current) h += btn(s.images ? 'pages' : 'text', 'לעדכן לנוסח המתוקן', '', id); else if (!full(s)) h += btn('pages', `${s.images ? 'להמשיך בשמירת העמודים' : 'להוסיף את העמודים'}, ${mb(rest)}`, '', id); h += btn('ask', 'למחוק', 'btn-quiet', id); }
  return h;
}

export function mount(node) {
  const what = node.dataset.offline, p = { node, sure: null, open: new Set() }; places.add(p); node.classList.add('off');
  p.draw = () => {
    const a = document.activeElement, had = node.contains(a) ? a.dataset.act || a.tagName : null, open = node.querySelector('details') && node.querySelector('details').open;
    for (const d of node.querySelectorAll('details[data-row]')) p.open[d.open ? 'add' : 'delete'](d.dataset.row);
    const inRow = had && a.closest('[data-row]') ? a.closest('[data-row]').dataset.row : null;
    node.innerHTML = state ? (what === 'all' ? drawAll(p) : drawOne(p, what, open)) : '';
    if (had) { const f = [...((inRow && node.querySelector(`[data-row="${inRow}"]`)) || node).querySelectorAll('button,summary')].find((x) => x.dataset.act === had || x.tagName === had) || (p.sure && node.querySelector('[data-act="no"]')) || node.querySelector('button,summary'); if (f) f.focus({ preventScroll: true }); }
  };
  node.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return; const w = b.dataset.what || what, act = b.dataset.act;
    if (act === 'text') save(w, false); if (act === 'pages') save(w, true);
    if (act === 'stop' && job) { job.stop = true; b.disabled = true; }
    if (act === 'ask') { p.sure = w; p.draw(); } if (act === 'no') { p.sure = null; p.draw(); } if (act === 'yes') { p.sure = null; drop(w); }
    if (act === 'install' && window.kmInstall) window.kmInstall().then(() => p.draw());
  });
  if (state) p.draw(); refresh();
}
function drawOne(p, id, open) {
  const s = state.vols[id]; if (!s) return ''; const running = job && job.what === id, search = state.search;
  return `<details${open || running ? ' open' : ''}><summary>${s.saved ? 'הכרך שמור במכשיר, לקריאה גם בלי רשת' : 'לשמור את הכרך במכשיר, לקריאה גם בלי רשת'}</summary>
    <div class="off-body"><p>${s.saved ? esc(tellState(id, s)) + '.' : 'הספרים השמורים נפתחים גם בדרך ובכל מקום שאין בו חיבור. אפשר למחוק אותם בכל עת.'}</p>
    ${running ? bar(job) : `<div class="off-acts">${job ? '<span>שמירה אחרת עדיין נמשכת.</span>' : actions(id, s, p.sure === id)}</div>`}
    ${s.saved && !search.saved && !job ? `<p class="off-more">גם החיפוש יכול לפעול בלי רשת: ${btn('text', `לשמור את החיפוש, ${mb(search.size)}`, 'btn-quiet', 'search')}</p>` : ''}</div></details>`;
}
function drawAll(p) {
  // one folded line for each, so that the page stays quiet: name, state; inside: the choices
  const row = (id, title, s, st, acts) => { const run = job && job.what === id; return `<li><details data-row="${id}"${run || p.open.has(id) ? ' open' : ''}><summary><b>${esc(title)}</b><span class="off-st">${esc(st)}</span></summary><div class="off-body">${run ? bar(job) : `<div class="off-acts">${job ? '<span>שמירה אחרת עדיין נמשכת.</span>' : acts}</div>`}</div></details></li>`; };
  const q = state.search, sum = Object.values(state.vols).reduce((n, s) => n + (s.saved ? s.text + s.pages * ((s.images || 0) / (s.total || 1)) : 0), 0) + (q.saved ? q.size : 0);
  const alone = matchMedia('(display-mode: standalone)').matches || navigator.standalone, ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const ids = ((window.KM && window.KM.books) || []).map((v) => v.id).filter((id) => state.vols[id]);
  return `<p>כרך שנשמר במכשיר נפתח גם במקום שאין בו חיבור לרשת. ${sum ? `שמורים עכשיו ${mb(sum)}.` : ''}</p>
    <ul class="off-list">${ids.map((id) => { const s = state.vols[id]; return row(id, name(id), s, tellState(id, s), actions(id, s, p.sure === id)); }).join('')}
    ${row('search', 'החיפוש בכל הכרכים', q, q.saved ? `שמור, ${mb(q.size)}` : 'לא שמור', p.sure === 'search' ? actions('search', {}, true) : q.saved ? (q.current ? '' : btn('text', 'לעדכן', '', 'search')) + btn('ask', 'למחוק', 'btn-quiet', 'search') : btn('text', `לשמור, ${mb(q.size)}`, '', 'search'))}</ul>
    ${alone ? '' : window.kmInstall ? `<p class="off-inst">${btn('install', 'להניח את האתר במסך הבית')}</p>` : ios ? '<p class="off-inst">להניח את האתר במסך הבית: בספארי לוחצים על סמל השיתוף ובוחרים "הוספה למסך הבית". בפתיחה הראשונה משם מקישים שוב את הקוד.</p>' : ''}`;
}
addEventListener('km-install', draw);
