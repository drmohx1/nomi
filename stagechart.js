// stagechart.js — the night drawn as one continuous shape.
// A bar per stage segment at its own level, joined by vertical links, so peaks are
// REM and valleys are deep. Only the levels this night actually used get lanes, so
// the drawing fills its box and nothing is invented: a stage with no minutes has no
// lane, and the awake lane appears only when the night carries awake time.
import { fmtDur } from './store.js?v=68';

const COL = {
  deep: 'var(--st-deep)',
  light: 'var(--st-light)',
  rem: 'var(--st-rem)',
  awake: 'var(--st-awake)',
};
const LBL = { deep: 'عميق', light: 'خفيف', rem: 'REM', awake: 'صحوة' };
const LVL = { awake: 3, rem: 2, light: 1, deep: 0 };

function segsOf(night) {
  const s = night && Array.isArray(night.segments) ? night.segments : null;
  if (!s || !s.length) return null;
  return s.slice().sort((a, b) => a.startMin - b.startMin);
}

export function shape(night, W = 340, H = 208, mini = false) {
  const segs = segsOf(night);
  if (!segs) return '';
  const total = Math.max(...segs.map((s) => s.endMin)) || 1;
  const used = [...new Set(segs.map((s) => LVL[s.stage]).filter((l) => l !== undefined))].sort((a, b) => b - a);
  const lanes = Math.max(2, used.length);
  const top = mini ? 4 : 8;
  const base = H - 4;
  const lane = (base - top) / lanes;
  const yOf = (l) => top + used.indexOf(l) * lane + lane / 2;
  const x = (m) => (m / total) * W;
  const bh = lane * (mini ? 0.62 : 0.44);
  const sw = mini ? 1.6 : 2;

  let out = '';
  for (let i = 0; i < lanes; i++) {
    out += `<path d="M0 ${(top + i * lane + lane / 2).toFixed(1)}H${W}" stroke="var(--hair)" stroke-width="1" opacity=".55"/>`;
  }
  for (let i = 0; i < segs.length - 1; i++) {
    const a = segs[i], b = segs[i + 1];
    if (Math.abs(b.startMin - a.endMin) > 1) continue;
    const la = LVL[a.stage], lb = LVL[b.stage];
    if (la === undefined || lb === undefined || la === lb) continue;
    const cx = x(b.startMin);
    const y1 = Math.min(yOf(la), yOf(lb)), y2 = Math.max(yOf(la), yOf(lb));
    out += `<path d="M${cx.toFixed(1)} ${y1.toFixed(1)}V${y2.toFixed(1)}" stroke="${COL[b.stage]}" stroke-width="${sw}" opacity=".6"/>`;
  }
  for (const s of segs) {
    const l = LVL[s.stage];
    if (l === undefined) continue;
    const x1 = x(s.startMin);
    const w = Math.max(1.5, x(s.endMin) - x1);
    out += `<rect x="${x1.toFixed(1)}" y="${(yOf(l) - bh / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" fill="${COL[s.stage]}"/>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" direction="ltr" class="shp" role="img" aria-label="مراحل النوم عبر الليلة">${out}</svg>`;
}

// clock marks under the shape: the real first and last minute at the two ends,
// whole hours in between, and only when segments and clock cover the same span
export function shapeMarks(night) {
  if (!night || !night.bedAt || !night.wakeAt) return '';
  const segs = segsOf(night);
  if (!segs) return '';
  const a = new Date(night.bedAt).getTime();
  const b = new Date(night.wakeAt).getTime();
  const span = (b - a) / 60000;
  const total = Math.max(...segs.map((s) => s.endMin));
  if (!(span > 0) || Math.abs(span - total) > 10) return '';
  const every = span <= 300 ? 1 : 2;
  const mid = [];
  const f = new Date(a);
  f.setMinutes(0, 0, 0);
  let t = f.getTime() + 3600000;
  while (t < b) {
    const h = new Date(t).getHours();
    const pct = ((t - a) / (b - a)) * 100;
    if (h % every === 0 && pct > 12 && pct < 88) {
      mid.push(`<span style="left:${pct.toFixed(1)}%">${String(h).padStart(2, '0')}:00</span>`);
    }
    t += 3600000;
  }
  const hhmm = (iso) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `<div class="smarks">`
    + `<span style="left:0;transform:none">${hhmm(night.bedAt)}</span>`
    + mid.join('')
    + `<span style="left:100%;transform:none;margin-left:-30px">${hhmm(night.wakeAt)}</span>`
    + `</div>`;
}

// the stages the night actually has, as rows: name, duration, share, hairline bar
export function stageRows(night) {
  const segs = segsOf(night);
  if (!segs) return '';
  const t = { awake: 0, rem: 0, light: 0, deep: 0 };
  for (const s of segs) t[s.stage] = (t[s.stage] || 0) + (s.endMin - s.startMin);
  const asleep = t.rem + t.light + t.deep;
  if (!(asleep > 0)) return '';
  const order = ['deep', 'light', 'rem', 'awake'];
  return `<div class="srows">` + order.filter((id) => t[id] > 0).map((id) => {
    const share = id === 'awake' ? null : Math.round((t[id] / asleep) * 100);
    return `<div class="srow">
      <span class="sn"><i style="background:${COL[id]}"></i>${LBL[id]}</span>
      <span class="sv"><bdi dir="ltr">${fmtDur(t[id] / 60)}</bdi>${share != null ? `<em>${share}%</em>` : ''}</span>
    </div>
    <div class="strack"><i style="width:${share != null ? share : Math.min(100, (t[id] / asleep) * 100)}%;background:${COL[id]}"></i></div>`;
  }).join('') + `</div>`;
}

export function legend(night) {
  const segs = segsOf(night);
  if (!segs) return '';
  const t = new Set(segs.map((s) => s.stage));
  return `<div class="slegend">` + ['awake', 'rem', 'light', 'deep'].filter((id) => t.has(id))
    .map((id) => `<b><i style="background:${COL[id]}"></i>${LBL[id]}</b>`).join('') + `</div>`;
}
