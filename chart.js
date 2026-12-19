// chart.js — the night line. Smooth monotone curve, soft fill, quiet target band,
// ringed current point, faint hour guides. It never draws through a missing night.
import { fmtDur } from './store.js?v=44';

const W = 338;
const H = 170;
const PAD_L = 30;
const PAD_R = 18;
const PAD_T = 14;
const PAD_B = 22;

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

// Fritsch–Carlson monotone cubic: smooth, never overshoots a night's value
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

export function lineChart(series, target, opts = {}) {
  const vals = series.map((p) => p.v).filter((v) => v != null);
  const lo = Math.min(target, ...vals) - 0.8;
  const hi = Math.max(target, ...vals) + 0.8;
  const span = Math.max(hi - lo, 0.5);
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const y = (v) => PAD_T + plotH - ((v - lo) / span) * plotH;
  const n = series.length;
  const step = n > 1 ? plotW / (n - 1) : 0;
  const x = (i) => PAD_L + i * step;

  // target band: quiet, behind everything, no rule across the front
  const bandTop = y(target + 0.25);
  const bandH = Math.max(5, y(target - 0.25) - bandTop);
  let guides = '';
  for (let hh = Math.ceil(lo); hh <= Math.floor(hi); hh++) {
    const gy = y(hh);
    guides += `<line x1="${PAD_L}" y1="${gy.toFixed(1)}" x2="${W - PAD_R}" y2="${gy.toFixed(1)}" stroke="#EBE1D1" stroke-width="1"/>`;
    guides += `<text x="${PAD_L - 7}" y="${(gy + 3).toFixed(1)}" text-anchor="end" font-size="8.5" letter-spacing=".06em" fill="#9A9186" font-family="Almarai">${hh}</text>`;
  }

  const runs = [];
  let cur = [];
  series.forEach((p, i) => {
    if (p.v == null) { if (cur.length) runs.push(cur); cur = []; return; }
    cur.push({ x: x(i), y: y(p.v) });
  });
  if (cur.length) runs.push(cur);

  let paths = '';
  let areas = '';
  for (const run of runs) {
    if (run.length > 1) {
      const d = monotonePath(run);
      paths += `<path d="${d}" fill="none" stroke="#0F0D0B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
      const last = run[run.length - 1];
      areas += `<path d="${d} L ${last.x.toFixed(2)} ${(PAD_T + plotH).toFixed(2)} L ${run[0].x.toFixed(2)} ${(PAD_T + plotH).toFixed(2)} Z" fill="url(#nightFill)"/>`;
    } else {
      paths += `<circle cx="${run[0].x.toFixed(2)}" cy="${run[0].y.toFixed(2)}" r="2.4" fill="#0F0D0B"/>`;
    }
  }

  const lastIdx = series.map((p, i) => (p.v != null ? i : -1)).filter((i) => i >= 0).pop();
  let current = '';
  if (lastIdx != null && lastIdx >= 0) {
    const cx = x(lastIdx).toFixed(2);
    const cy = y(series[lastIdx].v).toFixed(2);
    current = `<circle cx="${cx}" cy="${cy}" r="7.5" fill="#FAF5EE" stroke="#8F5A2B" stroke-width="2"/>`
      + `<circle cx="${cx}" cy="${cy}" r="2.6" fill="#8F5A2B"/>`;
  }

  if (vals.length > 0 && vals.length <= 2) {
    const last = vals[vals.length - 1];
    const diff = last - target;
    const one = vals.length === 1;
    return `<div class="plotSingle">
      <p class="psv"><bdi dir="ltr">${fmtDur(last)}</bdi></p>
      <p class="pst">${one ? '\u0644\u064a\u0644\u0629 \u0648\u0627\u062d\u062f\u0629 \u0645\u0633\u062c\u0651\u0644\u0629' : '\u0644\u064a\u0644\u062a\u0627\u0646 \u0645\u0633\u062c\u0651\u0644\u062a\u0627\u0646'} \u00b7 \u0627\u0644\u0647\u062f\u0641 <bdi dir="ltr">${fmtDur(target)}</bdi> \u00b7 ${diff >= 0 ? '\u0641\u0648\u0642 \u0627\u0644\u0647\u062f\u0641' : '\u062a\u062d\u062a \u0627\u0644\u0647\u062f\u0641'} \u0628\u0640<bdi dir="ltr">${fmtDur(Math.abs(diff))}</bdi></p>
      <p class="pss">\u0627\u0644\u0631\u0633\u0645 \u0628\u064a\u0645\u062a\u062f \u0644\u0645\u0627 \u064a\u0635\u064a\u0631 \u0639\u0646\u062f\u0643 3 \u0644\u064a\u0627\u0644\u064d \u2014 \u0648\u0642\u062a\u0647\u0627 \u0628\u062a\u0634\u0648\u0641 \u0627\u062a\u062c\u0627\u0647\u0643 \u0645\u0642\u0627\u0628\u0644 \u0647\u062f\u0641\u0643.</p>
    </div>`;
  }
  const empty = vals.length === 0;
  const note = empty
    ? `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="11" letter-spacing=".04em" fill="#9A9186" font-family="Almarai">ما في ليالٍ مسجّلة بهاد المدى</text>`
    : '';

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" class="chart">
    <defs><linearGradient id="nightFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#8F5A2B" stop-opacity=".16"/>
      <stop offset="100%" stop-color="#8F5A2B" stop-opacity="0"/>
    </linearGradient></defs>
    <rect x="${PAD_L}" y="${bandTop.toFixed(1)}" width="${plotW}" height="${bandH.toFixed(1)}" fill="#E8DAC6" opacity=".55" rx="2"/>
    ${guides}
    ${areas}${paths}${current}${note}
  </svg>`;
}

export function chartCaption(series, target) {
  const vals = series.filter((p) => p.v != null);
  if (!vals.length) return 'ما في بيانات كافية للرسم.';
  const inside = vals.filter((p) => Math.abs(p.v - target) <= 0.25).length;
  const missing = series.length - vals.length;
  const parts = [`${vals.length} ليلة داخل المدى`, `${inside} داخل الهدف`];
  if (missing > 0) parts.push(`${missing} بلا سجل`);
  return parts.join(' · ');
}
