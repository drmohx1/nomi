// hypno.js — the night as a shape: stage bands laid out in time, awake at the top.
// Segments come from the import when it carries them, otherwise from the screenshot
// extractor, and they must agree with the printed totals before they are shown.
import { fmtDur } from './store.js';

export const STAGES = [
  { id: 'awake', label: 'صحى', color: '#C9A227', lane: 0 },
  { id: 'rem', label: 'REM', color: '#E08A7E', lane: 1 },
  { id: 'light', label: 'خفيف', color: '#B45BDD', lane: 2 },
  { id: 'deep', label: 'عميق', color: '#7F32DA', lane: 3 },
];

const W = 338;
const LANE_H = 30;
const GAP = 3;
const H = STAGES.length * LANE_H + (STAGES.length - 1) * GAP + 8;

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
    const lane = STAGES.find((v) => v.id === s.stage) || STAGES[2];
    const y = 4 + lane.lane * (LANE_H + GAP);
    const w = Math.max(2, x(s.endMin) - x(s.startMin));
    const h = LANE_H;
    const r = Math.min(h / 2, w / 2);
    return `<rect x="${x(s.startMin).toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="${h}" rx="${r.toFixed(2)}" fill="${lane.color}"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="hypno">${bands}</svg>`;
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
