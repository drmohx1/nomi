// huawei.js — read a HUAWEI Health data export (password-protected ZIP, or extracted JSON/CSV)
// and map it onto night records.
//
// HUAWEI publishes no API and the export's internal shape is not documented. Everything below is a
// tolerant reader: it walks the whole JSON tree looking for sleep-shaped objects, and maps field names
// through synonym tables. Nothing is guessed silently — every guess is recorded in `warnings` and shown
// in the preview before anything is saved.

const START_KEYS = ['starttime', 'start_time', 'start', 'begintime', 'begin_time', 'bedtime', 'bed_time',
  'sleepstarttime', 'fallasleeptime', 'sleepstart', 'gotobedtime', 'inbedtime', 'onset', 'startdate',
  'starttimestamp', 'begin', 'from'];
const END_KEYS = ['endtime', 'end_time', 'end', 'wakeuptime', 'wakeup_time', 'getuptime', 'risetime',
  'enddate', 'endtimestamp', 'outbedtime', 'wakeuptimestamp', 'to', 'wakeup'];
const ASLEEP_KEYS = ['sleepduration', 'sleeptime', 'totalsleeptime', 'valid sleeptime', 'validsleeptime',
  'actualsleeptime', 'sleeptotal', 'asleepduration', 'sleep_minutes', 'sleepminutes', 'sleepdurationminutes',
  'sleepdurationms', 'totalsleep', 'sleep_duration'];
const INBED_KEYS = ['inbedduration', 'timeinbed', 'inbedtime', 'bedduration', 'totalduration', 'duration',
  'durationms', 'sleep_total_duration'];
const DEEP_KEYS = ['deepsleeptime', 'deeptime', 'deepduration', 'deepsleepduration', 'deep_minutes', 'deepsleep', 'deep'];
const LIGHT_KEYS = ['lightsleeptime', 'lighttime', 'lightduration', 'lightsleepduration', 'light_minutes', 'lightsleep', 'light'];
const REM_KEYS = ['remsleeptime', 'remtime', 'remduration', 'remsleepduration', 'dreamtime', 'dreamduration',
  'rem_minutes', 'remsleep', 'rem'];
const AWAKE_KEYS = ['awaketime', 'awakeduration', 'wakeduration', 'awake_minutes', 'waketimes', 'nightwaking',
  'awakedurationms', 'awakecount'];
const LATENCY_KEYS = ['latency', 'sleeplatency', 'fallasleepduration', 'timetofallasleep', 'onsetlatency'];
const EFF_KEYS = ['sleepefficiency', 'efficiency', 'sleep_efficiency'];
const SCORE_KEYS = ['sleepscore', 'score', 'sleep_score'];
const SEGMENT_KEYS = ['sleepsegments', 'segments', 'sleepstages', 'stages', 'sleepstagedata', 'sleepdetails', 'sleepstage'];

const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
// exact name first, then a prefix match so headers like "Sleep Duration(min)" still map
const has = (obj, list) => {
  const keys = Object.keys(obj);
  for (const k of keys) if (list.includes(norm(k))) return k;
  for (const k of keys) {
    const n = norm(k);
    if (n.length < 5) continue;
    if (list.some((l) => l.length >= 5 && n.startsWith(l))) return k;
  }
  return null;
};

/* ---------------- value parsing ---------------- */
export function toDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (!isFinite(v) || v <= 0) return null;
    if (v > 1e12) return new Date(v);            // epoch ms
    if (v > 1e9) return new Date(v * 1000);      // epoch seconds
    if (v > 1e8) return new Date(v);             // ms, small
    return null;
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^\d{13}$/.test(s)) return new Date(+s);
    if (/^\d{10}$/.test(s)) return new Date(+s * 1000);
    const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
      return isNaN(d) ? null : d;
    }
  }
  return null;
}

const NUM = (v) => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const m = v.replace(',', '.').match(/-?\d+(\.\d+)?/);
    return m ? +m[0] : null;
  }
  return null;
};

/**
 * Turn a raw duration into hours. The unit is inferred from the magnitude and the field name.
 * Returns {hours, guess} where guess is a human-readable note when the unit was inferred.
 */
