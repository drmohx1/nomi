// app.js — UI. One number owns each screen. Data and OCR stay on the device.
import * as S from './store.js?v=68';
import * as C from './coach.js?v=68';
import * as CF from './coachfile.js?v=68';
import * as H from './huawei.js?v=68';
import * as O from './ocr.js?v=68';
import { extractHypnogram, compareTotals } from './hypshot.js?v=68';
import * as N from './notify.js?v=68';
import * as P from './push.js?v=68';
import { makeZip } from './zip.js?v=68';
import { lineChart, nightsSeries, chartCaption } from './chart.js?v=68';
import { hypnogram, stageBlock, totalsOf, axisMarks } from './hypno.js?v=68';
import { shape, shapeMarks, stageRows, legend } from './stagechart.js?v=68';
import { scoreNight, scoreExplanation } from './score.js?v=68';
import { awards, awardsBlock } from './awards.js?v=68';
import * as Cloud from './cloud.js?v=68';
import * as IL from './importlink.js?v=68';

let state = S.load();
// what the last cloud read actually did: shown in الإعدادات so the screen never
// leaves him guessing whether it is on cloud data or local data
let syncState = { status: 'idle', nights: null, at: null, error: null };

// sync: pull once after sign-in, merge into what is on this device, then stay live
async function cloudSync(cb) {
  if (!Cloud.enabled()) return;
  const u = Cloud.currentUser();
  if (!u) return;
  try {
    const remote = await Cloud.pull();
    syncState = { status: 'ok', nights: remote ? Object.keys(remote.nights || {}).length : 0, at: new Date(), error: null };
    if (remote) {
      const merged = Cloud.mergeStates(state, remote);
      if (JSON.stringify(merged) !== JSON.stringify(state)) { state = merged; S.save(state); }
    }
    await Cloud.push(state);
    Cloud.subscribe((doc) => {
      const m = Cloud.mergeStates(state, doc);
      if (JSON.stringify(m) === JSON.stringify(state)) return;
      state = m;
      S.save(state);
      if (typeof cb === 'function') cb();
    });
  } catch (e) {
    syncState = { status: 'error', nights: null, at: new Date(), error: (e && e.code) || (e && e.message) || 'خطأ' };
    /* offline: the device keeps working */ }
}
// nights.json ships with the app and is merged on every load: a night already on the
// device is kept unless the incoming one is explicitly newer, and nothing is deleted.
const NIGHTS_URL = () => `./nights.json?t=${Date.now()}`;
async function loadRepoNights() {
  try {
    const r = await fetch(NIGHTS_URL(), { cache: 'no-store' });
    if (!r.ok) return 0;
    const doc = await r.json();
    const incoming = (doc && doc.nights) || {};
    const stamp = (n) => (n && (n.savedAt || n.updatedAt) ? new Date(n.savedAt || n.updatedAt).getTime() : 0);
    let changed = 0;
    for (const key of Object.keys(incoming)) {
      const next = incoming[key];
      if (!next || !next.bedAt || !next.wakeAt) continue;
      const cur = state.nights[key];
      if (!cur) { state.nights[key] = { ...next, key }; changed++; continue; }
      if (stamp(next) > stamp(cur)) { state.nights[key] = { ...cur, ...next, key }; changed++; }
    }
    if (changed) S.save(state);
    return changed;
  } catch (e) { return 0; }
}

// a night can arrive as a link. Nothing happens to the device or the cloud until
// he is signed in; then the nights merge, upload, and the fragment leaves the URL.
async function applyImportLink() {
  if (!pendingImport) return;
  if (!Cloud.currentUser()) return;
  const payload = pendingImport;
  const added = IL.mergeNights(state, payload.nights);
  state.settings = { ...(state.settings || {}), importLinkDone: true };
  S.save(state);
  try { await Cloud.push(state); } catch (e) { /* the device keeps it either way */ }
  IL.stripHash();
  forgetPending();
  render();
  flash(added ? `انضافت ${S.nightsWord(added)}` : 'الليالي موجودة عندك أصلاً');
}

// a payload that arrives while he is signed out must survive the page reload that
// the redirect sign-in causes, so it is kept on the device until it is applied
const PENDING_KEY = 'nomi.pendingImport.v1';
function rememberPending(p) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch (e) { /* storage full: the session copy still works */ }
  pendingImport = p;
}
function forgetPending() {
  try { localStorage.removeItem(PENDING_KEY); } catch (e) { /* nothing to clear */ }
  pendingImport = null;
}

IL.payloadFromHash().then((p) => {
  if (p) rememberPending(p);
  else {
    try { const kept = localStorage.getItem(PENDING_KEY); if (kept) pendingImport = JSON.parse(kept); } catch (e) { pendingImport = null; }
  }
  if (!pendingImport) return;
  if (Cloud.currentUser()) applyImportLink();
  else { view = 'settings'; render(); }
});

// ask the browser for a new worker on every open, so an installed app stops serving
// an old bundle after a deploy
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistration().then((r) => { if (r) r.update().catch(() => {}); }).catch(() => {});
}
window.addEventListener('nomi:saved', () => Cloud.pushSoon(state));
loadRepoNights().then((n) => { if (n) render(); });
Cloud.onAuth((u) => { if (u) cloudSync(() => render()).then(applyImportLink); });
// no login screen anywhere: reuse the session this device already has, or open an
// anonymous one silently, then sync
Cloud.ensureSession().then((u) => { if (u) cloudSync(() => render()).then(applyImportLink); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Cloud.currentUser()) cloudSync(() => render());
});
Cloud.completeRedirect().then((u) => { if (u) cloudSync(() => render()).then(applyImportLink); });

let pendingImport = null;
let view = 'home';
let tick = null;
let importBuffer = null;
let reminder = null;

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const ar = S.ar;
const pad = S.pad;

const NAV = [
  ['home', 'الليلة'],
  ['log', 'السجل'],
  ['week', 'الأسبوع'],
];
const FEEL = ['سيء', 'ضعيف', 'مقبول', 'جيد', 'ممتاز'];

function renderNav() {
  nav.innerHTML = NAV.map(([id, label]) =>
    `<button data-nav="${id}" class="${view === id ? 'on' : ''}">${label}</button>`
  ).join('');
}

function render() {
  renderNav();
  if (view === 'home') renderHome();
  else if (view === 'log') renderLog();
  else if (view === 'week') renderWeek();
  else renderSettings();
}

nav.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  view = b.dataset.nav;
  render();
  window.scrollTo(0, 0);
});

function flash(msg) {
  const d = document.createElement('div');
  d.className = 'flash';
  d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2600);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pushPlan() {
  const m = C.metrics(state, new Date());
  return P.planFromState(state, m.w7.bed ? m.w7.bed.mean : null, m.w7.wake ? m.w7.wake.mean : null);
}
function syncPushIfOn() {
  if (state.settings && state.settings.push && state.settings.push.enabled) {
    P.syncPush(state, pushPlan()).catch(() => {});
  }
}

const todayKey = (now = new Date()) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

function head(showBack) {
  return `<div class="head">
    <span class="date">نومي</span>
    ${showBack ? '<button class="act" id="back">رجوع</button>' : '<button class="act" id="goset">الإعدادات</button>'}
  </div>`;
}

