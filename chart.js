// chart.js — the night line.
// A quiet line through the nights that exist, a target band, faint hour guides,
// a ringed current point, and a dotted empty column wherever a night is missing.
// Colours and type come from CSS (.cn-* classes in style.css), never from this file.
// It never draws through a missing night and never marks a value the data lacks.

const W = 338;
const H = 170;
const PAD_L = 28;
const PAD_R = 44; // room for the target label on the trailing edge
const PAD_T = 14;
const PAD_B = 26; // room for the day numbers
export const TARGET_TOL = 0.25; // hours either side of target that count as "on target"

export function nightsSeries(state, days, now = new Date(), valueOf = (n) => n.asleep) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const n = state.nights[key];
    out.push({ key, v: n ? valueOf(n) : null, night: n || null });
  }
  return out;
}

// Fritsch–Carlson monotone cubic: smooth, and never overshoots a night's value
function monotonePath(pts) {
  if (pts.length < 2) return '';
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const n = pts.length;
  const dx = [], dy = [], m = [];

  for (let i = 0; i < n - 1; i++) { dx[i] = xs[i + 1] - xs[i]; dy[i] = ys[i + 1] - ys[i]; m[i] = dy[i] / dx[i]; }
  const t = new Array(n);
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) t[i] = 0;
    else t[i] = (m[i - 1] + m[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) { const tau = 3 / Math.sqrt(s); t[i] = tau * a * m[i]; t[i + 1] = tau * b * m[i]; }
  }
  let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i];
    const c1x = xs[i] + h / 3, c1y = ys[i] + (t[i] * h) / 3;
    const c2x = xs[i + 1] - h / 3, c2y = ys[i + 1] - (t[i + 1] * h) / 3;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`;
  }
  return d;
}

// 7.5 -> "7:30" (Western digits, drawn in an LTR svg so it never reverses)
function hm(h) {
  let hh = Math.floor(h);
  let mm = Math.round((h - hh) * 60);
  if (mm === 60) { hh += 1; mm = 0; }
  return `${hh}:${String(mm).padStart(2, '0')}`;
}

// whole-hour range with at least four hours of height, so a one-hour wobble

// is never stretched into a cliff
function hourRange(target, vals) {
  const dLo = Math.min(target, ...vals);
  const dHi = Math.max(target, ...vals);
  let lo = Math.max(0, Math.floor(dLo - 0.5));
  let hi = Math.ceil(dHi + 0.5);
  if (hi - lo < 4) {
    const mid = (hi + lo) / 2;
    lo = Math.max(0, Math.floor(mid - 2));
    hi = Math.max(lo + 4, Math.ceil(dHi + 0.5));
  }
  return { lo, hi };
}

export function lineChart(series, target, opts = {}) {
  const vals = series.map((p) => p.v).filter((v) => v != null);

  // one or two nights: say so, draw nothing that pretends to be a trend
  if (vals.length > 0 && vals.length <= 2) {
    return `<div class="plotSingle">
      <p class="pss">الرسم والمدى المعتاد بيبينوا لما يصير عندك 3 ليالٍ — وقتها بتشوف اتجاهك مقابل هدفك.</p>
    </div>`;
  }

  const { lo, hi } = hourRange(target, vals);
  const span = hi - lo;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const base = PAD_T + plotH;
  const y = (v) => base - ((v - lo) / span) * plotH;
  const n = series.length;
  const step = n > 1 ? plotW / (n - 1) : 0;

  const x = (i) => PAD_L + i * step;
  const right = W - PAD_R + 6;

  // target band: quiet, behind everything
  const bandTop = y(target + TARGET_TOL);
  const bandH = Math.max(6, y(target - TARGET_TOL) - bandTop);
  const band = `<rect class="cn-band" x="${PAD_L}" y="${bandTop.toFixed(1)}" width="${(right - PAD_L).toFixed(1)}" height="${bandH.toFixed(1)}" rx="3"/>`;

  // hour guides with their numbers on the leading edge
  const hstep = span > 8 ? 2 : 1;
  let guides = '';
  for (let hh = Math.ceil(lo / hstep) * hstep; hh <= hi; hh += hstep) {
    const gy = y(hh);
    if (hh > lo) guides += `<line class="cn-guide" x1="${PAD_L}" y1="${gy.toFixed(1)}" x2="${right.toFixed(1)}" y2="${gy.toFixed(1)}"/>`;
    guides += `<text class="cn-t" x="${PAD_L - 8}" y="${(gy + 4).toFixed(1)}" text-anchor="end">${hh}</text>`;
  }
  const baseline = `<line class="cn-base" x1="${PAD_L}" y1="${base}" x2="${right.toFixed(1)}" y2="${base}"/>`;

  // a missing night is an empty dotted column: no value, no mark on the scale
  let gaps = '';
  series.forEach((p, i) => {
    if (p.v == null) gaps += `<line class="cn-gap" x1="${x(i).toFixed(2)}" y1="${PAD_T}" x2="${x(i).toFixed(2)}" y2="${base}"/>`;
  });

  // runs of consecutive recorded nights; the line stops at every gap
  const runs = [];
  let cur = [];
  series.forEach((p, i) => {
    if (p.v == null) { if (cur.length) runs.push(cur); cur = []; return; }
    cur.push({ x: x(i), y: y(p.v), i });
  });
  if (cur.length) runs.push(cur);


  const lastIdx = series.map((p, i) => (p.v != null ? i : -1)).filter((i) => i >= 0).pop();
  let paths = '';
  let dots = '';
  for (const run of runs) {
    if (run.length > 1) paths += `<path class="cn-line" d="${monotonePath(run)}"/>`;
    for (const p of run) {
      if (p.i === lastIdx) continue;
      dots += `<circle class="cn-dot" cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="3.2"/>`;
    }
  }

  let current = '';
  if (lastIdx != null && lastIdx >= 0) {
    const cx = x(lastIdx).toFixed(2);
    const cy = y(series[lastIdx].v).toFixed(2);
    current = `<circle class="cn-ring" cx="${cx}" cy="${cy}" r="8"/><circle class="cn-now" cx="${cx}" cy="${cy}" r="3.4"/>`;
  }

  // target value, written once at the trailing edge of the band
  const tgt = `<text class="cn-t cn-t-tgt" x="${W - 2}" y="${(y(target) + 4).toFixed(1)}" text-anchor="end">${hm(target)}</text>`;

  // day numbers; always the most recent night, then every k-th back from it
  const every = n <= 8 ? 1 : n <= 16 ? 2 : 5;
  let labels = '';
  for (let i = n - 1; i >= 0; i -= every) {
    const day = String(+series[i].key.slice(8, 10));
    const cls = i === n - 1 ? 'cn-t cn-t-on' : series[i].v == null ? 'cn-t cn-t-off' : 'cn-t';
    labels += `<text class="${cls}" x="${x(i).toFixed(2)}" y="${base + 18}" text-anchor="middle">${day}</text>`;
  }

  const empty = vals.length === 0;

  const note = empty
    ? `<text class="cn-t cn-t-note" x="${W / 2}" y="${(PAD_T + plotH / 2).toFixed(1)}" text-anchor="middle">ما في ليالٍ مسجّلة بهاد المدى</text>`
    : '';

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" direction="ltr" class="chart" role="img" aria-label="مدة النوم آخر ${n} ليالٍ مقابل هدف ${hm(target)}">
    ${band}${guides}${baseline}${gaps}${paths}${dots}${current}${tgt}${labels}${note}
  </svg>`;
}

export function chartCaption(series, target) {
  const vals = series.filter((p) => p.v != null);
  if (!vals.length) return 'ما في بيانات كافية للرسم.';
  const inside = vals.filter((p) => Math.abs(p.v - target) <= TARGET_TOL).length;
  const missing = series.length - vals.length;
  const parts = [`${vals.length} ليلة داخل المدى`, `${inside} داخل الهدف`];
  if (missing > 0) parts.push(`${missing} بلا سجل`);
  return parts.join(' · ');
}