export function toHours(v, fieldName = '') {
  const n = NUM(v);
  if (n == null || n <= 0) return { hours: null, guess: null };
  const f = norm(fieldName);
  if (/ms|millis/.test(f)) return { hours: n / 3.6e6, guess: null };
  if (/min/.test(f)) return { hours: n / 60, guess: null };
  if (/(hours|_h)/.test(f) && n <= 48) return { hours: n, guess: null };
  if (n <= 24) return { hours: n, guess: `«${fieldName}» = ${n} → ساعات` };
  if (n <= 1440) return { hours: n / 60, guess: `«${fieldName}» = ${n} → دقائق` };
  if (n <= 86400) return { hours: n / 3600, guess: `«${fieldName}» = ${n} → ثواني` };
  return { hours: n / 3.6e6, guess: `«${fieldName}» = ${n} → ميلي ثانية` };
}

const STAGE_MAP = {
  deep: 'deep', deepsleep: 'deep', 4: 'deep',
  rem: 'rem', dream: 'rem', 3: 'rem',
  light: 'light', lightsleep: 'light', 2: 'light',
  awake: 'awake', wake: 'awake', 1: 'awake',
};

/* ---------------- walking the export ---------------- */
function isSleepShaped(o, path = '') {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const s = has(o, START_KEYS), e = has(o, END_KEYS);
  const seg = has(o, SEGMENT_KEYS);
  const dur = has(o, ASLEEP_KEYS) || has(o, INBED_KEYS) || has(o, DEEP_KEYS) || has(o, REM_KEYS);
  const score = has(o, SCORE_KEYS);
  const hasStart = s && toDate(o[s]);
  const hasEnd = e && toDate(o[e]);
  if (seg && Array.isArray(o[seg]) && o[seg].length && o[seg].some((x) => x && typeof x === 'object' && has(x, START_KEYS))) return true;
  if (hasStart && (dur || score)) return true;
  // start+end alone is only a sleep record when the file itself says sleep: a step or workout
  // record has the same two time fields and must not be read as a night.
  if (hasStart && hasEnd && /sleep|نوم/i.test(path)) return true;
  return false;
}

function collect(obj, path, out, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 12) return;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => collect(v, `${path}[${i}]`, out, depth + 1));
    return;
  }
  if (isSleepShaped(obj, path)) {
    out.push({ obj, path });
    // a record's own segments are read as part of it; do not descend into it again
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') collect(v, path ? `${path}.${k}` : k, out, depth + 1);
  }
}

function stageTotals(segments) {
  let deep = 0, rem = 0, light = 0, awake = 0, total = 0;
  let first = null, last = null, named = 0;
  for (const s of segments) {
    if (!s || typeof s !== 'object') continue;
    const sk = has(s, START_KEYS), ek = has(s, END_KEYS);
    const a = toDate(s[sk]), b = toDate(s[ek]);
    if (!a || !b || b <= a) continue;
    const h = (b - a) / 3600e3;
    total += h;
    if (!first || a < first) first = a;
    if (!last || b > last) last = b;
    const tk = ['type', 'stage', 'sleepType', 'sleep_type', 'level', 'state', 'sleepStage']
      .map((n) => Object.keys(s).find((k) => norm(k) === norm(n))).find(Boolean);
    const raw = tk ? s[tk] : null;
    const mapped = raw == null ? null : STAGE_MAP[norm(String(raw))] || STAGE_MAP[Number(raw)];
    if (mapped) {
      named++;
      if (mapped === 'deep') deep += h;
      else if (mapped === 'rem') rem += h;
      else if (mapped === 'light') light += h;
      else awake += h;
    }
  }
  return { deep, rem, light, awake, total, first, last, named };
}

