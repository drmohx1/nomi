// ocr.js — read a HUAWEI Health sleep screenshot in the browser.
//
// Tesseract.js runs on-device (wasm); the image never leaves the phone. The parser below turns OCR text
// into candidate fields and gives each one a confidence. Only fields read with confidence are prefilled;
// anything ambiguous is left blank for the user to confirm.
//
// Everything about the screen layout is inferred from the text: labels in Arabic or English, times with
// Arabic-Indic digits and Arabic meridiem markers (ص/م), and durations written as "٧ س ٤٥ د" / "7h 45m" /
// "7:45" / "450 دقيقة".

let workerPromise = null;
let progressCb = null;

export function setProgress(fn) { progressCb = fn; }

async function getWorker() {
  if (workerPromise) return workerPromise;
  workerPromise = (async () => {
    if (!window.Tesseract) throw new Error('محرك القراءة مش محمّل');
    const worker = await window.Tesseract.createWorker(['ara', 'eng'], 1, {
      workerPath: 'vendor/tess/worker.min.js',
      corePath: 'vendor/tess/',
      langPath: 'vendor/tess',
      gzip: true,
      cacheMethod: 'none',
      logger: (m) => { if (progressCb) progressCb(m); },
    });
    await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
    return worker;
  })();
  return workerPromise;
}

export async function recognize(imageFile) {
  const worker = await getWorker();
  const { data } = await worker.recognize(imageFile);
  return { text: data.text || '', confidence: data.confidence || 0 };
}

/* ---------------- text normalisation ---------------- */
const DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

export function normalize(raw) {
  let s = String(raw || '').toLowerCase();
  s = s.replace(/[\u064B-\u0652\u0670\u0640]/g, '');        // tashkeel + tatweel
  s = s.replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d] || d);
  s = s.replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
  s = s.replace(/[٫،؛]/g, ':').replace(/[.\u060C]/g, '.');    // Arabic separators
  s = s.replace(/[\u200e\u200f\u202a-\u202e]/g, '');
  return s;
}

/* ---------------- tokens ---------------- */
const MERIDIEM = { 'ص': 'am', 'صباحا': 'am', 'صباح': 'am', 'am': 'am', 'a.m': 'am', 'م': 'pm', 'مساء': 'pm', 'مساءا': 'pm', 'pm': 'pm', 'p.m': 'pm' };

function findTimes(text) {
  const out = [];
  const re = /(\d{1,2})\s*[:٫.;,]\s*(\d{2})(?!\d)\s*(am|pm|a\.m|p\.m|صباحا|صباح|مساء|مساءا|ص|م)?/gi;
  let m;
  while ((m = re.exec(text))) {
    let h = +m[1], mi = +m[2];
    if (mi > 59 || h > 24) continue;
    const mer = m[3] ? MERIDIEM[m[3].toLowerCase().replace(/\s/g, '')] : null;
    let hour = h;
    if (mer === 'pm' && h < 12) hour = h + 12;
    if (mer === 'am' && h === 12) hour = 0;
    out.push({
      raw: m[0].trim(), index: m.index, mins: (hour % 24) * 60 + mi,
      hour, mer, hasMer: !!mer,
    });
  }
  return out;
}

function findDurations(text) {
  const out = [];
  // "7 س 45 د" / "7h 45m" / "7 ساعات و 45 دقيقة"
  const re1 = /(\d{1,2})\s*(?:س|ساعه|ساعات|h|hr|hrs|hour|hours)\s*(?:و\s*)?(\d{1,2})?\s*(?:د|دقيقه|دقائق|m|min|mins|minute|minutes)?/gi;
  let m;
  while ((m = re1.exec(text))) {
    const h = +m[1];
    const mi = m[2] ? +m[2] : 0;
    if (mi > 59 || h > 24) continue;
    out.push({ raw: m[0].trim(), index: m.index, hours: h + mi / 60, kind: 'hm' });
  }
  // "450 دقيقة" / "450 min"
  const re2 = /(\d{1,3})\s*(?:دقيقه|دقائق|min|mins|minute|minutes)\b/gi;
  while ((m = re2.exec(text))) {
    const v = +m[1];
    if (v < 20 || v > 900) continue;
    out.push({ raw: m[0].trim(), index: m.index, hours: v / 60, kind: 'min' });
  }
  return out;
}

