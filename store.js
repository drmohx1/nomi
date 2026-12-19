// store.js — data model + localStorage. Nothing leaves the device except an export the user asks for.
const KEY = 'sleepcoach_v1';

export const DEFAULTS = () => ({
  v: 1,
  target: 7.5,          // hours of sleep he is aiming for
  dayStart: 4,          // a wake time before this hour counts toward the previous day; the data can move it
  nights: {},           // key 'YYYY-MM-DD' (date he woke) -> night record
  open: null,           // { bedAt: ISO } while he is asleep and has not logged the wake
  imports: [],          // audit of imports (file name, counts, guessed fields)
  journal: {},          // key 'YYYY-MM-DD' -> {done, improve, more, updatedAt}; his words, never scored
  fajr: '05:00',        // Fajr he prays at; manual for now, it drifts through the year
  settings: { warnHoursBeforeBed: 6 }
});

// a night belongs to the local date he woke, not to whatever key it was stored under.
// One repair at load: a key that disagrees with its own wakeAt is moved, never duplicated.
function rekeyNights(state) {
  const nights = state.nights || {};
  for (const k of Object.keys(nights)) {
    const n = nights[k];
    if (!n || !n.wakeAt) continue;
    const d = new Date(n.wakeAt);
    if (isNaN(d)) continue;
    const want = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (want === k) continue;
    if (nights[want]) { delete nights[k]; continue; }
    nights[want] = { ...n, key: want };
    delete nights[k];
  }
  state.nights = nights;
  return state;
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS();
    const d = JSON.parse(raw);
    const state = { ...DEFAULTS(), ...d, settings: { ...DEFAULTS().settings, ...(d.settings || {}) } };
    return rekeyNights(state);
  } catch (e) {
    console.error('load failed', e);
    return DEFAULTS();
  }
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
  try { window.dispatchEvent(new CustomEvent('nomi:saved')); } catch (e) { /* no window in tests */ }
  return state;
}

/* ---------- small helpers ---------- */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
// numbers render as Western digits: at display size the Arabic-Indic zero (a dot) reads as a truncated digit
export const ar = (s) => String(s);

export const pad = (n) => String(n).padStart(2, '0');

export function hhmm(d) {
  const x = d instanceof Date ? d : new Date(d);
  return ar(pad(x.getHours()) + ':' + pad(x.getMinutes()));
}

/** ASCII HH:MM — the only form an <input type="time"> accepts */
export function hhmm24(d) {
  const x = d instanceof Date ? d : new Date(d);
  return pad(x.getHours()) + ':' + pad(x.getMinutes());
}

/** Arabic plural for a night count: ١ ليلة، ليلتين، ٣ ليالٍ، ١١ ليلة */
export function nightsWord(n) {
  if (n === 1) return 'ليلة واحدة';
  if (n === 2) return 'ليلتين';
  if (n >= 3 && n <= 10) return `${ar(n)} ليالٍ`;
  return `${ar(n)} ليلة`;
}

/** the sleep-day a moment belongs to: shift back by the day-start hour, then take the date */
export function sleepDayKey(iso, dayStart = 4) {
  const t = new Date(iso).getTime() - (Number(dayStart) || 0) * 3600e3;
  return dateKey(new Date(t));
}

export function dateKey(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

export function keyToDate(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

export function dayLabel(k) {
  const d = keyToDate(k);
  return `${DAYS[d.getDay()]} ${ar(d.getDate())} ${MONTHS[d.getMonth()]}`;
}

export function shortLabel(k) {
  const d = keyToDate(k);
  return ar(d.getDate()) + '/' + ar(d.getMonth() + 1);
}

/** minutes since midnight of an ISO string, in local time */
export function minsOfDay(iso) {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

/** build an absolute Date from a date key + 'HH:MM' clock time */
export function atClock(dateKeyStr, hhmmStr) {
  const [y, m, d] = dateKeyStr.split('-').map(Number);
  const [H, M] = hhmmStr.split(':').map(Number);
  return new Date(y, m - 1, d, H, M, 0, 0);
}

/** resolve a bedtime/wake pair typed as clock times into absolute dates (wake after bed) */
export function resolvePair(bedClock, wakeClock, wakeDateKey) {
  const wake = atClock(wakeDateKey, wakeClock);
  let bed = atClock(wakeDateKey, bedClock);
  if (bed >= wake) bed = new Date(bed.getTime() - 24 * 3600e3);
  return { bed, wake };
}

// durations are never written as clock times: 6 س 12 د, never 6:12
// Every duration is ONE isolated LTR run: the digits and their unit cannot be
// reordered by the surrounding Arabic, so "2 س 22 د" always reads 2, then س, then 22, then د.
const LRI = '\u2066', PDI = '\u2069';
const ISO = (t) => LRI + t + PDI;
// each token is its own isolate, so the digits and their unit keep their order
// even when an Arabic sentence runs right to left around them
const TOK = (t) => LRI + t + PDI;
const NB = '\u00A0';

export function fmtDur(hours) {
  if (hours == null || !isFinite(hours)) return '—';
  const total = Math.round(Math.abs(hours) * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h && m) return ISO(TOK(ar(h)) + NB + TOK('س') + NB + TOK(ar(m)) + NB + TOK('د'));
  if (h) return ISO(TOK(ar(h)) + NB + TOK('س'));
  return ISO(TOK(ar(m)) + NB + TOK('د'));
}

export function fmtDurLong(hours) {
  if (hours == null || !isFinite(hours)) return '—';
  const total = Math.round(Math.abs(hours) * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const sign = hours < 0 ? '−' : '';
  if (h && m) return ISO(TOK(sign + ar(h)) + NB + TOK('س') + NB + TOK(ar(m)) + NB + TOK('د'));
  if (h) return ISO(TOK(sign + ar(h)) + NB + TOK('س'));
  return ISO(TOK(sign + ar(m)) + NB + TOK('د'));
}

export function fmtSigned(hours) {
  if (hours == null || !isFinite(hours)) return '—';
  const s = hours > 0 ? '+' : hours < 0 ? '−' : '';
  return s + fmtDurLong(Math.abs(hours)).replace('−', '');
}

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/* ---------- night records ---------- */
/**
 * A night record:
 * {
 *   key, bedAt, wakeAt,                       // ISO strings
 *   asleep, inBed,                            // hours (may be null when unknown)
 *   deep, rem, awake, latency,                // hours, when the source has them
 *   efficiency,                               // 0..100 or null
 *   felt,                                     // 1..5 or null
 *   caffeineCups, caffeineAt, screenMin,      // optional manual context
 *   source: 'manual'|'huawei', episodes: [],  // episodes for imported multi-part sleep
 *   note
 * }
 */
export function putNight(state, night, oldKey = null) {
  // the night belongs to the day he woke on: the last wake of a split night decides it
  const key = sleepDayKey(night.wakeAt || night.bedAt, state.dayStart);
  night.key = key;
  if (oldKey && oldKey !== key) delete state.nights[oldKey];
  const prev = state.nights[key];
  night.savedAt = new Date().toISOString();
  state.nights[key] = { ...prev, ...night };
  if (state.open && new Date(night.wakeAt) >= new Date(state.open.bedAt)) state.open = null;
  return state.nights[key];
}

export function sortedNights(state) {
  return Object.values(state.nights).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function nightsWithin(state, days, now = new Date()) {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const ck = dateKey(cutoff);
  return sortedNights(state).filter((n) => n.key >= ck);
}

export function deleteNight(state, key) {
  delete state.nights[key];
  return state;
}