/** Map one sleep-shaped object to a raw episode (times + durations), with notes on what was guessed. */
function mapRecord(o, path, warnings) {
  const notes = [];
  const sKey = has(o, START_KEYS), eKey = has(o, END_KEYS);
  let start = sKey ? toDate(o[sKey]) : null;
  let end = eKey ? toDate(o[eKey]) : null;
  let inBed = null, asleep = null, deep = null, rem = null, awake = null, latency = null, eff = null, score = null;

  // segments are the most reliable source when present
  const segKey = has(o, SEGMENT_KEYS);
  let segInfo = null;
  if (segKey && Array.isArray(o[segKey]) && o[segKey].length) {
    segInfo = stageTotals(o[segKey]);
    if (segInfo.total > 0) {
      if (!start) start = segInfo.first;
      if (!end) end = segInfo.last;
      inBed = (segInfo.last - segInfo.first) / 3600e3;
      if (segInfo.named) {
        asleep = segInfo.deep + segInfo.rem + segInfo.light;
        deep = segInfo.deep; rem = segInfo.rem; awake = segInfo.awake;
      } else {
        asleep = segInfo.total - segInfo.awake;
        notes.push('مراحل النوم في الملف أرقام بلا تسمية — ما حسبت العميق/REM، بس مجموع النوم');
      }
    }
  }

  const durFields = {};
  for (const [list, name] of [[ASLEEP_KEYS, 'asleep'], [INBED_KEYS, 'inBed'], [DEEP_KEYS, 'deep'],
    [LIGHT_KEYS, 'light'], [REM_KEYS, 'rem'], [AWAKE_KEYS, 'awake'], [LATENCY_KEYS, 'latency']]) {
    const k = has(o, list);
    if (!k) continue;
    const { hours, guess } = toHours(o[k], k);
    if (guess) notes.push(guess);
    if (hours == null) continue;
    durFields[name] = hours;
  }
  if (durFields.asleep != null) {
    if (asleep == null) asleep = durFields.asleep;
    else if (Math.abs(durFields.asleep - asleep) > Math.max(0.4, asleep * 0.2)) {
      notes.push(`مدة النوم المعلنة (${durFields.asleep.toFixed(2)} س) مختلفة عن مجموع المراحل (${asleep.toFixed(2)} س) — اعتمدت مجموع المراحل`);
    }
  }
  if (durFields.inBed != null) {
    if (inBed == null) inBed = durFields.inBed;
  }
  if (deep == null && durFields.deep != null) deep = durFields.deep;
  if (rem == null && durFields.rem != null) rem = durFields.rem;
  if (awake == null && durFields.awake != null) awake = durFields.awake;
  if (durFields.latency != null) latency = durFields.latency;

  const effKey = has(o, EFF_KEYS);
  if (effKey) {
    const v = NUM(o[effKey]);
    if (v != null && v > 0 && v <= 1) eff = v * 100;
    else if (v != null && v > 1 && v <= 100) eff = v;
  }
  const scoreKey = has(o, SCORE_KEYS);
  if (scoreKey) score = NUM(o[scoreKey]);

  if (!start || !end || end <= start) {
    // last resort: derive the end from inBed
    if (start && inBed) end = new Date(start.getTime() + inBed * 3600e3);
    else return null;
  }
  if (inBed == null) inBed = (end - start) / 3600e3;
  if (asleep == null) asleep = inBed - (awake || 0) - (latency || 0);
  if (asleep == null || asleep <= 0) asleep = inBed;
  if (asleep > inBed) asleep = inBed;

  const episode = {
    bedAt: start.toISOString(), wakeAt: end.toISOString(),
    inBed: round2(inBed), asleep: round2(asleep),
    deep: deep != null ? round2(deep) : null,
    rem: rem != null ? round2(rem) : null,
    awake: awake != null ? round2(awake) : null,
    latency: latency != null ? round2(latency) : null,
    efficiency: eff != null ? Math.round(eff) : null,
    score, path, notes,
  };
  if (inBed < 0.4 || inBed > 26) {
    warnings.push(`سجل في ${path} مدة غير معقولة (${inBed.toFixed(1)} س) — تجاهلته`);
    return null;
  }
  return episode;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Group episodes by the date the person woke up; the longest episode is the main sleep. */
export function groupNights(episodes, dayStart = 4) {
  const byKey = new Map();
  for (const ep of episodes) {
    const t = new Date(ep.bedAt).getTime() - (Number(dayStart) || 0) * 3600e3;
    const w = new Date(t);
    const key = `${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(ep);
  }
  const out = [];
  for (const [key, eps] of byKey) {
    eps.sort((a, b) => b.inBed - a.inBed);
    const main = eps[0];
    const totalAsleep = eps.reduce((s, e) => s + e.asleep, 0);
    const deep = eps.some((e) => e.deep != null) ? eps.reduce((s, e) => s + (e.deep || 0), 0) : null;
    const rem = eps.some((e) => e.rem != null) ? eps.reduce((s, e) => s + (e.rem || 0), 0) : null;
    const awake = eps.some((e) => e.awake != null) ? eps.reduce((s, e) => s + (e.awake || 0), 0) : null;
    out.push({
      key,
      bedAt: main.bedAt,
      wakeAt: main.wakeAt,
      asleep: round2(totalAsleep),
      inBed: round2(main.inBed),
      deep: deep != null ? round2(deep) : null,
      rem: rem != null ? round2(rem) : null,
      awake: awake != null ? round2(awake) : null,
      latency: main.latency,
      efficiency: main.efficiency,
      score: main.score,
      episodes: eps,
      source: 'huawei',
      sourcePath: main.path,
      notes: [...new Set(eps.flatMap((e) => e.notes))],
      napCount: eps.length - 1,
    });
  }
  out.sort((a, b) => (a.key < b.key ? -1 : 1));
  return out;
}

/* ---------------- CSV ---------------- */
function splitCsvLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === '\t' || c === ';') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    if (cells.length < 2) continue;
    const o = {};
    header.forEach((h, j) => { if (h) o[h] = cells[j]; });
    rows.push(o);
  }
  return rows;
}

/* ---------------- public API ---------------- */
/**
 * Read a File (zip / json / csv) into text entries.
 * Uses zip.js for ZIP archives, including password-protected ones (ZipCrypto and AES).
 */
export async function collectTexts(file, password) {
  const name = (file.name || '').toLowerCase();
  const warnings = [];
  const entries = [];

  const addText = (n, text) => {
    const lower = n.toLowerCase();
    if (lower.endsWith('.json') || lower.endsWith('.csv')) entries.push({ name: n, text });
  };

  if (name.endsWith('.zip')) {
    const zipLib = (typeof window !== 'undefined' && window.zip) || null;
    if (!zipLib) throw new Error('مكتبة فك الضغط مش محمّلة');
    const reader = new zipLib.ZipReader(new zipLib.BlobReader(file), { useWebWorkers: false });
    let list;
    try {
      list = await reader.getEntries();
    } catch (e) {
      await reader.close();
      throw new Error('ما قدرت أفتح الملف: ' + (e && e.message ? e.message : e));
    }
    let badPassword = false;
    for (const entry of list) {
      if (entry.directory) continue;
      if (badPassword) continue;
      if (!/\.(json|csv|txt)$/i.test(entry.filename)) continue;
      if (entry.uncompressedSize > 40 * 1024 * 1024) { warnings.push(`${entry.filename}: كبير كتير، تجاهلته`); continue; }
      try {
        const text = await entry.getData(new zipLib.TextWriter(), password ? { password } : undefined);
        addText(entry.filename, text);
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (/invalid password/i.test(msg)) {
          if (!badPassword) warnings.push('الباسوورد غلط — الملف مشفّر وما انفتح');
          badPassword = true;
        } else if (/password/i.test(msg) || /encrypted/i.test(msg)) {
          warnings.push(`${entry.filename}: مشفّر — بدها الباسوورد`);
        } else {
          warnings.push(`${entry.filename}: ما انقرأ (${msg})`);
        }
      }
    }
    await reader.close();
  } else {
    const text = await file.text();
    addText(file.name || 'data.json', text);
  }
  return { entries, warnings };
}

/** Parse the collected texts into candidate nights, with the notes that belong to them. */
export function parseSleep(entries, dayStart = 4) {
  const warnings = [];
  const episodes = [];
  let objectsScanned = 0, filesUsed = 0;

  for (const { name, text } of entries) {
    const lower = name.toLowerCase();
    try {
      if (lower.endsWith('.csv')) {
        const rows = parseCsv(text);
        const hit = rows.filter((r) => isSleepShaped(r, name));
        if (!hit.length) continue;
        filesUsed++;
        for (const r of hit) {
          objectsScanned++;
          const ep = mapRecord(r, `${name} (صف)`, warnings);
          if (ep) episodes.push(ep);
        }
        continue;
      }
      const json = JSON.parse(text);
      const found = [];
      collect(json, '', found);
      if (!found.length) continue;
      filesUsed++;
      for (const { obj, path } of found) {
        objectsScanned++;
        const ep = mapRecord(obj, `${name}${path ? ' › ' + path : ''}`, warnings);
        if (ep) episodes.push(ep);
      }
    } catch (e) {
      warnings.push(`${name}: ما انقرأ كـJSON/CSV (${(e && e.message) || e})`);
    }
  }

  const nights = groupNights(episodes, dayStart);
  const guessed = new Set();
  nights.forEach((n) => n.notes.forEach((x) => guessed.add(x)));
  return { nights, warnings, stats: { objectsScanned, filesUsed, entries: entries.length }, guessed: [...guessed] };
}
