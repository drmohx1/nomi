// hypno.js — the night as a shape.
// Three grooves (REM, light, deep) with the awake marks floating above them, hour
// guides behind, and a thin step line joining each stage to the next. Segments come
// from the import when it carries them, otherwise from the screenshot extractor, and
// they must agree with the printed totals before they are shown. A stage the app does
// not know is not drawn: nothing is guessed into the picture.
// Colours come from CSS tokens (--st-*, --hy-*); the .hy-* classes live in style.css.
import { fmtDur } from './store.js?v=48';

export const STAGES = [
  { id: 'rem', label: 'REM', color: 'var(--st-rem)', lane: 0 },
  { id: 'light', label: 'خفيف', color: 'var(--st-light)', lane: 1 },
  { id: 'deep', label: 'عميق', color: 'var(--st-deep)', lane: 2 },
];

export const AWAKE = { id: 'awake', label: 'صحى', color: 'var(--st-awake)' };

const W = 338;
const AW_H = 12;          // awake marks strip
const LANE_H = 22;
const GAP = 6;
const TOP = AW_H + 10;
const H = TOP + STAGES.length * LANE_H + (STAGES.length - 1) * GAP + 2;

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

function spanMin(night) {
  if (!night || !night.bedAt || !night.wakeAt) return 0;
  const d = (new Date(night.wakeAt).getTime() - new Date(night.bedAt).getTime()) / 60000;
  return d > 0 ? d : 0;
}

// clock hours inside the night, as percentages of its length
function hourMarks(night) {
  const span = spanMin(night);
  if (!(span > 0)) return [];
  const a = new Date(night.bedAt).getTime();
  const b = new Date(night.wakeAt).getTime();
  const every = span <= 300 ? 1 : 2;
  const out = [];
  const first = new Date(a);
  first.setMinutes(0, 0, 0);
  let t = first.getTime() + 3600000;
  while (t < b) {
    const h = new Date(t).getHours();
    const pct = ((t - a) / (b - a)) * 100;
    if (h % every === 0 && pct > 12 && pct < 88) out.push({ pct, h });
    t += 3600000;

  }
  return out;
}

export function hypnogram(night) {
  const segs = night && Array.isArray(night.segments) ? night.segments : null;
  if (!segs || !segs.length) return '';
  const sorted = segs.slice().sort((p, q) => p.startMin - q.startMin);
  const total = Math.max(...sorted.map((s) => s.endMin)) || 1;
  const x = (min) => (min / total) * W;
  const laneOf = (id) => STAGES.find((v) => v.id === id);
  const laneY = (lane) => TOP + lane * (LANE_H + GAP);

  // hour guides only when the segments and the clock cover the same span
  let guides = '';
  const span = spanMin(night);
  if (span > 0 && Math.abs(span - total) <= 10) {
    guides = hourMarks(night).map((m) => {
      const gx = ((m.pct / 100) * W).toFixed(2);
      return `<line class="hy-hour" x1="${gx}" y1="${TOP - 4}" x2="${gx}" y2="${H - 1}"/>`;
    }).join('');
  }

  const tracks = STAGES.map((s) =>
    `<rect class="hy-track" x="0" y="${laneY(s.lane)}" width="${W}" height="${LANE_H}" rx="${LANE_H / 2}"/>`).join('');

  // step line: only where one stage runs straight into another
  let links = '';
  for (let i = 0; i < sorted.length - 1; i++) {
    const p = sorted[i], q = sorted[i + 1];
    const lp = laneOf(p.stage), lq = laneOf(q.stage);
    if (!lp || !lq || lp.lane === lq.lane) continue;

    if (Math.abs(q.startMin - p.endMin) > 1) continue;
    const lx = x(q.startMin).toFixed(2);
    const y1 = laneY(lp.lane) + LANE_H / 2;
    const y2 = laneY(lq.lane) + LANE_H / 2;
    links += `<line class="hy-link" x1="${lx}" y1="${y1}" x2="${lx}" y2="${y2}"/>`;
  }

  let marks = '';
  let bands = '';
  for (const s of sorted) {
    const w = Math.max(2.5, x(s.endMin) - x(s.startMin));
    if (s.stage === 'awake') {
      marks += `<rect class="hy-seg hy-awake" x="${x(s.startMin).toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${AW_H}" rx="${Math.min(AW_H / 2, w / 2).toFixed(2)}"/>`;
      continue;
    }
    const lane = laneOf(s.stage);
    if (!lane) continue;
    bands += `<rect class="hy-seg hy-${lane.id}" x="${x(s.startMin).toFixed(2)}" y="${laneY(lane.lane)}" width="${w.toFixed(2)}" height="${LANE_H}" rx="${Math.min(LANE_H / 2, w / 2).toFixed(2)}"/>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" direction="ltr" class="hypno" role="img" aria-label="مراحل النوم عبر الليلة">${tracks}${guides}${links}${bands}${marks}</svg>`;
}

// quiet hour numbers under the shape, aligned with the guides inside it
export function axisMarks(night) {
  const marks = hourMarks(night);
  if (!marks.length) return '';
  const spans = marks.map((m) =>
    `<span style="left:${m.pct.toFixed(2)}%">${String(m.h).padStart(2, '0')}:00</span>`).join('');
  return `<div class="hypmarks" dir="ltr">${spans}</div>`;
}


export function stageBlock(night) {
  const segs = night && Array.isArray(night.segments) ? night.segments : null;
  if (!segs || !segs.length) return '';
  const t = totalsOf(segs);
  // shares are of time asleep (REM + light + deep); awake time has its own row
  const asleep = t.rem + t.light + t.deep;
  if (!(asleep > 0)) return '';
  const rows = STAGES.filter((s) => t[s.id] > 0).map((s) => {
    const share = Math.round((t[s.id] / asleep) * 100);
    return `<div class="stg"><i style="background:${s.color}"></i><span class="n">${s.label}</span>
      <span class="d">${bdiDur(t[s.id] / 60)}</span><span class="p"><bdi>${share}%</bdi></span></div>`;
  }).join('');
  const awake = t.awake >= 1
    ? `<div class="stg"><i style="background:${AWAKE.color}"></i><span class="n">${AWAKE.label}</span>
      <span class="d">${bdiDur(t.awake / 60)}</span><span class="p"></span></div>`
    : '';
  const head = `<div class="stgh"><span class="n">المرحلة</span><span class="d">س:د</span><span class="p">%</span></div>`;
  return `<div class="stages">${head}${rows}${awake}</div>`;
}
