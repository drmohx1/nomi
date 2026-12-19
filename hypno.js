// hypno.js — the night as a shape: stage bands laid out in time, awake at the top.
// Segments come from the import when it carries them, otherwise from the screenshot
// extractor, and they must agree with the printed totals before they are shown.
import { fmtDur } from './store.js?v=48';

export const STAGES = [
  { id: 'rem', label: 'REM', color: '#8F5A2B', lane: 0 },
  { id: 'light', label: 'خفيف', color: '#B7A38B', lane: 1 },
  { id: 'deep', label: 'عميق', color: '#0F0D0B', lane: 2 },
];

export const AWAKE = { id: 'awake', label: 'صحى', color: '#7B736A' };

const W = 338;
const LANE_H = 30;
const GAP = 3;
const TICK_H = 16;
const TOP = TICK_H + 8;
const H = TOP + STAGES.length * LANE_H + (STAGES.length - 1) * GAP + 4;

// numbers inside RTL text need isolating, or a two-part duration reads backwards
function bdiDur(hours) {
  return `<bdi dir="ltr">${fmtDur(hours)}</bdi>`;
}

export function totalsOf(segments) {
  const out = { awake: 0, rem: 0, light: 0, deep: 0 };
  for (const s of segments) out[s.stage] = (out[s.stage] || 0) + (s.endMin - s.startMin);
  return out;
}

export function agreesWith(segments, printed, toleranceMin = 5) {
  if (!printed) return true;
  const t = totalsOf(segments);
  return ['deep', 'light', 'rem'].every((k) =>
    printed[k] == null || Math.abs(t[k] - printed[k]) <= toleranceMin);
}

export function hypnogram(night) {
  const segs = night && Array.isArray(night.segments) ? night.segments : null;
  if (!segs || !segs.length) return '';
  const total = segs[segs.length - 1].endMin || 1;
  const x = (min) => (min / total) * W;
  const bands = segs.map((s) => {
    if (s.stage === 'awake') {
      const w0 = Math.max(2, x(s.endMin) - x(s.startMin));
      return `<rect x="${x(s.startMin).toFixed(2)}" y="2" width="${w0.toFixed(2)}" height="${TICK_H}" rx="1" fill="${AWAKE.color}"/>`;
    }
    const lane = STAGES.find((v) => v.id === s.stage) || STAGES[1];
    const y = TOP + lane.lane * (LANE_H + GAP);
    const w = Math.max(2, x(s.endMin) - x(s.startMin));
    const h = LANE_H;
    const r = Math.min(h / 2, w / 2);
    return `<rect x="${x(s.startMin).toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="${h}" rx="${r.toFixed(2)}" fill="${lane.color}"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="hypno">${bands}</svg>`;
}

// quiet hour marks under the curve so the night has scale between its two ends
export function axisMarks(night) {
  if (!night || !night.bedAt || !night.wakeAt) return '';
  const a = new Date(night.bedAt).getTime();
  const b = new Date(night.wakeAt).getTime();
  const total = b - a;
  if (!(total > 0)) return '';
  const marks = [];
  const first = new Date(a);
  first.setMinutes(0, 0, 0);
  let t = first.getTime() + 3600000;
  while (t < b) {
    const h = new Date(t);
    if (h.getHours() % 2 === 0) {
      const pct = ((t - a) / total) * 100;
      if (pct > 7 && pct < 93) {
        marks.push(`<span style="left:${pct.toFixed(2)}%">${String(h.getHours()).padStart(2, '0')}:00</span>`);
      }
    }
    t += 3600000;
  }
  return marks.length ? `<div class="hypmarks" dir="ltr">${marks.join('')}</div>` : '';
}

export function stageBlock(night) {
  const segs = night && Array.isArray(night.segments) ? night.segments : null;
  if (!segs || !segs.length) return '';
  const t = totalsOf(segs);
  const sum = Object.values(t).reduce((a, b) => a + b, 0) || 1;
  const rows = STAGES.filter((s) => t[s.id] > 0).map((s) => {
    const share = Math.round((t[s.id] / sum) * 100);
    return `<div class="stg"><i style="background:${s.color}"></i><span class="n">${s.label}</span>
      <span class="d">${bdiDur(t[s.id] / 60)}</span><span class="p"><bdi>${share}%</bdi></span></div>`;
  }).join('');
  return `<div class="stages">${rows}</div>`;
}