function findNumbers(text) {
  const out = [];
  const re = /(?<![\d:.])(\d{1,3})(?:[.,](\d))?(?![\d:])/g;
  let m;
  while ((m = re.exec(text))) {
    out.push({ raw: m[0], index: m.index, value: +m[1] + (m[2] ? +m[2] / 10 : 0) });
  }
  return out;
}

/* ---------------- labels ---------------- */
const LABELS = {
  bed: ['وقت النوم', 'بدا النوم', 'بدايه النوم', 'ذهبت للنوم', 'وقت الذهاب للنوم', 'نمت الساعه', 'النوم', 'bedtime', 'bed time', 'fell asleep', 'sleep start', 'went to bed'],
  wake: ['وقت الاستيقاظ', 'الاستيقاظ', 'استيقظت', 'وقت النهوض', 'صحوت', 'wake up', 'wakeup', 'woke up', 'wake time', 'awakening', 'got up'],
  total: ['اجمالي النوم', 'مده النوم', 'وقت النوم الفعلي', 'النوم الفعلي', 'اجمالي وقت النوم', 'night sleep', 'total sleep', 'sleep duration', 'total time asleep', 'time asleep', 'asleep'],
  deep: ['النوم العميق', 'العميق', 'deep sleep', 'deep'],
  light: ['النوم الخفيف', 'الخفيف', 'light sleep', 'light'],
  rem: ['حركه العين السريعه', 'نوم حركه العين السريعه', 'rem sleep', 'rem'],
  awake: ['مستيقظ', 'اليقظه', 'وقت اليقظه', 'awake', 'awake time'],
  woke: ['times woke up', 'woke up times', 'عدد مرات الاستيقاظ'],
  hr: ['avg hr', 'average heart rate', 'متوسط النبض'],
  hrv: ['avg hrv', 'hrv'],
  spo2: ['avg spo2', 'spo2', 'oxygen saturation', 'الاكسجين'],
  rr: ['avg respiratory rate', 'respiratory rate', 'معدل التنفس'],
  score: ['درجه النوم', 'نقاط النوم', 'تقييم النوم', 'sleep score', 'score'],
  eff: ['كفاءه النوم', 'كفاءه', 'sleep efficiency', 'efficiency'],
};

function labelHits(text) {
  const hits = [];
  for (const [field, list] of Object.entries(LABELS)) {
    for (const label of list) {
      let idx = 0;
      const needle = label;
      while ((idx = text.indexOf(needle, idx)) !== -1) {
        hits.push({ field, label, index: idx });
        idx += needle.length;
      }
    }
  }
  return hits;
}

/* pick the token of `tokens` nearest to `pos` that is still unused */
function nearest(tokens, pos, used, maxDist = 90) {
  let best = null, bestD = Infinity;
  for (const t of tokens) {
    if (used.has(t)) continue;
    const d = Math.abs(t.index - pos);
    if (d < bestD) { bestD = d; best = t; }
  }
  if (!best || bestD > maxDist) return null;
  return { token: best, dist: bestD };
}

const hm = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/**
 * Parse OCR text into sleep fields with per-field confidence.
 * Matching is line-aware: a label takes the value on its own line (after the label first, then before),
 * and only falls back to the next line when its own line carries no value. That is how a HUAWEI card
 * lays out ("Night sleep" on one line, "5h 48 min" under it) without letting one label steal another's number.
 */
