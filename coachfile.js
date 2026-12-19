// coachfile.js — the coaching text is written by hand in coach.json and read here.
// The app never writes to coach.json. If the file or a night is missing, the app
// shows numbers alone: no invented advice.
const FILE = 'coach.json';
const LS = 'nomi.coach';

let cache = { version: 1, nights: {}, weeks: {}, commitments: [] };
const PERSONAL = 'nomi.coach.personal';   // his private coaching entries; never leaves the device
let loadedFrom = 'none';

export async function loadCoach() {
  try {
    const r = await fetch(`${FILE}?v=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j === 'object') {
        cache = { version: j.version || 1, nights: j.nights || {}, weeks: j.weeks || {}, commitments: j.commitments || [] };
        loadedFrom = 'network';
        try { localStorage.setItem(LS, JSON.stringify(cache)); } catch (e) {}
        return cache;
      }
    }
  } catch (e) {}
  try {
    const s = localStorage.getItem(LS);
    if (s) { cache = JSON.parse(s); loadedFrom = 'cache'; }
  } catch (e) {}
  return cache;
}

export const source = () => loadedFrom;

// entry for one sleep day, keyed by the date the night is counted as (YYYY-MM-DD)
function personal() {
  try { return JSON.parse(localStorage.getItem(PERSONAL) || '{}') || {}; } catch (e) { return {}; }
}

export function night(key) {
  if (!key) return null;
  const p = personal().nights || {};
  const e = p[key] || (cache.nights && cache.nights[key]);
  return e && typeof e === 'object' ? e : null;
}

// a coaching entry the parent writes and sends as a file or pasted text: stored locally, merged over the generic layer
export function importEntries(payload) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload); } catch (e) { return { ok: false, error: 'الملف مش JSON صالح' }; }
  }
  if (!data || typeof data !== 'object') return { ok: false, error: 'ما في محتوى' };
  const nights = data.nights && typeof data.nights === 'object' ? data.nights : {};
  const weeks = data.weeks && typeof data.weeks === 'object' ? data.weeks : {};
  const nightKeys = Object.keys(nights).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
  const weekKeys = Object.keys(weeks).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
  if (!nightKeys.length && !weekKeys.length) return { ok: false, error: 'ما في ولا مدخل بتاريخ صالح' };
  const cur = personal();
  const merged = {
    nights: { ...(cur.nights || {}) },
    weeks: { ...(cur.weeks || {}) },
    updatedAt: new Date().toISOString(),
  };
  for (const k of nightKeys) merged.nights[k] = nights[k];
  for (const k of weekKeys) merged.weeks[k] = weeks[k];
  localStorage.setItem(PERSONAL, JSON.stringify(merged));
  return { ok: true, nights: nightKeys.length, weeks: weekKeys.length };
}

export function personalCount() {
  const p = personal();
  return Object.keys(p.nights || {}).length + Object.keys(p.weeks || {}).length;
}

export function clearPersonal() {
  localStorage.removeItem(PERSONAL);
}

// entry for a week: any key date inside the window counts for that window
export function weekInWindow(keys) {
  const p = personal().weeks || {};
  for (const k of keys) {
    if (p[k]) return { key: k, ...p[k] };
    if (cache.weeks && cache.weeks[k]) return { key: k, ...cache.weeks[k] };
  }
  return null;
}

export function has(key) { return !!night(key); }

// the commitment set lives in coach.json too, so it can change without touching the app
export function commitments() {
  const d = cache.commitments;
  return Array.isArray(d) ? d.filter((x) => x && x.id && x.kind) : [];
}