/* ---------------- home ---------------- */
function renderHome() {
  const now = new Date();
  const m = C.metrics(state, now);
  const last = m.last;
  const ce = last ? CF.night(last.key) : null;
  const homeRead = ce ? (ce.read || ce.analysis || '') : '';
  const series14 = nightsSeries(state, 14, now);
  const score = last ? scoreNight(state, last, CF.commitments(), now) : null;
  // a night the watch scored carries the watch's own number. Our model never
  // stands beside it: one night, one score, and the source named.
  const srcScore = last && last.sourceScore != null ? last.sourceScore
    : (last && last.score != null && last.source ? last.score : null);
  const srcName = last && last.source === 'huawei' ? 'هواوي' : (last && last.source ? 'المصدر' : '');

  let h = head(false);

  if (reminder) {
    h += `<p class="label" style="color:var(--accent)">${esc(reminder.title)}</p>
      <p class="body" style="margin:6px 0 12px">${esc(reminder.body)}</p>
      <button class="quiet" id="dismissRem" style="padding:0 0 18px;text-align:start">تم</button>
      <hr class="hair">`;
  }

  if (Cloud.enabled() && Cloud.currentUser() && !(state.settings && state.settings.importLinkDone)) {
    h += `<div class="card" id="pastecard">
      <p class="label">في ليالي جاهزة تنضاف</p>
      <p class="small" style="margin:6px 0 12px">الليالي اللي وصلتك باللينك بتنضاف لحسابك بضغطة.</p>
      <button class="primary" id="pasteimport">الصق من الحافظة</button>
      <p class="small" id="pasteimportmsg" style="margin-top:8px"></p>
    </div>`;
  }

  if (state.open) {
    const mins = Math.floor((now - new Date(state.open.bedAt)) / 60000);
    h += `<p class="label">نايم من ${S.hhmm(state.open.bedAt)}</p>
      <p class="hero" id="openclock">${dur(mins / 60)}</p>
      <div class="accentline"></div>
      <div style="margin-top:28px">
        <button class="primary" id="wakeup">صحيت</button>
        <button class="quiet" id="cancelopen">إلغاء</button>
      </div>`;
  } else if (last) {
    const diff = last.asleep - m.target;
    const diffTxt = Math.abs(diff) < 0.05 ? 'مطابق للهدف'
      : (diff > 0 ? `فوق الهدف بـ${durL(diff)}` : `تحت الهدف بـ${durL(-diff)}`);
    h += `<p class="label">نوم ${S.dayLabel(last.key)}</p>
      <div class="hrow">
        <div>
          <p class="hbig">${dur(last.asleep)}</p>
          <p class="hcap"><bdi dir="ltr">${S.hhmm(last.bedAt)}</bdi> – <bdi dir="ltr">${S.hhmm(last.wakeAt)}</bdi> · الهدف ${dur(m.target)}</p>
        </div>
        <div class="hside">
          <p class="hsc">${srcScore != null ? ar(srcScore) : (score ? ar(score.score) : '—')}</p>
          <p class="hsc2">${srcScore != null ? `درجة ${srcName}` : 'درجة الليلة'}</p>
        </div>
      </div>
      <div class="shapewrap">${shape(last, 340, 208)}${shapeMarks(last)}${legend(last)}</div>
      ${stageRows(last)}
      ${srcScore == null && score ? scoreParts(score) : ''}
      ${splitLine(last)}
      ${cmsBlock(state, now, last, m)}
      ${homeRead ? `<hr class="hair"><p class="body">${esc(homeRead)}</p>` : ''}
      <hr class="hair">
      <button class="primary" id="sleepnow">بنام هلق</button>
      <div class="acts">
        <button class="act2" id="addnight"><span>سجّل ليلة</span><span class="chev">‹</span></button>
      </div>`;
  } else {
    h += `<p class="label">ما في ليلة مسجّلة بعد</p>
      <p class="hero">—</p>
      <div class="accentline"></div>
      <p class="small" style="margin-top:12px">هدفك ${dur(m.target)} بالليلة</p>
      <hr class="hair">
      <div class="acts">
        <button class="act2" id="addnight"><span>سجّل ليلة</span><span class="chev">‹</span></button>
      </div>
      <button class="quiet" id="sleepnow">بنام هلق</button>`;
  }


  app.innerHTML = h;

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('pasteimport', async () => {
    const msg = document.getElementById('pasteimportmsg');
    try {
      if (msg) msg.textContent = 'عم بنقرأ الحافظة…';
      const text = await navigator.clipboard.readText();
      const payload = await IL.payloadFromText(text);
      if (!payload) { if (msg) msg.textContent = 'ما لقيت لينك نومي بالحافظة.'; return; }
      rememberPending(payload);
      await applyImportLink();
    } catch (e) {
      if (msg) msg.textContent = 'ما قدرنا نقرأ الحافظة. جرّب تلصق اللينك ببرنامج الرسائل وافتحه.';
    }
  });
  on('goset', () => { view = 'set'; render(); window.scrollTo(0, 0); });
  on('sleepnow', () => {
    state.open = { bedAt: new Date().toISOString() };
    S.save(state);
    syncPushIfOn();
    render();
    flash('سجّلت بداية النوم');
  });
  on('cancelopen', () => { state.open = null; S.save(state); render(); });
  on('wakeup', () => openLogSheet({ fromOpen: true }));
  on('addnight', () => openLogSheet({}));
  on('shot', () => { view = 'set'; render(); setTimeout(() => { const el = document.getElementById('f_shot'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60); });
  on('dismissRem', () => { N.markFired(state, reminder.kind); S.save(state); reminder = null; render(); });

  if (tick) clearInterval(tick);
  if (state.open) {
    tick = setInterval(() => {
      const el = document.getElementById('openclock');
      if (!el) return clearInterval(tick);
      const mins = Math.floor((Date.now() - new Date(state.open.bedAt)) / 60000);
      el.textContent = S.fmtDur(mins / 60);
    }, 30000);
  }
}

/* ---------------- log sheet ---------------- */
function openLogSheet({ fromOpen = false, editKey = null } = {}) {
  const prevNights = S.sortedNights(state);
  const prev = prevNights.length ? prevNights[prevNights.length - 1] : null;
  const editing = editKey ? state.nights[editKey] : null;
  const now = new Date();
  let dateKey = editing ? editing.key : S.sleepDayKey(now.toISOString(), state.dayStart);
  const defBed = editing ? S.hhmm24(editing.bedAt) : (fromOpen && state.open ? S.hhmm24(state.open.bedAt) : (prev ? S.hhmm24(prev.bedAt) : '23:30'));
  const defWake = editing ? S.hhmm24(editing.wakeAt) : S.hhmm24(now);

  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.innerHTML = `<div class="in">
    <h2>${editing ? 'تعديل الليلة' : 'سجّل الليلة'}</h2>

    <div class="field">
      <span class="label">تاريخ النهوض</span>
      <div class="datepick">
        <button id="dprev" aria-label="اليوم السابق">‹</button>
        <span class="d" id="dlabel">${S.dayLabel(dateKey)}</span>
        <button id="dnext" aria-label="اليوم التالي">›</button>
      </div>
    </div>

    <div class="field">
      <span class="label">نمت الساعة</span>
      <input type="time" id="f_bed" value="${defBed}">
    </div>

    <div class="field">
      <span class="label">صحيت الساعة</span>
      <input type="time" id="f_wake" value="${defWake}">
    </div>

    <div class="field">
      <span class="label">كيف حسيت</span>
      <div class="feel" id="f_feel">
        ${FEEL.map((f, i) => `<button class="${editing && editing.felt === i + 1 ? 'on' : ''}" data-v="${i + 1}">${f}</button>`).join('')}
      </div>
    </div>

    <div class="field">
      <span class="label">الليلة مقسومة على الفجر</span>
      <div class="chips" id="f_split">
        <button data-v="0" class="${editing && Array.isArray(editing.blocks) && editing.blocks.length > 1 ? '' : 'on'}">لأ</button>
        <button data-v="1" class="${editing && Array.isArray(editing.blocks) && editing.blocks.length > 1 ? 'on' : ''}">إيه</button>
      </div>
    </div>
    <div id="f_splitbox" style="display:${editing && Array.isArray(editing.blocks) && editing.blocks.length > 1 ? 'block' : 'none'}">
      <div class="field">
        <span class="label">وقت الفجر</span>
        <input type="time" id="f_fajr" value="${editing && editing.fajrAt ? S.hhmm24(editing.fajrAt) : (state.fajr || '05:00')}">
      </div>
      <div class="field">
        <span class="label">رجعت نمت الساعة</span>
        <input type="time" id="f_bed2" value="${editing && editing.blocks && editing.blocks[1] ? S.hhmm24(editing.blocks[1].bedAt) : '07:00'}">
      </div>
      <div class="field">
        <span class="label">صحيت تاني الساعة</span>
        <input type="time" id="f_wake2" value="${editing && editing.blocks && editing.blocks[1] ? S.hhmm24(editing.blocks[1].wakeAt) : '10:00'}">
      </div>
    </div>

    <details>
      <summary>كافئين وشاشة (اختياري)</summary>
      <div class="field" style="margin-top:16px">
        <span class="label">كافئين آخر النهار (أكواب)</span>
        <div class="chips" id="f_caf">
          ${[0, 1, 2, 3, 4].map((n) => `<button class="${((editing && editing.caffeineCups) || 0) === n ? 'on' : ''}" data-v="${n}">${n === 4 ? '٤+' : ar(n)}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <span class="label">آخر كافيين الساعة</span>
        <input type="time" id="f_cafat" value="${editing && editing.caffeineAt ? S.hhmm24(editing.caffeineAt) : '17:00'}">
      </div>
      <div class="field">
        <span class="label">ضوء بأول ساعة بعد النهوض</span>
        <div class="chips" id="f_light">
          <button class="${editing && editing.light1h === true ? 'on' : ''}" data-v="1">إيه</button>
          <button class="${editing && editing.light1h === false ? 'on' : ''}" data-v="0">لأ</button>
        </div>
      </div>
      <div class="field">
        <span class="label">شاشة قبل النوم (دقائق)</span>
        <div class="chips" id="f_scr">
          ${[0, 15, 30, 60].map((n) => `<button class="${((editing && editing.screenMin) || 0) === n ? 'on' : ''}" data-v="${n}">${n === 60 ? '٦٠+' : ar(n)}</button>`).join('')}
        </div>
      </div>
    </details>

    <div style="margin-top:26px">
      <button class="primary" id="f_save">حفظ</button>
      ${editing ? '<button class="quiet" id="f_del">احذف الليلة</button>' : ''}
      <button class="quiet" id="f_cancel">إلغاء</button>
    </div>
  </div>`;

  document.body.appendChild(sheet);
  const q = (id) => sheet.querySelector('#' + id);
  let felt = editing ? editing.felt || null : null;
  let caf = (editing && editing.caffeineCups) || 0;
  let scr = (editing && editing.screenMin) || 0;
  let light1h = editing && editing.light1h != null ? editing.light1h : null;
  let splitOn = !!(editing && Array.isArray(editing.blocks) && editing.blocks.length > 1);

  const close = () => sheet.remove();
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  q('f_cancel').addEventListener('click', close);
  q('dprev').addEventListener('click', () => {
    const [y, mo, d] = dateKey.split('-').map(Number);
    const nd = new Date(y, mo - 1, d - 1);
    dateKey = todayKey(nd);
    q('dlabel').textContent = S.dayLabel(dateKey);
  });
  q('dnext').addEventListener('click', () => {
    const [y, mo, d] = dateKey.split('-').map(Number);
    const nd = new Date(y, mo - 1, d + 1);
    dateKey = todayKey(nd);
    q('dlabel').textContent = S.dayLabel(dateKey);
  });
  q('f_feel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    felt = +b.dataset.v;
    q('f_feel').querySelectorAll('button').forEach((c) => c.classList.toggle('on', +c.dataset.v === felt));
  });
  q('f_caf').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    caf = +b.dataset.v;
    q('f_caf').querySelectorAll('button').forEach((c) => c.classList.toggle('on', +c.dataset.v === caf));
  });
  q('f_split').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    splitOn = b.dataset.v === '1';
    q('f_split').querySelectorAll('button').forEach((c) => c.classList.toggle('on', (c.dataset.v === '1') === splitOn));
    q('f_splitbox').style.display = splitOn ? 'block' : 'none';
  });
  q('f_light').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    light1h = b.dataset.v === '1';
    q('f_light').querySelectorAll('button').forEach((c) => c.classList.toggle('on', (c.dataset.v === '1') === light1h));
  });
  q('f_scr').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    scr = +b.dataset.v;
    q('f_scr').querySelectorAll('button').forEach((c) => c.classList.toggle('on', +c.dataset.v === scr));
  });

  q('f_save').addEventListener('click', () => {
    const bedClock = q('f_bed').value;
    const wakeClock = q('f_wake').value;
    if (!bedClock || !wakeClock) return flash('حدّد وقت النوم والنهوض');
    const { bed, wake } = S.resolvePair(bedClock, wakeClock, dateKey);
    if (wake - bed > 26 * 3600e3) return flash('المدة طويلة كتير، راجع الأوقات');
    let cafAtISO = null;
    if (caf) {
      let t = S.atClock(dateKey, q('f_cafat').value || '17:00');
      if (t > wake) t = new Date(t.getTime() - 24 * 3600e3);
      cafAtISO = t.toISOString();
    }
    let blocks = null;
    let fajrISO = null;
    if (splitOn) {
      const bed2c = q('f_bed2').value || '07:00';
      const wake2c = q('f_wake2').value || '10:00';
      const fajrC = q('f_fajr').value || state.fajr || '05:00';
      let bed2 = S.atClock(dateKey, bed2c);
      let wake2 = S.atClock(dateKey, wake2c);
      if (bed2 <= wake) bed2 = new Date(bed2.getTime() + 24 * 3600e3);
      if (wake2 <= bed2) wake2 = new Date(wake2.getTime() + 24 * 3600e3);
      let fajrAt = S.atClock(dateKey, fajrC);
      if (fajrAt < wake) fajrAt = new Date(fajrAt.getTime() + 24 * 3600e3);
      if (wake2 - bed > 30 * 3600e3) return flash('المدة طويلة كتير، راجع الأوقات');
      blocks = [
        { bedAt: bed.toISOString(), wakeAt: wake.toISOString() },
        { bedAt: bed2.toISOString(), wakeAt: wake2.toISOString() },
      ];
      fajrISO = fajrAt.toISOString();
      state.fajr = fajrC;
    }
    const rec = {
      bedAt: bed.toISOString(),
      wakeAt: blocks ? blocks[1].wakeAt : wake.toISOString(),
      blocks,
      fajrAt: fajrISO,
      felt: felt || null,
      caffeineCups: caf || null,
      caffeineAt: cafAtISO,
      screenMin: scr || null,
      light1h: light1h,
      source: editing ? editing.source : 'manual',
    };
    S.putNight(state, rec, editKey || null);
    S.save(state);
    syncPushIfOn();
    close();
    render();
    flash('انحفظ');
  });

  if (editing) {
    q('f_del').addEventListener('click', () => {
      S.deleteNight(state, editKey);
      S.save(state);
      close();
      render();
      flash('انحذفت');
    });
  }
}

/* ---------------- log ---------------- */
function renderLog() {
  const nights = S.sortedNights(state).reverse();
  let h = head(true);
  if (!nights.length) {
    h += `<p class="body" style="margin-top:18px;color:var(--dim)">ما في سجلات بعد.</p>`;
  } else {
    h += `<div style="margin-top:10px">` + nights.map((n) => {
      const d = C.derive(n);
      const sc = n.sourceScore != null ? n.sourceScore : n.score;
      return `<div class="lrow" data-key="${n.key}">
        <div class="lt"><span class="ld">${S.dayLabel(n.key)}</span><span class="ln">${dur(d.asleep)}</span></div>
        <div class="lm"><span dir="rtl">من <bdi dir="ltr">${S.hhmm(n.bedAt)}</bdi> إلى <bdi dir="ltr">${S.hhmm(n.wakeAt)}</bdi></span><span>${sc != null ? `درجة ${ar(sc)}` : ''}</span></div>
        <div class="lmini">${shape(n, 340, 84, true)}</div>
      </div>`;
    }).join('') + `</div>`;
  }
  h += journalBlock();
  h += `<div style="margin-top:26px"><button class="primary" id="addnight">سجّل ليلة</button></div>`;
  app.innerHTML = h;
  document.getElementById('addnight').addEventListener('click', () => openLogSheet({}));
  app.querySelectorAll('.lrow').forEach((el) => el.addEventListener('click', () => openLogSheet({ editKey: el.dataset.key })));
  bindJournal();
}

/* ---------------- week ---------------- */
function renderWeek() {
  const now = new Date();
  const m = C.metrics(state, now);
  const w = C.weeklySummary(state, now);
  const strip = C.strip(state, 7, now).reverse();
  const dash = C.dashboard(state, now);
  const wk = CF.weekInWindow(strip.map((x) => x.key));
  let ceW = null;
  for (const k of strip.map((x) => x.key).reverse()) { const e = CF.night(k); if (e) { ceW = e; break; } }
  const aw = awards(state, CF.commitments(), now);
  S.save(state);
  const series7 = nightsSeries(state, 7, now);

  let h = head(true);

  const byKey = {};
  for (const n of S.sortedNights(state)) byKey[n.key] = n;
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    days.push({ d, k, n: byKey[k] || null });
  }
  const rec = days.filter((x) => x.n).map((x) => C.derive(x.n)).filter((x) => x.asleep != null);
  const CH = 236;
  const MAXH = Math.max(8.5, ...rec.map((x) => x.asleep * 1.14));
  const tgtY = (1 - m.target / MAXH) * CH;
  const row = (k, v) => `<div class="rowline"><span class="k">${k}</span><span class="v">${v}</span></div>`;

  if (rec.length) {
    const avg = rec.reduce((a, x) => a + x.asleep, 0) / rec.length;
    const best = Math.max(...rec.map((x) => x.asleep));
    const under = rec.filter((x) => x.asleep < m.target).length;
    const debt = rec.reduce((a, x) => a + Math.max(0, m.target - x.asleep), 0);
    const wakes = days.filter((x) => x.n).map((x) => { const d = new Date(x.n.wakeAt); return d.getHours() * 60 + d.getMinutes(); });
    const spread = wakes.length > 1 ? Math.max(...wakes) - Math.min(...wakes) : null;
    const bars = days.map(({ n }) => {
      const dv = n ? C.derive(n) : null;
      if (!dv || dv.asleep == null) return `<div class="wcol"><div class="wnone"></div></div>`;
      const pct = dv.asleep / m.target;
      const col = pct >= 1 ? 'var(--st-rem)' : pct >= 0.85 ? 'var(--st-awake)' : '#E5484D';
      const sc = n.sourceScore != null ? n.sourceScore : n.score;
      const hh = Math.max(4, Math.min(1, dv.asleep / MAXH) * CH);
      return `<div class="wcol"><div class="wbar" style="height:${hh.toFixed(0)}px;background:${col}">
        <em>${S.fmtDur(dv.asleep)}</em>${sc != null ? `<u>${ar(sc)}</u>` : ''}</div></div>`;
    }).join('');
    const dayNames = ['أحد', 'اثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت'];
    const labels = days.map(({ d, n }) => `<span class="${n ? 'on' : ''}">${dayNames[d.getDay()]}</span>`).join('');

    h += `<p class="label">متوسط آخر ${S.nightsWord(rec.length)}</p>
      <p class="hero">${dur(avg)}</p>
      <div class="accentline"></div>
      <div class="wchart" style="height:${CH}px">${bars}
        <div class="wtgt" style="bottom:${tgtY.toFixed(0)}px"><b>${S.fmtDur(m.target)}</b></div>
      </div>
      <div class="wdays">${labels}</div>
      <hr class="hair">
      ${row('دين النوم هالأسبوع', `${ar(Math.round(debt * 60))} دقيقة`)}
      ${row('أطول ليلة', dur(best))}
      ${row('ليالٍ تحت الهدف', `${ar(under)} من ${ar(rec.length)}`)}
      ${spread != null ? row('انتظام النهوض', `${ar(spread)} دقائق`) : ''}
      ${avg < m.target - 0.05 ? `<p class="body" style="margin-top:18px"><b>إشي واحد هالأسبوع:</b> قدّم دخولك عالفراش ${ar(Math.round((m.target - avg) * 60))} دقيقة، وما تغيّر غير هذا.</p>` : ''}`;
  } else {
    h += `<p class="label">ما في بيانات</p><p class="hero">—</p><div class="accentline"></div>`;
  }

  if (w.verdict) {
    h += `<hr class="hair"><p class="body">${esc(w.verdict.text)}</p>`;
  }

  if (wk && wk.summary) h += `<hr class="hair"><p class="body">${esc(wk.summary)}</p>`;
  if (ceW && ceW.analysis) h += `<hr class="hair"><p class="body">${esc(ceW.analysis)}</p>`;
  if (ceW && Array.isArray(ceW.problems) && ceW.problems.length) {
    h += `<hr class="hair"><p class="label" style="margin-bottom:4px">مشاكل وحلول</p>`;
    h += ceW.problems.map((p) => `<div class="problem">
      <h3>${esc(p.name || '')}</h3>
      ${p.detail ? `<p>${esc(p.detail)}</p>` : ''}
      ${p.fix ? `<p class="fix">${esc(p.fix)}</p>` : ''}
    </div>`).join('');
  }
  h += `<hr class="hair">${cmsWeek(state, now)}`;
  h += `<hr class="hair">${dashHtml(dash)}`;

  h += `<hr class="hair">${awardsBlock(aw)}`;

  h += `<p class="small" style="margin-top:26px">أرقام من سجلاتك. التطبيق بيعدّ ويقارن، وما بيعطي تشخيص ولا علاج.</p>`;
  app.innerHTML = h;
}


function modDay(mins) { return ((Math.round(mins) % 1440) + 1440) % 1440; }
function circRange(vals) {
  if (!vals.length) return null;
  const base = vals[0];
  const u = vals.map((v) => { let x = v; while (x - base > 720) x -= 1440; while (base - x > 720) x += 1440; return x; });
  return { lo: Math.min(...u), hi: Math.max(...u) };
}
// the 7-night number next to the range his own last 30 nights live in
function baselineBlock(state, m, now) {
  const d30 = S.sortedNights(state).slice(-30).map(C.derive).filter((n) => n.asleep != null);
  if (d30.length < 3) {
    return `<p class="small" style="margin-top:10px">المدى المعتاد بيظهر لما يكون عندك 3 ليالٍ على الأقل. عندك ${ar(d30.length)}.</p>`;
  }
  const rows = [];
  const durs = d30.map((n) => n.asleep);
  rows.push({ k: 'المدة', v: m.w7.n ? dur(m.w7.avgAsleep) : '—', r: `${dur(Math.min(...durs))} – ${dur(Math.max(...durs))}` });
  const bed = circRange(d30.map((n) => n.bedMin).filter((x) => x != null));
  if (bed) rows.push({ k: 'وقت النوم', v: m.w7.bed ? C.clockLabel(modDay(m.w7.bed.mean)) : '—', r: `${C.clockLabel(modDay(bed.lo))} – ${C.clockLabel(modDay(bed.hi))}` });
  const wk = circRange(d30.map((n) => n.wakeMin).filter((x) => x != null));
  if (wk) rows.push({ k: 'وقت النهوض', v: m.w7.wake ? C.clockLabel(modDay(m.w7.wake.mean)) : '—', r: `${C.clockLabel(modDay(wk.lo))} – ${C.clockLabel(modDay(wk.hi))}` });
  const eff = d30.map((n) => n.efficiency).filter((x) => x != null);
  if (eff.length >= 3) rows.push({ k: 'كفاءة النوم', v: m.w7.efficiency != null ? `${ar(Math.round(m.w7.efficiency))}٪` : '—', r: `${ar(Math.round(Math.min(...eff)))}٪ – ${ar(Math.round(Math.max(...eff)))}٪` });

  let stages = '';
  const withSeg = d30.filter((n) => Array.isArray(n.segments) && n.segments.length);
  if (withSeg.length >= 3) {
    const share = (id) => withSeg.map((n) => {
      const t = {}; let sum = 0;
      for (const g of n.segments) { const d = g.endMin - g.startMin; t[g.stage] = (t[g.stage] || 0) + d; sum += d; }
      return sum ? ((t[id] || 0) / sum) * 100 : null;
    }).filter((x) => x != null);
    const line = (label, id) => {
      const v = share(id);
      if (v.length < 3) return '';
      const avg = v.reduce((a, b) => a + b, 0) / v.length;
      return `<div class="brow"><span class="k">${label}</span><span class="v">${ar(Math.round(avg))}٪</span><span class="r">${ar(Math.round(Math.min(...v)))}٪ – ${ar(Math.round(Math.max(...v)))}٪</span></div>`;
    };
    stages = line('عميق', 'deep') + line('خفيف', 'light') + line('REM', 'rem');
  }

  return `<div class="base"><p class="label">آخر 7 ليالٍ مقابل مداك في 30</p>
    ${rows.map((r) => `<div class="brow"><span class="k">${r.k}</span><span class="v">${r.v}</span><span class="r">${r.r}</span></div>`).join('')}
    ${stages ? `<p class="label" style="margin-top:12px">المراحل نسبةً من النوم</p>${stages}` : `<p class="small" style="margin-top:10px">تفصيل المراحل بيتقارن لما يكون 3 ليالٍ فيها رسم مراحل. عندك ${ar(withSeg.length)}.</p>`}
  </div>`;
}

function splitLine(night) {
  if (!night) return '';
  const d = C.derive(night);
  if (!d.split) return '';
  const a = d.blocks[0], b = d.blocks[1];
  const d1 = (a.wake - a.bed) / 3600e3;
  const d2 = (b.wake - b.bed) / 3600e3;
  return `<p class="small" style="margin-top:12px">مقسوم على الفجر: ${dur(d1)} قبله، ${dur(d2)} بعده. الفترة بينهم صحيت فيها للفجر — مش محسوبة على نومك ولا ضدك.</p>`;
}

function partWords(p) {
  const v = p.value;
  if (p.id === 'duration') return v >= 0.98 ? 'على الهدف' : v >= 0.6 ? 'قريب من الهدف' : 'بعيد عن الهدف';
  if (p.id === 'commitments') return v >= 1 ? 'كل الالتزامات' : v >= 0.5 ? 'أكثرها' : 'أقل من نصها';
  if (p.id === 'continuity') return v >= 0.9 ? 'نوم متصل' : v >= 0.5 ? 'تقطّع بسيط' : 'تقطّع واضح';
  if (p.id === 'stages') return v >= 0.9 ? 'داخل المدى' : v >= 0.5 ? 'قريب من المدى' : 'برّا المدى';
  return '';
}
function scoreParts(sc) {
  const rows = sc.parts.map((p) => {
    const known = p.value != null;
    return `<div class="sp${known ? '' : ' unk'}">
    <span class="k">${esc(p.label)}<em>${esc(p.note)}</em></span>
    <span class="bar">${known ? `<i style="width:${Math.round(p.value * 100)}%"></i>` : ''}</span>
    <span class="w">${known ? partWords(p) : 'ما في بيانات'}</span>
  </div>`;
  }).join('');
  return `<div class="scoreparts">${rows}</div>
    <p class="axis" style="margin-top:8px">الحزمة الممتلئة يعني حققت هدفها. اضغط لتشوف كيف بتنحسب الدرجة.</p>
    <details class="why"><summary>كيف بتنحسب الدرجة</summary><p class="small">${esc(scoreExplanation())}</p></details>`;
}

/* ---------------- commitments on the home screen ---------------- */
const dur = (h) => `<bdi dir="ltr">${S.fmtDur(h)}</bdi>`;
const durL = (h) => `<bdi dir="ltr">${S.fmtDurLong(h)}</bdi>`;
const MARKS = { true: '✓', false: '✕' };
function cmsBlock(state, now, last, m) {
  const defs = CF.commitments();
  if (!defs.length) return '';
  const list = C.commitments(state, defs, now);
  const rows = list.map((c) => `<div class="cm">
    <span class="t">${esc(c.label)}</span>
    <span class="m ${c.last === true ? 'on' : c.last === false ? 'off' : ''}"><i class="dot ${c.last === true ? 'on' : c.last === false ? 'off' : ''}"></i></span>
    <span class="s">${c.streak ? `${ar(c.streak)} ${c.streak === 1 ? 'ليلة' : 'ليالٍ'}` : '—'}</span>
  </div>`).join('');
  const missed = list.filter((c) => c.last === false).map((c) => c.label);
  let line = '';
  if (missed.length) {
    const cost = last && last.asleep != null
      ? `نومك ${dur(last.asleep)}، ${last.asleep >= m.target ? `فوق الهدف بـ${durL(last.asleep - m.target)}` : `تحت الهدف بـ${durL(m.target - last.asleep)}`}.`
      : '';
    line = `<p class="small strict">فوّتت ${missed.map(esc).join('، ')}. ${cost}</p>`;
  } else if (list.every((c) => c.last === true) && last && last.asleep != null && last.asleep < m.target - 0.25) {
    line = `<p class="small strict">الالتزامات محققة. النوم لسا تحت الهدف بـ${durL(m.target - last.asleep)}.</p>`;
  }
  return `<hr class="hair"><p class="label">الالتزامات</p><div class="cms">${rows}</div>${line}`;
}
function cmsWeek(state, now) {
  const defs = CF.commitments();
  if (!defs.length) return '';
  const list = C.commitments(state, defs, now);
  const dots = (c) => c.week.map((v) => `<i class="${v === true ? 'on' : v === false ? 'off' : ''}"></i>`).join('');
  return `<p class="label" style="margin-bottom:10px">الالتزامات · آخر 7 ليالٍ</p>
    <div class="cwk">${list.map((c) => `<div class="cw"><span class="t">${esc(c.label)}</span><span class="d">${dots(c)}</span></div>`).join('')}</div>`;
}

/* ---------------- journal: his words, today editable, older read-only ---------------- */
function journalBlock() {
  const today = todayKey();
  const e = (state.journal && state.journal[today]) || { done: '', improve: '', more: '' };
  const past = Object.keys(state.journal || {}).filter((k) => k !== today).sort().reverse();
  const rows = past.map((k) => {
    const j = state.journal[k];
    return `<div class="jrow"><span class="jd">${S.dayLabel(k)}</span>
      ${j.done ? `<p class="body">${esc(j.done)}</p>` : ''}
      ${j.improve ? `<p class="small">${esc(j.improve)}</p>` : ''}
      ${j.more ? `<p class="small">${esc(j.more)}</p>` : ''}</div>`;
  }).join('');
  return `<p class="label">اليوم</p>
    <div class="field"><span class="label">شو خلّصت</span>
      <textarea id="j_done" rows="2">${esc(e.done || '')}</textarea></div>
    <div class="field"><span class="label">شو لازم أحسّن بحالي</span>
      <textarea id="j_imp" rows="2">${esc(e.improve || '')}</textarea></div>
    <div class="field"><span class="label">زيادة (اختياري)</span>
      <textarea id="j_more" rows="2">${esc(e.more || '')}</textarea></div>
    <button class="primary" id="j_save" style="margin-top:6px">احفظ</button>
    ${past.length ? `<hr class="hair"><p class="label">قبل</p>${rows}` : ''}
    <hr class="hair"><p class="label">${S.nightsWord(nights_count(state))} مسجّلة</p>`;
}
function nights_count(st) { return Object.keys(st.nights || {}).length; }

/* ---------------- dashboard: dense numbers, his own baseline ---------------- */
function dashVal(kind, v, note) {
  if (v == null) return '—';
  if (kind === 'dur') return dur(v);
  if (kind === 'pct') return `${ar(Math.round(v))}٪`;
  if (kind === 'min') return `${ar(Math.round(v))}د`;
  return `${ar(Math.round(v))}`;
}
function dashHtml(d) {
  const head = `<div class="dhead"><span></span><span>7 ليالٍ</span><span>14 ليلة</span></div>`;
  const rows = d.rows.map((r) => `<div class="drow"><span class="k">${esc(r.label)}${r.note ? ` <span class="u">${esc(r.note)}</span>` : ''}</span>
    <span class="v">${dashVal(r.kind, r.v7, r.note)}</span>
    <span class="v base">${dashVal(r.kind, r.v14, r.note)}</span></div>`).join('');
  const bal = (d.balance7 == null && d.balance14 == null) ? '' : `<div class="drow"><span class="k">الرصيد مقابل الهدف</span>
    <span class="v">${d.balance7 == null ? '—' : `${d.balance7 >= 0 ? '+' : '−'}${durL(Math.abs(d.balance7))}`}</span>
    <span class="v base">${d.balance14 == null ? '—' : `${d.balance14 >= 0 ? '+' : '−'}${durL(Math.abs(d.balance14))}`}</span></div>`;
  let split = '';
  if (d.split && (d.split.deep != null || d.split.rem != null)) {
    const pct = (x) => (x == null ? 0 : x);
    split = `<div class="split">
      <div class="sbar">
        <i class="deep" style="width:${pct(d.split.deep)}%"></i>
        <i class="light" style="width:${pct(d.split.light)}%"></i>
        <i class="rem" style="width:${pct(d.split.rem)}%"></i>
      </div>
      <div class="sleg">
        <span><i class="deep"></i>عميق ${d.split.deep == null ? '—' : `${ar(Math.round(d.split.deep))}٪`}</span>
        <span><i class="light"></i>خفيف ${d.split.light == null ? '—' : `${ar(Math.round(d.split.light))}٪`}</span>
        <span><i class="rem"></i>REM ${d.split.rem == null ? '—' : `${ar(Math.round(d.split.rem))}٪`}</span>
      </div>
    </div>`;
  }
  const foot = `<p class="small" style="margin-top:12px">${ar(d.n7)} من آخر 7 ليالٍ · ${ar(d.n14)} من آخر 14. العمود الثاني هو خطّ أساسك، مش رقم عام.</p>`;
  return `<p class="label" style="margin-bottom:10px">الأرقام</p><div class="dash">${head}${rows}${bal}</div>${split}${foot}`;
}

function bindJournal() {
  const b = document.getElementById('j_save');
  if (!b) return;
  b.addEventListener('click', () => {
    const today = todayKey();
    state.journal = state.journal || {};
    const done = document.getElementById('j_done').value.trim();
    const improve = document.getElementById('j_imp').value.trim();
    const more = document.getElementById('j_more').value.trim();
    if (!done && !improve && !more) { delete state.journal[today]; }
    else state.journal[today] = { done, improve, more, updatedAt: new Date().toISOString() };
    S.save(state);
    flash('انحفظ');
    renderLog();
  });
}

/* ---------------- settings ---------------- */
function renderSettings() {
  const t = +state.target;
  const r = N.reminderState(state);
  const pushOn = !!(state.settings && state.settings.push && state.settings.push.enabled);
  const plan = pushPlan();
  const clockOf = (mins) => {
    const x = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`;
  };

  let h = head(true) + `<p class="label">الإعدادات</p>`;

  h += `<hr class="hair"><div>
    <p class="label">ملف هواوي (ZIP أو JSON)</p>
    <label class="filepick" for="f_file"><span class="fpick">اختار ملف</span><span class="fname" id="f_file_name">ما في ملف مختار</span></label><input type="file" id="f_file" class="nativefile" accept=".zip,.json,.csv,application/zip,application/json">
    <div class="field" style="margin-top:14px"><span class="label">الباسوورد (إذا الملف مشفّر)</span>
      <input type="password" id="f_pw" autocomplete="off" style="font-size:19px"></div>
    <button class="primary" id="f_read">اقرأ الملف</button>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">إشعارات الهاتف</p>
    <p class="small" style="margin:8px 0 12px">إشعار حقيقي بيوصل عالشاشة حتى لو التطبيق مسكّر. لازم يكون التطبيق مضاف عالشاشة الرئيسية.</p>
    <button class="primary" id="c_pushon">فعّل إشعارات الهاتف</button>
    <p class="small" id="c_pushtok" style="word-break:break-all;margin-top:8px"></p>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">هدف النوم</p>
    <div class="rowline" style="border-bottom:0">
      <button class="act" id="tminus" style="font-size:22px;color:var(--dim)">−</button>
      <span class="mid">${dur(t)}</span>
      <button class="act" id="tplus" style="font-size:22px;color:var(--dim)">+</button>
    </div>
    <p class="small">كل الأرقام بتتقارن بهالهدف. المدى المعتاد ٧–٩ ساعات.</p>
  </div>`;

  if (Cloud.enabled()) {
    h += `<hr class="hair"><div>
      <p class="label">النسخ الاحتياطي</p>
      <p class="small" style="margin:8px 0 4px">${syncState.status === 'ok'
        ? `بياناتك محفوظة على جهازك وعلى حسابك. آخر قراءة: ${S.nightsWord(syncState.nights)}.`
        : syncState.status === 'error'
          ? 'بياناتك محفوظة على جهازك. المزامنة ما زبطت آخر مرة، وبتعيد لحالها.'
          : 'بياناتك محفوظة على جهازك وعلى حسابك.'}</p>
      <p class="small" style="margin:0 0 4px">التصدير والاستيراد شغّالين دايماً: صدّر نسخة (JSON) بتحفظ كل شي، واستورد نسخة بترجّعه.</p>
      ${pendingImport ? '<p class="small" style="margin:0 0 12px;color:var(--accent)">عندك ليالي جاهزة تنضاف. افتح اللينك وبتنضاف لحالها.</p>' : ''}
    </div>`;
  }

  h += `<hr class="hair"><div id="f_coach">
    <p class="label">تحليل خاص (من ملف أو لصق)</p>
    <p class="small" style="margin:8px 0 14px">التحليل اللي بيوصلك بيتحفظ على جهازك بس، وما بينرفع عالنت. الملف بيدخل مدخلات بتاريخ، وبتنعرض بدل التحليل العام.</p>
    <label class="filepick" for="c_file"><span class="fpick">اختار ملف</span><span class="fname" id="c_file_name">ما في ملف مختار</span></label><input type="file" id="c_file" class="nativefile" accept=".json,application/json">
    <textarea id="c_paste" rows="3"></textarea>
    <div style="margin-top:14px"><button class="primary" id="c_import">استورد</button></div>
    <p class="small" style="margin-top:10px">مدخلات محفوظة عندك: ${ar(CF.personalCount())}</p>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">وقت الفجر</p>
    <div class="rowline" style="border-bottom:0">
      <input type="time" id="f_fajrset" value="${state.fajr || '05:00'}" style="font-size:22px;font-variant-numeric:tabular-nums;background:transparent;border:0;color:inherit;font-family:inherit">
    </div>
    <p class="small">الفجر بيتحرك عالفصول. عدّله هون لما يفرق، والليلة المقسومة عليه بتنحسب كتلة وحدة بلا ما تنقسم على يومين.</p>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">بداية اليوم</p>
    <div class="rowline" style="border-bottom:0">
      <button class="act" id="dminus" style="font-size:22px;color:var(--dim)">−</button>
      <span class="mid">${ar(state.dayStart)}:00</span>
      <button class="act" id="dplus" style="font-size:22px;color:var(--dim)">+</button>
    </div>
    <p class="small">كل نومة بتنحسب على اليوم اللي صحيت فيه، وأي ساعة قبل هالحد بتنحسب على اليوم اللي قبله — النومة بتضل ليلة وحدة مهما كان وقت نهايتها.</p>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">إشعارات</p>
    <p class="small" style="margin:8px 0 6px">إشعار حقيقي بيوصل والتطبيق مسكّر: تنبيه قبل نومك، وسطر الصبح عن ليلتك.</p>
    ${P.isIOS() && !P.isStandalone() ? `<p class="small" style="color:var(--accent)">على iPhone: أضف التطبيق عالشاشة الرئيسية أول، وبعدها افتحه من الأيقونة وشغّل الإشعارات.</p>` : ''}
    ${pushOn
      ? `<div class="rowline"><span class="k">تنبيه النوم</span><span class="v">${ar(clockOf(plan.eveningAt))}</span></div>
         <div class="rowline"><span class="k">تنبيه الصبح</span><span class="v">${ar(clockOf(plan.morningAt))}</span></div>
         <div style="margin-top:18px"><button class="primary" id="p_test">إشعار تجريبي</button>
         <button class="quiet" id="p_off">إيقاف الإشعارات</button></div>`
      : `<div style="margin-top:14px"><button class="primary" id="p_on">تشغيل الإشعارات</button></div>`}
    <div class="rowline"><span class="k">وقت تنبيه النوم</span>
      <input type="time" id="r_eve_at" value="${clockOf(plan.eveningAt)}" style="width:120px;text-align:end"></div>
    <div class="rowline"><span class="k">وقت تنبيه الصبح</span>
      <input type="time" id="r_mor_at" value="${clockOf(plan.morningAt)}" style="width:120px;text-align:end"></div>
    <p class="hint" id="p_state"></p>
    <div class="rowline" style="margin-top:8px"><span class="k">تذكير داخل التطبيق</span>
      <button class="chips" style="padding:0"><span class="${r.on ? 'on' : ''}" id="r_on" style="padding:8px 14px;border:1px solid var(--hair);color:${r.on ? 'var(--ink)' : 'var(--dim)'}">${r.on ? 'مفعّل' : 'مطفأ'}</span></button></div>
  </div>`;

  h += `<hr class="hair"><div>
    <p class="label">بياناتي</p>
    <button class="quiet" id="exp" style="text-align:start;padding:14px 0">صدّر نسخة (JSON)</button>
    <button class="quiet" id="expcsv" style="text-align:start;padding:14px 0">صدّر جدول (CSV)</button>
    <label class="filepick" for="f_backup"><span class="fpick">اختار نسخة</span><span class="fname" id="f_backup_name">ما في ملف مختار</span></label><input type="file" id="f_backup" class="nativefile" accept="application/json,text/plain,.json,.txt,.zip,application/zip,application/octet-stream">
    <button class="quiet" id="impbackup" style="text-align:start;padding:14px 0">استورد نسخة احتياطية</button>
    <button class="quiet" id="wipe" style="text-align:start;padding:14px 0;color:var(--dim)">امسح كل البيانات</button>
  </div>`;

  if (state.imports.length) {
    h += `<hr class="hair"><p class="label">آخر استيراد</p>` + state.imports.slice(-3).reverse().map((i) =>
      `<p class="small">${esc(i.file)} — ${ar(i.added)} جديد، ${ar(i.updated)} محدّث</p>`).join('');
  }

  h += `<hr class="hair"><p class="small">نومي بيسجّل نومك ويحسب منه المدة مقابل هدفك، الرصيد، انتظام التوقيت، وكفاءة النوم لما البيانات بتسمح. كل شي على جوالك. التطبيق لتتبع العادات فقط — ما بيعطي تشخيص ولا بيعالج، وما بيغني عن رأي مختص.</p>`;

  app.innerHTML = h;
  app.querySelectorAll('.nativefile').forEach((inp) => {
    inp.addEventListener('change', () => {
      const lab = document.getElementById(inp.id + '_name');
      if (!lab) return;
      const f = inp.files && inp.files[0];
      lab.textContent = f ? f.name : '\u0645\u0627 \u0641\u064a \u0645\u0644\u0641 \u0645\u062e\u062a\u0627\u0631';
      lab.classList.toggle('on', !!f);
    });
  });

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('back', () => { view = 'home'; render(); window.scrollTo(0, 0); });
  on('tminus', () => { state.target = Math.max(4, +(state.target - 0.25).toFixed(2)); S.save(state); renderSettings(); });
  on('tplus', () => { state.target = Math.min(12, +(state.target + 0.25).toFixed(2)); S.save(state); renderSettings(); });
  on('r_on', () => { N.setReminders(state, { on: !r.on }); S.save(state); renderSettings(); });
  const pOn = document.getElementById('c_pushon');
  if (pOn) pOn.addEventListener('click', async () => {
    const out = document.getElementById('c_pushtok');
    try {
      if (out) out.textContent = 'عم بنطلب الإذن…';
      const tok = await Cloud.enablePush();
      if (out) out.textContent = 'تم. الرمز: ' + tok;
      flash('الإشعارات مفعّلة');
    } catch (e) {
      if (out) out.textContent = 'ما زبط: ' + (e && e.message ? e.message : 'خطأ');
    }
  });
  const sOut = document.getElementById('c_signout');
  if (sOut) sOut.addEventListener('click', async () => { await Cloud.signOut(); render(); });
  const cPull = document.getElementById('c_pull');
  if (cPull) cPull.addEventListener('click', async () => {
    await cloudSync(() => render());
    render();
    flash(syncState.status === 'ok' ? `السحابة فيها ${S.nightsWord(syncState.nights)}` : 'ما زبطت القراءة');
  });
  const cPush = document.getElementById('c_push');
  if (cPush) cPush.addEventListener('click', async () => {
    try { await Cloud.push(state); flash('انرفعت نسخة'); } catch (e) { flash('ما زبط الرفع'); }
  });
  const cImport = document.getElementById('c_import');
  if (cImport) {
    const doImport = (text) => {
      const r = CF.importEntries(text);
      if (!r.ok) return flash(r.error || 'ما انقرأ');
      CF.loadCoach().then(() => { render(); flash('انحفظ'); });
    };
    cImport.addEventListener('click', () => {
      const f = document.getElementById('c_file');
      const pasted = (document.getElementById('c_paste').value || '').trim();
      if (f && f.files && f.files[0]) {
        const fr = new FileReader();
        fr.onload = () => doImport(String(fr.result || ''));
        fr.readAsText(f.files[0]);
        return;
      }
      if (pasted) return doImport(pasted);
      flash('اختار ملف أو الصق المدخل');
    });
  }
  const fj = document.getElementById('f_fajrset');
  if (fj) fj.addEventListener('change', () => { state.fajr = fj.value || '05:00'; S.save(state); flash('انحفظ'); });
  on('dminus', () => { state.dayStart = Math.max(0, (state.dayStart || 4) - 1); S.save(state); renderSettings(); });
  on('dplus', () => { state.dayStart = Math.min(12, (state.dayStart || 4) + 1); S.save(state); renderSettings(); });
  const eveInput = document.getElementById('r_eve_at');
  if (eveInput) eveInput.addEventListener('change', () => {
    N.setReminders(state, { eveningAt: eveInput.value }); S.save(state); syncPushIfOn();
  });
  const morInput = document.getElementById('r_mor_at');
  if (morInput) morInput.addEventListener('change', () => {
    N.setReminders(state, { morningAt: morInput.value }); S.save(state); syncPushIfOn();
  });

  on('p_on', async () => {
    const st = document.getElementById('p_state');
    if (st) st.textContent = 'عم بشغّل...';
    const res = await P.enablePush(state, pushPlan());
    if (res.ok) {
      state.settings = state.settings || {};
      state.settings.push = { enabled: true, at: new Date().toISOString() };
      S.save(state);
      renderSettings();
      flash('الإشعارات شغالة');
    } else {
      if (st) st.textContent = res.reason || 'ما زبط';
    }
  });
  on('p_off', async () => {
    await P.disablePush();
    state.settings.push = { enabled: false };
    S.save(state);
    renderSettings();
  });
  on('p_test', async () => {
    const st = document.getElementById('p_state');
    if (st) st.textContent = 'عم ابعت...';
    const res = await P.testPush();
    if (st) st.textContent = res.ok ? 'انبعت — إذا ما وصل، راجع إعدادات الإشعارات بالنظام.' : `ما انبعت (${res.status || ''})`;
  });

  on('s_read', async () => {
    const file = document.getElementById('s_file').files[0];
    if (!file) return flash('اختار صورة أول');
    const btn = document.getElementById('s_read');
    btn.disabled = true;
    btn.textContent = 'تجهيز محرك القراءة...';
    O.setProgress((m) => {
      if (m.status === 'recognizing text') btn.textContent = `قراءة ${Math.round((m.progress || 0) * 100)}٪`;
    });
    try {
      const { text, confidence } = await O.recognize(file);
      const parsed = O.parseSleepScreen(text);
      const f = parsed.fields || {};
      const num = (k) => (f[k] ? f[k].value : null);
      const totalH = num('total'), deepH = num('deep'), lightH = num('light'), remH = num('rem');
      const bedM = num('bed'), wakeM = num('wake');
      // the chart spans the night on the bed-to-wake clock, which survives OCR better than the printed total
      const spanMin = (bedM != null && wakeM != null)
        ? (((wakeM - bedM) + 1440) % 1440)
        : (totalH != null ? Math.round(totalH * 60) : null);
      const printed = (deepH != null && lightH != null && remH != null)
        ? { deep: deepH * 60, light: lightH * 60, rem: remH * 60 }
        : null;
      let ext = null;
      if (spanMin && spanMin > 60) {
        btn.textContent = 'عم اقرأ رسم المراحل...';
        try { ext = await extractHypnogram(file, spanMin); }
        catch (e) { ext = { ok: false, reason: String((e && e.message) || e) }; }
      }
      openScreenshotSheet(parsed, confidence, file.name, ext, printed);
    } catch (e) {
      flash('ما قدرت أقرأ الصورة: ' + ((e && e.message) || e));
    }
    btn.disabled = false;
    btn.textContent = 'اقرأ الصورة';
  });

  on('f_read', async () => {
    const file = document.getElementById('f_file').files[0];
    if (!file) return flash('اختار ملف أول');
    const pw = document.getElementById('f_pw').value || null;
    const btn = document.getElementById('f_read');
    btn.disabled = true; btn.textContent = 'عم بقرأ...';
    try {
      const { entries, warnings } = await H.collectTexts(file, pw);
      if (!entries.length) {
        btn.disabled = false; btn.textContent = 'اقرأ الملف';
        return openImportSheet({ nights: [], warnings: warnings.concat(['ما لقيت ولا ملف JSON/CSV داخل الملف']), stats: { entries: 0 }, fileName: file.name });
      }
      const res = H.parseSleep(entries, state.dayStart);
      openImportSheet({ ...res, warnings: warnings.concat(res.warnings), fileName: file.name });
    } catch (e) {
      flash(String((e && e.message) || e));
    }
    btn.disabled = false; btn.textContent = 'اقرأ الملف';
  });

  on('exp', () => downloadZip());
  on('expcsv', () => downloadCSV());
  const importBackupFile = async () => {
    const inp = document.getElementById('f_backup');
    const f = inp && inp.files && inp.files[0];
    if (!f) return flash('اختار ملف');
    let data = null;
    try { data = JSON.parse(await f.text()); } catch (e) { return flash('الملف مش JSON صالح'); }
    // a nights-only payload is a valid backup: everything else is optional
    if (!data || !data.nights || typeof data.nights !== 'object') return flash('الملف مش نسخة نومي');
    const added = IL.mergeNights(state, data.nights);
    if (data.target) state.target = data.target;
    if (added) S.save(state);
    render();
    flash(added ? `انضافت ${S.nightsWord(added)}` : 'الليالي موجودة عندك أصلاً');
  };
  on('impbackup', importBackupFile);
  // one gesture: picking the file imports it. Delegated on document so a re-render
  // can never leave the input without its handler.
  if (!window.__nomiBackupBound) {
    window.__nomiBackupBound = true;
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || t.id !== 'f_backup') return;
      const lab = document.getElementById('f_backup_name');
      const f = t.files && t.files[0];
      if (lab && f) lab.textContent = f.name;
      if (f) importBackupFile();
    });
  }
  on('wipe', () => {
    if (!confirm('متأكد؟ بينمسح كل شي من هالجهاز.')) return;
    if (!confirm('تأكيد تاني: كل الليالي والإعدادات بتنمسح نهائياً.')) return;
    localStorage.removeItem('sleepcoach_v1');
    state = S.load();
    render();
    flash('انمسح');
  });
}

