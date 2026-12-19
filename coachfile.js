// coachfile.js — the coaching text is written by hand in coach.json and read here.
// The app never writes to coach.json. If the file or a night is missing, the app
// shows numbers alone: no invented advice.
const FILE = 'coach.json';
const LS = 'nomi.coach';

let cache = { version: 1, nights: {}, weeks: {}, commitments: [] };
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
export function night(key) {
  if (!key) return null;
  const e = cache.nights && cache.nights[key];
  return e && typeof e === 'object' ? e : null;
}

// entry for a week: any key date inside the window counts for that window
export function weekInWindow(keys) {
  if (!cache.weeks) return null;
  for (const k of keys) if (cache.weeks[k]) return { key: k, ...cache.weeks[k] };
  return null;
}

export function has(key) { return !!night(key); }

// the commitment set lives in coach.json too, so it can change without touching the app
export function commitments() {
  const d = cache.commitments;
  return Array.isArray(d) ? d.filter((x) => x && x.id && x.kind) : [];
}
