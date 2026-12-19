// chart.js — the fourteen-night line. It never draws through a missing night:
// the path breaks at a gap, and a single night is a point, not a line.
import { fmtDur } from './store.js';

const PAD_X = 16;
const H = 150;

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

export function lineChart(series, target, opts = {}) {
  const W = 340;
  const vals = series.map((p) => p.v).filter((v) => v != null);
  const lo = Math.min(target, ...vals) - 0.75;
  const hi = Math.max(target, ...vals) + 0.75;
  const span = Math.max(hi - lo, 0.5);
  const y = (v) => H - ((v - lo) / span) * (H - 10) - 5;
  const n = series.length;
  const step = n > 1 ? (W - PAD_X * 2) / (n - 1) : 0;
  const x = (i) => PAD_X + i * step;

  const bandTop = y(target + 0.25);
  const bandH = Math.max(6, y(target - 0.25) - bandTop);
  const band = `<rect x="0" y="${bandTop.toFixed(1)}" width="${W}" height="${bandH.toFixed(1)}" fill="#EFE3D1"/>`
    + `<line x1="0" y1="${y(target).toFixed(1)}" x2="${W}" y2="${y(target).toFixed(1)}" stroke="#C7B49A" stroke-dasharray="4 4" stroke-width="1"/>`;

  let paths = '';
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      paths += `<polyline fill="none" stroke="#0F0D0B" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${run.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>`;
    }
    run = [];
  };
  series.forEach((p, i) => {
    if (p.v == null) { flush(); return; }
    run.push({ x: x(i), y: y(p.v) });
  });
  flush();

  const dots = series.map((p, i) => (p.v == null ? '' :
    `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="2.6" fill="#0F0D0B"/>`)).join('');

  const lastIdx = series.map((p, i) => (p.v != null ? i : -1)).filter((i) => i >= 0).pop();
  let current = '';
  if (lastIdx != null && lastIdx >= 0) {
    const cx = x(lastIdx).toFixed(1);
    const cy = y(series[lastIdx].v).toFixed(1);
    current = `<circle cx="${cx}" cy="${cy}" r="9" fill="#8F5A2B" fill-opacity=".14"/>`
      + `<circle cx="${cx}" cy="${cy}" r="4.6" fill="#8F5A2B"/>`;
  }

  const empty = vals.length === 0;
  const note = empty
    ? `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="12" fill="#7C756C" font-family="Plex">ما في ليالٍ مسجّلة بهاد المدى</text>`
    : '';

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="chart">
    ${band}${paths}${dots}${current}${note}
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