async function downloadZip() {
  const day = todayKey();
  const payload = { app: 'sleepcoach', exportedAt: new Date().toISOString(), ...state };
  const files = [
    { name: `nomi-backup-${day}.json`, text: JSON.stringify(payload, null, 2) },
    { name: `nomi-log-${day}.csv`, text: csvText() },
    { name: 'readme.txt', text: 'نومي — نسخة احتياطية: JSON كامل + جدول CSV. استورد الـJSON من الإعدادات ليرجع كل شي.' },
  ];
  const blob = await makeZip(files, day);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nomi-${day}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  flash('نزّلت نسخة مضغوطة');
}

function downloadJSON() {
  const payload = { app: 'sleepcoach', exportedAt: new Date().toISOString(), ...state };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sleep-backup-${todayKey()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  flash('نزّلت النسخة');
}

function csvText() {
  const rows = [['date', 'bed', 'wake', 'asleep_h', 'in_bed_h', 'deep_h', 'rem_h', 'efficiency', 'felt', 'caffeine_cups', 'screen_min', 'source']];
  S.sortedNights(state).forEach((n) => {
    const d = C.derive(n);
    rows.push([n.key, S.hhmm(n.bedAt), S.hhmm(n.wakeAt), d.asleep ?? '', d.inBed ?? '', n.deep ?? '', n.rem ?? '',
      d.efficiency != null ? Math.round(d.efficiency) : '', n.felt ?? '', n.caffeineCups ?? '', n.screenMin ?? '', n.source || 'manual']);
  });
  return '\ufeff' + rows.map((r) => r.join(',')).join('\n');
}

function downloadCSV() {
  const csv = csvText();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `sleep-log-${todayKey()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------------- screenshot preview ---------------- */
function openScreenshotSheet(parsed, ocrConf, fileName, ext, printed) {
  const cmp = compareTotals(ext, printed);
  const f = parsed.fields || {};
  const get = (k) => (f[k] ? f[k].value : null);
  const conf = (k) => (f[k] ? f[k].conf : null);
  const note = (k) => {
    const c = conf(k);
    if (c === 'high') return '';
    if (c === 'med') return '<span class="label" style="color:var(--accent)"> · تأكد منها</span>';
    return '<span class="label" style="color:var(--accent)"> · اكتبها من الصورة</span>';
  };
  const toClock = (mins) => (mins == null ? '' : `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`);
  const pref = (k) => (conf(k) === 'high' || conf(k) === 'med' ? get(k) : null);
  let dateKey = todayKey();

  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.innerHTML = `<div class="in">
    <h2>شو فهمت من الصورة</h2>
    <p class="small">${esc(fileName || '')} · ثقة القراءة ${ar(Math.round(ocrConf || 0))}٪. راجع كل رقم — النوم بالغلط بيفسد كل الحساب بعده.</p>

    <div class="field" style="margin-top:20px">
      <span class="label">تاريخ النهوض</span>
      <div class="datepick"><button id="dprev">‹</button><span class="d" id="dlabel">${S.dayLabel(dateKey)}</span><button id="dnext">›</button></div>
    </div>
    <div class="field"><span class="label">نمت${note('bed')}</span><input type="time" id="o_bed" value="${toClock(pref('bed'))}"></div>
    <div class="field"><span class="label">صحيت${note('wake')}</span><input type="time" id="o_wake" value="${toClock(pref('wake'))}"></div>
    <div class="field"><span class="label">إجمالي النوم (ساعات)${note('total')}</span><input type="number" step="0.05" min="0" max="24" id="o_total" value="${pref('total') != null ? pref('total').toFixed(2) : ''}" placeholder="7.45"></div>
    <div class="field"><span class="label">نوم عميق (ساعات)${note('deep')}</span><input type="number" step="0.05" min="0" max="24" id="o_deep" value="${pref('deep') != null ? pref('deep').toFixed(2) : ''}"></div>
    <div class="field"><span class="label">REM (ساعات)${note('rem')}</span><input type="number" step="0.05" min="0" max="24" id="o_rem" value="${pref('rem') != null ? pref('rem').toFixed(2) : ''}"></div>
    <div class="field"><span class="label">درجة النوم${note('score')}</span><input type="number" step="1" min="0" max="100" id="o_score" value="${pref('score') != null ? Math.round(pref('score')) : ''}"></div>

    ${parsed.extras && Object.keys(parsed.extras).length ? `<div class="rowline"><span class="k">مقروء كمان</span><span class="v" style="font-size:14px;color:var(--dim)">${
      [parsed.extras.hr != null ? `نبض ${ar(parsed.extras.hr)}` : '', parsed.extras.hrv != null ? `HRV ${ar(parsed.extras.hrv)}` : '',
       parsed.extras.spo2 != null ? `SpO2 ${ar(parsed.extras.spo2)}٪` : '', parsed.extras.rr != null ? `تنفس ${ar(parsed.extras.rr)}` : '',
       parsed.extras.wokeCount != null ? `صحوات ${ar(parsed.extras.wokeCount)}` : ''].filter(Boolean).join(' · ')}</span></div>` : ''}

    ${ext && ext.ok ? `<div class="hypread">
      <p class="label">من الرسم</p>
      <p class="small">عميق ${dur(ext.totals.deep / 60)} · خفيف ${dur(ext.totals.light / 60)} · REM ${dur(ext.totals.rem / 60)}${ext.awakeMin > 3 ? ` · صحوة ${dur(ext.awakeMin / 60)}` : ''}</p>
      ${cmp.ok ? '<p class="small">الرسم بيطابق الأرقام المطبوعة، وبينحفط مع الليلة.</p>' : `<p class="small strict">الرسم ما بيطابق الأرقام: ${cmp.rows.filter((r) => r.bad).map((r) => `${r.stage === 'deep' ? 'عميق' : r.stage === 'light' ? 'خفيف' : 'REM'} ${ar(Math.round(r.got))} بدل ${ar(Math.round(r.want))} د`).join('، ')}. بحفط الليلة بدون رسم مراحل، أنضف من رسم غلط.</p>`}
    </div>` : (ext && ext.reason ? `<p class="small">الرسم ما انقرأ: ${esc(ext.reason)}. بتنحفظ الليلة بأرقامها بدون شكل.</p>` : '')}

    ${parsed.notes && parsed.notes.length ? `<ul class="clean">${parsed.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <details><summary>نص القراءة الخام</summary><div class="quote">${esc(parsed.text || '')}</div></details>

    <div style="margin-top:24px">
      <button class="primary" id="o_save">احفظ الليلة</button>
      <button class="quiet" id="o_cancel">إلغاء</button>
    </div>
  </div>`;
  document.body.appendChild(sheet);
  const q = (id) => sheet.querySelector('#' + id);
  const close = () => sheet.remove();
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  q('o_cancel').addEventListener('click', close);
  q('dprev').addEventListener('click', () => {
    const [y, mo, d] = dateKey.split('-').map(Number);
    dateKey = todayKey(new Date(y, mo - 1, d - 1));
    q('dlabel').textContent = S.dayLabel(dateKey);
  });
  q('dnext').addEventListener('click', () => {
    const [y, mo, d] = dateKey.split('-').map(Number);
    dateKey = todayKey(new Date(y, mo - 1, d + 1));
    q('dlabel').textContent = S.dayLabel(dateKey);
  });

  q('o_save').addEventListener('click', () => {
    const bed = q('o_bed').value, wake = q('o_wake').value;
    if (!bed || !wake) return flash('لازم وقت النوم والنهوض');
    const bedMins = +bed.split(':')[0] * 60 + +bed.split(':')[1];
    const wakeMins = +wake.split(':')[0] * 60 + +wake.split(':')[1];
    if (bedMins === wakeMins) return flash('الوقتين نفس الشي');
    const total = q('o_total').value ? +q('o_total').value : null;
    const deep = q('o_deep').value ? +q('o_deep').value : null;
    const rem = q('o_rem').value ? +q('o_rem').value : null;
    const score = q('o_score').value ? +q('o_score').value : null;
    const night = O.nightFromFields({ dateKey, bedMins, wakeMins, asleepH: total, deepH: deep, remH: rem, score, extras: parsed.extras });
    if (ext && ext.ok && cmp.ok) {
      night.segments = ext.segments;
      night.stageTotals = { deep: ext.totals.deep, light: ext.totals.light, rem: ext.totals.rem };
    }
    if (total != null && total > night.inBed + 0.01) return flash('إجمالي النوم أكبر من وقت الفراش — راجع القيم');
    S.putNight(state, night);
    S.save(state);
    syncPushIfOn();
    close();
    render();
    flash('انحفظت الليلة');
  });
}

/* ---------------- huawei preview ---------------- */
function openImportSheet({ nights, warnings, stats, guessed = [], fileName }) {
  importBuffer = nights || [];
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  const existing = importBuffer.filter((n) => state.nights[n.key]).length;
  const rows = importBuffer.map((n, i) => {
    const isNew = !state.nights[n.key];
    return `<tr>
      <td><input type="checkbox" data-i="${i}" checked style="width:20px;height:20px"></td>
      <td>${S.shortLabel(n.key)}<div class="small"><bdi dir="ltr">${S.hhmm(n.bedAt)}</bdi> نوم · <bdi dir="ltr">${S.hhmm(n.wakeAt)}</bdi> صحوة</div></td>
      <td>${dur(n.asleep)}</td>
      <td>${n.deep != null ? dur(n.deep) : '—'}</td>
      <td>${isNew ? 'جديد' : 'موجود'}</td>
    </tr>`;
  }).join('');

  sheet.innerHTML = `<div class="in">
    <h2>${S.nightsWord(importBuffer.length)} من الملف</h2>
    <p class="small">${esc(fileName || '')} · ${ar(stats.objectsScanned || 0)} سجل مقروء</p>
    ${importBuffer.length ? `<table style="margin-top:16px">
      <thead><tr><th></th><th>الليلة</th><th>نوم</th><th>عميق</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>
      <p class="small" style="margin-top:12px">${ar(existing)} موجودة عندك — بتنحفظ ملاحظاتك وبتتحدث الأوقات من الملف.</p>`
    : `<p class="body" style="margin-top:16px">ما لقيت ولا سجل نوم في الملف.</p>`}
    ${warnings.length ? `<details><summary>ملاحظات القراءة (${ar(warnings.length)})</summary><div class="quote">${warnings.slice(0, 30).map((w) => esc(w)).join('\n')}</div></details>` : ''}
    ${guessed.length ? `<details><summary>حقول بتقدير (${ar(guessed.length)})</summary><div class="quote">${guessed.map((g) => esc(g)).join('\n')}</div></details>` : ''}
    <div style="margin-top:22px">
      ${importBuffer.length ? '<button class="primary" id="i_save">استورد المحدد</button>' : ''}
      <button class="quiet" id="i_cancel">إلغاء</button>
    </div>
  </div>`;
  document.body.appendChild(sheet);
  sheet.querySelector('#i_cancel').addEventListener('click', () => sheet.remove());
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.remove(); });
  const saveBtn = sheet.querySelector('#i_save');
  if (saveBtn) saveBtn.addEventListener('click', () => {
    const picked = [...sheet.querySelectorAll('input[type=checkbox]')].filter((c) => c.checked).map((c) => importBuffer[+c.dataset.i]);
    if (!picked.length) return flash('ما في شي محدد');
    let added = 0, updated = 0;
    for (const n of picked) {
      const rec = {
        bedAt: n.bedAt, wakeAt: n.wakeAt, asleep: n.asleep, inBed: n.inBed,
        deep: n.deep, rem: n.rem, awake: n.awake, latency: n.latency,
        efficiency: n.efficiency, score: n.score, episodes: n.episodes,
        napCount: n.napCount, source: 'huawei', sourcePath: n.sourcePath, notes: n.notes,
      };
      if (state.nights[n.key]) { Object.assign(state.nights[n.key], rec); updated++; }
      else { state.nights[n.key] = { ...rec, key: n.key }; added++; }
    }
    state.imports.push({ at: new Date().toISOString(), file: fileName || '', added, updated, guessed: guessed.slice(0, 20) });
    S.save(state);
    syncPushIfOn();
    sheet.remove();
    render();
    flash(`انستورد: ${ar(added)} جديد، ${ar(updated)} محدّث`);
  });
}

/* ---------------- reminders ---------------- */
function checkReminder() {
  const d = N.due(state);
  if (d) {
    reminder = d;
    if (view === 'home') render();
    N.systemNotify(d.title, d.body);
  }
}

document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'back') { view = 'home'; render(); window.scrollTo(0, 0); }
});

render();
CF.loadCoach().then(() => render());
checkReminder();
setInterval(checkReminder, 5 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminder(); });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