export function parseSleepScreen(rawText) {
  const text = normalize(rawText);
  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  // offsets so a line's tokens can be compared with label positions
  let offset = 0;
  const lineStarts = lines.map((l) => { const s0 = offset; offset += l.length + 1; return s0; });
  const flat = lines.join('\n');

  const lineTokens = lines.map((l, i) => {
    const base = lineStarts[i];
    const times = findTimes(l).map((t) => ({ ...t, index: t.index + base, line: i }));
    const durs = findDurations(l).map((t) => ({ ...t, index: t.index + base, line: i }));
    const nums = findNumbers(l).map((t) => ({ ...t, index: t.index + base, line: i }));
    return { times, durs, nums };
  });

  const hits = [];
  lines.forEach((l, i) => {
    for (const h of labelHits(l)) hits.push({ ...h, index: h.index + lineStarts[i], line: i });
  });
  hits.sort((a, b) => a.index - b.index);

  const usedT = new Set(), usedD = new Set(), usedN = new Set();
  const fields = {};
  const notes = [];
  const setField = (field, value, conf, source) => {
    if (fields[field] && fields[field].conf === 'high') return;
    fields[field] = { value, conf, source };
  };

  const pick = (kind, lineIdx, posInLine, allowNext) => {
    const store = kind === 'time' ? usedT : kind === 'dur' ? usedD : usedN;
    const key = kind === 'time' ? 'times' : kind === 'dur' ? 'durs' : 'nums';
    const scan = (li) => {
      const toks = (lineTokens[li] && lineTokens[li][key]) || [];
      const free = toks.filter((t) => !store.has(t));
      if (!free.length) return null;
      const after = free.filter((t) => t.index >= posInLine);
      const pool = after.length ? after : free;
      pool.sort((a, b) => Math.abs(a.index - posInLine) - Math.abs(b.index - posInLine));
      return pool[0];
    };
    let t = scan(lineIdx);
    if (!t && allowNext) {
      // the value may sit under the label; skip a line only when it carries no digits at all
      for (let k = 1; k <= 2 && !t; k++) {
        const li = lineIdx + k;
        if (!lines[li]) break;
        if (/\d/.test(lines[li])) { t = scan(li); break; }
      }
    }
    if (t) store.add(t);
    return t || null;
  };

  const pickDurNear = (lineIdx, posInLine) => {
    for (let k = 1; k <= 3; k++) {
      const li = lineIdx + k;
      if (!lines[li]) break;
      const toks = (lineTokens[li] && lineTokens[li].durs) || [];
      const free = toks.filter((t) => !usedD.has(t));
      if (free.length) {
        free.sort((a, b) => Math.abs(a.index - posInLine) - Math.abs(b.index - posInLine));
        usedD.add(free[0]);
        return free[0];
      }
    }
    return null;
  };

  for (const h of hits) {
    const posInLine = lineStarts[h.line] + h.label.length;
    if (h.field === 'bed' || h.field === 'wake') {
      if (fields[h.field] && fields[h.field].conf === 'high') continue;
      const t = pick('time', h.line, h.index, true);
      if (!t) continue;
      const ambiguous = !t.hasMer && t.hour <= 12 && t.hour >= 1;
      setField(h.field, t.mins, ambiguous ? 'med' : 'high', h.label);
      if (ambiguous) notes.push(`«${h.label}» ظهر بلا صباح/مساء — أكّدها`);
    } else if (['total', 'deep', 'light', 'rem', 'awake'].includes(h.field)) {
      if (fields[h.field] && fields[h.field].conf === 'high') continue;
      if (h.field === 'total') {
        let tt0 = pick('dur', h.line, h.index, false) || pickDurNear(h.line, h.index);
        if (tt0) { setField('total', tt0.hours, 'high', h.label); continue; }
        const tt1 = pick('time', h.line, h.index, true);
        if (tt1) {
          setField('total', tt1.mins / 60, 'med', h.label + ' (\u0645\u0643\u062a\u0648\u0628\u0629 \u0643\u0648\u0642\u062a)');
          notes.push('\u0645\u062f\u0629 \u0627\u0644\u0646\u0648\u0645 \u0645\u0642\u0631\u0648\u0621\u0629 \u0643\u0648\u0642\u062a \u2014 \u0623\u0643\u062f\u0647\u0627');
        }
        continue;
      }
      const t = pick('dur', h.line, h.index, true);
      if (t) {
        setField(h.field, t.hours, 'high', h.label);
        continue;
      }
      if (h.field === 'total') {
        const tt = pick('time', h.line, h.index, true);
        if (tt) {
          setField('total', tt.mins / 60, 'med', h.label + ' (مكتوبة كوقت)');
          notes.push(`مدة النوم مقروءة كـ«${tt.raw}» — أكّدها`);
        }
      }
    } else if (h.field === 'score' || h.field === 'eff') {
      if (fields[h.field]) continue;
      const n = pick('num', h.line, h.index, true);
      if (!n) continue;
      const v = n.value;
      if (h.field === 'score' && v >= 1 && v <= 100) setField('score', v, 'high', h.label);
      if (h.field === 'eff' && v >= 1 && v <= 100) setField('eff', v, 'high', h.label);
    }
  }

  // the big score at the top of a HUAWEI screen reads "<n> points"; only a clean line counts
  if (!fields.score) {
    for (const l of lines.slice(0, 8)) {
      if (/continuity|quality|better than/i.test(l)) continue;
      const m = l.match(/^(\d{1,3})\s*points/i) || l.match(/(?:^|\s)(\d{1,3})\s*points/i);
      if (m) {
        const v = +m[1];
        if (v >= 1 && v <= 100) { setField('score', v, 'med', 'سطر النقاط بالأعلى'); break; }
      }
    }
  }

  // extra metrics the screen carries (stored, not used in the maths).
  // Units do the disambiguating: two columns of numbers sit side by side on this screen.
  const extras = {};
  const unitNear = (labelRe, unitRe) => {
    const lab = flat.match(labelRe);
    if (!lab) return null;
    const re = new RegExp(unitRe.source, 'gi');
    let m, best = null, bestD = Infinity;
    while ((m = re.exec(flat))) {
      const d = Math.abs(m.index - lab.index);
      if (d < bestD) { bestD = d; best = +m[1]; }
    }
    return bestD <= 80 ? best : null;
  };
  const setX = (k, v) => { if (v != null && isFinite(v)) extras[k] = v; };
  setX('wokeCount', unitNear(/times woke up/i, /(\d{1,2})\s*times/i));
  setX('hr', unitNear(/avg hr\b/i, /(\d{2,3})\s*bpm/i));
  setX('hrv', unitNear(/avg hrv/i, /(\d{1,3})\s*ms\b/i));
  setX('spo2', unitNear(/avg spo\w*/i, /(\d{2,3})\s*%/i));
  setX('rr', unitNear(/respiratory rate/i, /(\d{1,2})\s*brpm/i));
  setX('continuity', unitNear(/deep sleep continuity/i, /(\d{1,3})\s*points/i));

  // if bed/wake are missing, pair the remaining clock times by a plausible sleep length
  const freeTimes = [];
  lineTokens.forEach((lt) => lt.times.forEach((t) => { if (!usedT.has(t)) freeTimes.push(t); }));
  if ((!fields.bed || !fields.wake) && freeTimes.length >= 2) {
    const pairs = [];
    for (let i = 0; i < freeTimes.length; i++) {
      for (let j = 0; j < freeTimes.length; j++) {
        if (i === j) continue;
        const a = freeTimes[i].mins, b = freeTimes[j].mins;
        const len = (((b - a) + 1440) % 1440) / 60;
        if (len >= 2 && len <= 16) pairs.push({ a: freeTimes[i], b: freeTimes[j], len, score: Math.abs(len - 7.75) });
      }
    }
    pairs.sort((x, y) => x.score - y.score);
    if (pairs.length) {
      const p = pairs[0];
      if (!fields.bed) setField('bed', p.a.mins, 'low', 'تخمين من ترتيب الأوقات');
      if (!fields.wake) setField('wake', p.b.mins, 'low', 'تخمين من ترتيب الأوقات');
      notes.push('وقت النوم/الاستيقاظ ما انلقى جنبهم عنوان — رتّبتهم من الأوقات الظاهرة، بدها تأكيد');
    }
  }

  const bedM = fields.bed ? fields.bed.value : null;
  const wakeM = fields.wake ? fields.wake.value : null;
  let spanH = null;
  if (bedM != null && wakeM != null) spanH = (((wakeM - bedM) + 1440) % 1440) / 60;

  if (!fields.total && spanH && spanH >= 1) setField('total', spanH, 'med', 'محسوبة من وقتي النوم والاستيقاظ');
  const parts = ['deep', 'light', 'rem'].filter((f) => fields[f]);
  if (!fields.total && parts.length >= 2) {
    const sum = parts.reduce((s, f) => s + fields[f].value, 0);
    if (sum >= 1) setField('total', sum, 'med', 'مجموع المراحل');
  }
  if (fields.total && !fields.rem && fields.deep && fields.light) {
    const remH = fields.total.value - fields.deep.value - fields.light.value;
    if (remH > 0.1 && remH < fields.total.value) {
      setField('rem', remH, 'med', '\u0645\u062d\u0633\u0648\u0628 \u0645\u0646 \u0627\u0644\u0628\u0627\u0642\u064a');
      notes.push('REM \u0645\u0627 \u0627\u0646\u0642\u0631\u0623 \u0645\u0646 \u0627\u0644\u0635\u0648\u0631\u0629\u060c \u0648\u0627\u0646\u062d\u0633\u0628 \u0645\u0646 \u0627\u0644\u0625\u062c\u0645\u0627\u0644\u064a \u0645\u0646\u0632\u0648\u0639 \u0627\u0644\u0639\u0645\u064a\u0642 \u0648\u0627\u0644\u062e\u0641\u064a\u0641');
    }
  }
  if (fields.total && !fields.light && fields.deep && fields.rem) {
    const lightH = fields.total.value - fields.deep.value - fields.rem.value;
    if (lightH > 0.1 && lightH < fields.total.value) {
      setField('light', lightH, 'med', '\u0645\u062d\u0633\u0648\u0628 \u0645\u0646 \u0627\u0644\u0628\u0627\u0642\u064a');
    }
  }
  if (fields.total && spanH && Math.abs(fields.total.value - spanH) > Math.max(0.75, spanH * 0.25)) {
    notes.push(`مجموع النوم المقروء (${fields.total.value.toFixed(2)} س) بعيد عن الفرق بين الوقتين (${spanH.toFixed(2)} س) — راجع القيم`);
  }

  return { fields, notes, extras, text: rawText, confidence: null };
}

/** Build a night record from confirmed values. Only what the user confirms ends up here. */
export function nightFromFields({ dateKey, bedMins, wakeMins, asleepH, deepH, remH, lightH, score, extras }) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const wake = new Date(y, m - 1, d, Math.floor(wakeMins / 60), wakeMins % 60, 0, 0);
  let bed = new Date(y, m - 1, d, Math.floor(bedMins / 60), bedMins % 60, 0, 0);
  if (bed >= wake) bed = new Date(bed.getTime() - 24 * 3600e3);
  const inBed = (wake - bed) / 3600e3;
  return {
    bedAt: bed.toISOString(),
    wakeAt: wake.toISOString(),
    asleep: asleepH != null ? asleepH : null,
    inBed,
    deep: deepH ?? null,
    rem: remH ?? null,
    light: lightH ?? null,
    score: score ?? null,
    extras: extras || null,
    source: 'screenshot',
  };
}
