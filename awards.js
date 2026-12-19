// awards.js — earned, never handed out. Each award is a pattern in his own nights,
// carries the evidence that earned it and the date it first became true, and once
// it is earned it is stored so it can never be awarded twice. Nothing here cheers.
import { derive, commitments } from './coach.js?v=42';
import { sortedNights, dayLabel, fmtDur, nightsWord } from './store.js?v=42';

const dayNum = (k) => new Date(k + 'T12:00:00').getTime() / 864e5;

function consecutive(a, b) { return Math.abs(dayNum(b) - dayNum(a)) === 1; }

// a run of calendar-consecutive logged nights that all satisfy `ok`
function runsOf(nights, ok) {
  const out = [];
  let cur = [];
  for (const n of nights) {
    const pass = ok(n);
    if (pass && (!cur.length || consecutive(cur[cur.length - 1].key, n.key))) cur.push(n);
    else if (pass) cur = [n];
    else cur = [];
    if (cur.length) out.push(cur.slice());
  }
  return out;
}

function bestRun(nights, ok) {
  const runs = runsOf(nights, ok);
  if (!runs.length) return null;
  return runs.reduce((a, b) => (b.length >= a.length ? b : a));
}

// the commitment rules, per night, without a 14-day window
function cmsEvalAll(state, defs, nights) {
  const wakeMed = (() => {
    const v = nights.map((n) => n.wakeMin).filter((x) => x != null).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  })();
  const evalOne = (def, n) => {
    if (!n) return null;
    if (def.kind === 'wake_stable') {
      if (n.wakeMin == null || wakeMed == null) return null;
      let d = Math.abs(n.wakeMin - wakeMed);
      d = Math.min(d, 1440 - d);
      return d <= (def.within || 30);
    }
    if (def.kind === 'light_1h') return n.light1h == null ? null : !!n.light1h;
    if (def.kind === 'caffeine_cutoff') {
      if (!n.caffeineAt || !n.bedAt) return null;
      const h = (new Date(n.bedAt) - new Date(n.caffeineAt)) / 3600e3;
      if (h < 0) return null;
      return h >= (def.hours || 8);
    }
    return null;
  };
  return (n) => {
    const known = defs.map((d) => evalOne(d, n)).filter((v) => v !== null);
    if (!known.length) return null;
    return known.every(Boolean);
  };
}

export function awards(state, defs = [], now = new Date()) {
  const target = +state.target || 7.5;
  const nights = sortedNights(state).map(derive);
  const out = [];

  // 1 — seven nights in band around his own target
  const inBand = (n) => n.asleep != null && Math.abs(n.asleep - target) <= 0.5;
  const band = bestRun(nights, inBand);
  out.push({
    id: 'band7',
    title: `سبع ليالٍ داخل المدى`,
    need: 7,
    have: band ? Math.min(7, band.length) : 0,
    earnedAt: band && band.length >= 7 ? band[6].key : null,
    evidence: band && band.length >= 7
      ? `${dayLabel(band[0].key)} إلى ${dayLabel(band[6].key)} — نوم كل ليلة بين ${fmtDur(target - 0.5)} و${fmtDur(target + 0.5)}.`
      : null,
  });

  // 2 — a full week of commitments
  if (defs.length) {
    const ok = cmsEvalAll(state, defs, nights);
    const wk = bestRun(nights, (n) => ok(n) === true);
    out.push({
      id: 'cmsWeek',
      title: 'أسبوع كامل بالالتزامات',
      need: 7,
      have: wk ? Math.min(7, wk.length) : 0,
      earnedAt: wk && wk.length >= 7 ? wk[6].key : null,
      evidence: wk && wk.length >= 7
        ? `${dayLabel(wk[0].key)} إلى ${dayLabel(wk[6].key)} — ${defs.length} التزامات، ولا وحدة فوّتتها.`
        : null,
    });
  }

  // 3 — a month of logging
  out.push({
    id: 'month30',
    title: 'شهر من التسجيل',
    need: 30,
    have: Math.min(30, nights.length),
    earnedAt: nights.length >= 30 ? nights[29].key : null,
    evidence: nights.length >= 30
      ? `${nights.length} ليلة مسجّلة، أولها ${dayLabel(nights[0].key)} وآخرها ${dayLabel(nights[nights.length - 1].key)}.`
      : null,
  });

  // 4 — a stable-wake stretch
  const stableRun = bestRun(nights.filter((n) => n.wakeMin != null), () => true);
  let stable = null;
  for (let i = 0; i + 10 <= nights.length; i++) {
    const win = nights.slice(i, i + 10);
    if (win.some((n) => n.wakeMin == null)) continue;
    if (!win.every((n, j) => j === 0 || consecutive(win[j - 1].key, n.key))) continue;
    const mins = win.map((n) => n.wakeMin);
    if (Math.max(...mins) - Math.min(...mins) <= 45) { stable = win; break; }
  }
  out.push({
    id: 'wake10',
    title: 'عشر ليالٍ على نهوض واحد',
    need: 10,
    have: stable ? 10 : Math.min(10, (stableRun ? stableRun.length : 0)),
    earnedAt: stable ? stable[9].key : null,
    evidence: stable
      ? `${dayLabel(stable[0].key)} إلى ${dayLabel(stable[9].key)} — النهوض كله داخل ${Math.max(...stable.map((n) => n.wakeMin)) - Math.min(...stable.map((n) => n.wakeMin))} دقيقة.`
      : null,
  });

  // 5 — a return after a broken stretch
  let comeback = null;
  for (let i = 1; i < nights.length; i++) {
    const gap = dayNum(nights[i].key) - dayNum(nights[i - 1].key);
    if (gap < 3) continue;
    let before = 1;
    for (let j = i - 1; j > 0; j--) {
      if (consecutive(nights[j - 1].key, nights[j].key)) before++;
      else break;
    }
    if (before >= 5) comeback = { night: nights[i], gap, before };
  }
  out.push({
    id: 'comeback',
    title: 'رجعة بعد انقطاع',
    need: 1,
    have: comeback ? 1 : 0,
    earnedAt: comeback ? comeback.night.key : null,
    evidence: comeback
      ? `وقفت ${comeback.gap} أيام بعد ${comeback.before} ليالٍ متتالية، ورجعت ${dayLabel(comeback.night.key)}.`
      : null,
  });

  // earned once: the first date it was true is the date it stays
  state.awards = state.awards || {};
  for (const a of out) {
    if (a.earnedAt && !state.awards[a.id]) state.awards[a.id] = a.earnedAt;
    if (state.awards[a.id]) a.firstAt = state.awards[a.id];
  }
  return out;
}

export function awardsBlock(list) {
  const earned = list.filter((a) => a.earnedAt);
  const rest = list.filter((a) => !a.earnedAt);
  if (!earned.length && !rest.length) return '';
  const row = (a, on) => `<div class="aw ${on ? 'on' : ''}">
    <span class="t">${a.title}</span>
    <span class="d">${on ? dayLabel(a.firstAt || a.earnedAt) : `${a.have} من ${a.need}`}</span>
    ${on && a.evidence ? `<span class="e">${a.evidence}</span>` : ''}
  </div>`;
  return `<p class="label">اللي انبنى من لياليك</p>
    <div class="aws">${earned.map((a) => row(a, true)).join('')}${rest.map((a) => row(a, false)).join('')}</div>`;
}
