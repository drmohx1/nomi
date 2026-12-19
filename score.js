// score.js — one number per night, computed from his own data, and always shown with its evidence.
// Formula is fixed and explained in the app so it can be audited:
//   45% duration against his target
//   25% commitments met that night (each commitment weighs the same)
//   20% continuity (sleep efficiency, which already excludes the Fajr gap)
//   10% stage split, and only when the night carries stage data
// No vendor score is copied, and the score never replaces the numbers it is made of.
import { derive, commitments } from './coach.js?v=63';
import { fmtDur } from './store.js?v=63';

const W_DUR = 0.45;
const W_CM = 0.25;
const W_EFF = 0.20;
const W_STAGE = 0.10;

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// duration: full credit at target, losing a quarter of the credit per hour away from it
function durationPart(asleep, target) {
  if (asleep == null) return null;
  const diff = Math.abs(asleep - target);
  return clamp01(1 - diff / 4);
}

// continuity: 85% efficiency is 0.6, 95% is 1.0, below 70% is 0
function continuityPart(eff) {
  if (eff == null) return null;
  return clamp01((eff - 70) / 25);
}

// stages: distance from the usual adult bands, lightly weighted
function stagePart(segments) {
  if (!Array.isArray(segments) || !segments.length) return null;
  const tot = {};
  for (const s of segments) tot[s.stage] = (tot[s.stage] || 0) + (s.endMin - s.startMin);
  const sum = Object.values(tot).reduce((a, b) => a + b, 0) || 1;
  const share = (k) => ((tot[k] || 0) / sum) * 100;
  const bands = [
    { id: 'deep', lo: 13, hi: 23 },
    { id: 'rem', lo: 20, hi: 25 },
    { id: 'light', lo: 45, hi: 55 },
  ];
  const inside = bands.filter((b) => share(b.id) >= b.lo && share(b.id) <= b.hi).length;
  return inside / bands.length;
}

export function scoreNight(state, night, defs, now = new Date()) {
  if (!night) return null;
  const d = derive(night);
  const target = +state.target || 7.5;

  const cms = defs && defs.length ? commitments(state, defs, now) : [];
  const met = cms.filter((c) => c.last === true).length;
  const known = cms.filter((c) => c.last !== null).length;
  const cmPart = known ? met / known : null;

  const parts = [
    { id: 'duration', label: 'المدة مقابل هدفك', weight: W_DUR, value: durationPart(d.asleep, target), note: `${fmtDur(d.asleep)} من ${fmtDur(target)}` },
    { id: 'commitments', label: 'الالتزامات', weight: W_CM, value: cmPart, note: known ? `${met} من ${known}` : 'ما في بيانات' },
    { id: 'continuity', label: 'استمرارية النوم', weight: W_EFF, value: continuityPart(d.efficiency), note: d.efficiency != null ? `${Math.round(d.efficiency)}% كفاءة` : 'وقت الفراش مش مقاس' },
    { id: 'stages', label: 'توزيع المراحل', weight: W_STAGE, value: stagePart(night.segments), note: night.segments ? 'من الرسم' : 'ما في تفصيل مراحل' },
  ];

  const used = parts.filter((p) => p.value != null);
  const wSum = used.reduce((s, p) => s + p.weight, 0) || 1;
  const raw = used.reduce((s, p) => s + p.weight * p.value, 0) / wSum;

  return {
    score: Math.round(raw * 100),
    parts,
    covered: Math.round((wSum) * 100),
  };
}

export function scoreExplanation() {
  return [
    'الرقم من أربع حزم، وكل حزمة بتوزن:',
    '45% المدة مقابل هدفك — كredit كامل عند الهدف، وينقص ربع لكل ساعة بعد.',
    '25% الالتزامات اللي حققتها هالليلة.',
    '20% استمرارية النوم (الكفاءة، والفترة بين البلوكين مش محسوبة). بتنحسب بس لما يكون وقت الفراش مقاس — سكرين شوت هواوي بيعطي وقت النوم مش وقت الفراش.',
    '10% توزيع المراحل، وبتنحسب بس إذا في تفصيل مراحل.',
    'إذا حزمة بلا بيانات بتنشال من الحساب وبيتوزع وزنها عالباقي.',
  ].join(' ');
}
