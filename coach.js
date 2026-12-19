// coach.js — every number here is computed from the user's own records.
// Rules: no metric is reported when the data does not support it (each metric carries n),
// language is clinical, no diagnosis, no treatment claims.
import { ar, fmtDur, fmtDurLong, minsOfDay, sortedNights, nightsWithin } from './store.js?v=54';

/* ---------- per-night derived values ---------- */
// A night is one or more blocks. A night split by Fajr is two blocks of the SAME night:
// the awake stretch between them is named, never counted as time in bed, never counted
// against him, and never called a waking after sleep onset.
export function blocksOf(n) {
  if (Array.isArray(n.blocks) && n.blocks.length) {
    return n.blocks
      .map((b) => ({
        bed: b.bed instanceof Date ? b.bed : (b.bedAt ? new Date(b.bedAt) : null),
        wake: b.wake instanceof Date ? b.wake : (b.wakeAt ? new Date(b.wakeAt) : null),
      }))
      .filter((b) => b.bed && b.wake && b.wake > b.bed);
  }
  const bed = n.bedAt ? new Date(n.bedAt) : null;
  const wake = n.wakeAt ? new Date(n.wakeAt) : null;
  return bed && wake && wake > bed ? [{ bed, wake }] : [];
}

export function derive(n) {
  const blocks = blocksOf(n);
  const first = blocks[0] || null;
  const last = blocks.length ? blocks[blocks.length - 1] : null;
  const bed = first ? first.bed : (n.bedAt ? new Date(n.bedAt) : null);
  const wake = last ? last.wake : (n.wakeAt ? new Date(n.wakeAt) : null);

  let inBed = blocks.length
    ? blocks.reduce((s, b) => s + (b.wake - b.bed) / 3600e3, 0)
    : n.inBed;
  if (inBed == null && bed && wake) inBed = (wake - bed) / 3600e3;

  let gapMin = 0;
  for (let i = 1; i < blocks.length; i++) {
    gapMin += (blocks[i].bed - blocks[i - 1].wake) / 60000;
  }
  if (gapMin < 0) gapMin = 0;

  let asleep = n.asleep;
  if (asleep == null && inBed != null) asleep = inBed - (n.latency || 0);
  if (asleep != null && asleep < 0) asleep = 0;
  let efficiency = n.efficiency;
  // a screenshot gives bed and wake as the sleep window, so asleep/inBed is 100% by
  // construction there. Efficiency is only real when time in bed was measured.
  const inBedMeasured = n.source !== 'screenshot';
  if (efficiency == null && inBedMeasured && asleep != null && inBed) efficiency = (asleep / inBed) * 100;
  if (efficiency != null && (efficiency < 20 || efficiency > 100)) efficiency = null;

  return {
    ...n,
    blocks,
    split: blocks.length > 1,
    gapMin: blocks.length > 1 ? gapMin : null,
    inBed: inBed ?? null,
    asleep: asleep ?? null,
    efficiency: efficiency ?? null,
    bedMin: bed ? minsOfDay(bed) : null,
    wakeMin: wake ? minsOfDay(wake) : null,
  };
}

/* ---------- circular statistics on clock times ---------- */
function circ(mins) {
  const v = mins.filter((m) => m != null);
  if (v.length < 2) return null;
  let sx = 0, sy = 0;
  for (const m of v) {
    const a = (m / 1440) * 2 * Math.PI;
    sx += Math.cos(a); sy += Math.sin(a);
  }
  const n = v.length;
  const R = Math.hypot(sx / n, sy / n);
  let mean = (Math.atan2(sy, sx) / (2 * Math.PI)) * 1440;
  mean = (mean + 1440) % 1440;
  const sd = Math.sqrt(-2 * Math.log(Math.max(R, 1e-9))) * (1440 / (2 * Math.PI));
  const spread = Math.max(...v.map((m) => {
    const d = Math.abs(m - mean) % 1440;
    return Math.min(d, 1440 - d);
  }));
  return { n, mean, sd, spread };
}

export function clockLabel(mins) {
  if (mins == null) return '—';
  const m = Math.round(mins) % 1440;
  return ar(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
}

/* ---------- window metrics ---------- */
function windowStats(nights, target) {
  const d = nights.map(derive).filter((n) => n.asleep != null);
  const n = d.length;
  const out = { n, target, nights: d };
  if (!n) return out;
  const total = d.reduce((s, x) => s + x.asleep, 0);
  out.avgAsleep = total / n;
  out.minAsleep = Math.min(...d.map((x) => x.asleep));
  out.maxAsleep = Math.max(...d.map((x) => x.asleep));
  // net sleep balance: surplus on good nights offsets deficit on short ones
  out.balance = total - target * n;
  // deficit counted only against nights actually recorded (same n)
  out.shortNights = d.filter((x) => x.asleep < target - 0.25).length;
  const eff = d.filter((x) => x.efficiency != null).map((x) => x.efficiency);
  if (eff.length) out.efficiency = eff.reduce((a, b) => a + b, 0) / eff.length;
  const lat = d.filter((x) => x.latency != null).map((x) => x.latency * 60);
  if (lat.length) out.latencyMin = lat.reduce((a, b) => a + b, 0) / lat.length;
  const bed = circ(d.map((x) => x.bedMin));
  if (bed) out.bed = bed;
  const wake = circ(d.map((x) => x.wakeMin));
  if (wake) out.wake = wake;
  return out;
}

export function metrics(state, now = new Date()) {
  const target = +state.target || 7.5;
  const w7 = windowStats(nightsWithin(state, 7, now), target);
  const w14 = windowStats(nightsWithin(state, 14, now), target);
  const all = windowStats(sortedNights(state), target);
  const last = all.nights.length ? all.nights[all.nights.length - 1] : null;
  return { target, w7, w14, all, last };
}

/* ---------- the daily read: 1–2 sentences, tied to his numbers ---------- */
export function dailyRead(state, now = new Date()) {
  const { target, w7, w14, all } = metrics(state, now);
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const nights = all.nights;
  const last = nights.length ? nights[nights.length - 1] : null;
  const lines = [];
  let action = '';

  if (!last) {
    return {
      lines: ['ما في ولا ليلة مسجّلة بعد. سجّل نومتك من اليوم ورح يبدأ الحساب.'],
      action: null,
    };
  }

  const fresh = (now - new Date(last.wakeAt)) < 36 * 3600e3;
  const diff = last.asleep - target;

  if (!fresh) {
    lines.push(`آخر ليلة مسجّلة ${ar(last.key.split('-')[2])}/${ar(last.key.split('-')[1])}، مش ليلة أمس.`);
  } else if (Math.abs(diff) < 0.25) {
    lines.push(`نمت ${fmtDur(last.asleep)}، وهدفك ${fmtDur(target)} — قريب.`);
  } else if (diff > 0) {
    lines.push(`نمت ${fmtDur(last.asleep)}، أي ${fmtDurLong(diff)} فوق هدفك.`);
  } else {
    lines.push(`نمت ${fmtDur(last.asleep)}، أي ${fmtDurLong(-diff)} تحت هدفك.`);
  }

  // the one action, chosen by the biggest measured problem
  const bedSD = w7.n >= 3 ? w7.bed.sd : null;
  const shortLast = fresh && diff < -0.5;

  if (bedSD != null && bedSD > 75) {
    action = `أوقات نومك آخر ${ar(w7.n)} ليالٍ متفرقة ±${ar(Math.round(bedSD))} دقيقة؛ ثبّت موعد النوم اليوم، ولو الظروف ما سمحت، ثبّت أقرب نافذة نوم ممكنة.`;
  } else if (shortLast) {
    action = `الليلة قدّم موعد النوم ${ar(30)} دقيقة على وقتك المعتاد (${clockLabel(w7.bed ? w7.bed.mean : last.bedMin)}).`;
  } else if (fresh && w7.balance != null && w7.balance < -3) {
    action = `مجموع النقص آخر ${ar(w7.n)} ليالٍ ${fmtDurLong(-w7.balance)}؛ ليلة أطول الليلة بتخفّضه.`;
  } else if (fresh && diff >= -0.25) {
    action = `اليوم ما في شي بده تصحيح — حافظ على نفس موعد النوم والنهوض.`;
  } else {
    action = `سجّل الليلة كمان، وبيصير الحساب أدق.`;
  }
  lines.push(action);

  // one factual note when the context explains part of it
  if (fresh && last.caffeineCups && last.caffeineAt && last.bedAt) {
    const h = (new Date(last.bedAt) - new Date(last.caffeineAt)) / 3600e3;
    if (h >= 0 && h < 6) {
      lines.push(`الكافيين كان قبل النوم بـ${fmtDurLong(h)}؛ نص عمره في الجسم حوالي ٥–٦ ساعات، فجزء من الليلة غالباً متأثر فيه.`);
    }
  }
  return { lines: lines.slice(0, 3), action };
}

/* ---------- weekly summary ---------- */
export function weeklySummary(state, now = new Date()) {
  const { target, w7, w14 } = metrics(state, now);
  const out = { target, w7, w14, bullets: [] };
  if (!w7.n) {
    out.bullets.push('ما في بيانات آخر ٧ أيام.');
    return out;
  }
  out.bullets.push(`آخر ${ar(w7.n)} ليالٍ: متوسط ${fmtDur(w7.avgAsleep)}، وهدفك ${fmtDur(target)}.`);
  if (w7.balance != null) {
    const word = w7.balance < 0 ? 'نقص صافي' : 'فائض صافي';
    out.bullets.push(`${word} ${fmtDurLong(Math.abs(w7.balance))} على مدى ${ar(w7.n)} ليالٍ` +
      (w7.shortNights ? ` (${ar(w7.shortNights)} ليلة تحت الهدف)` : '') + '.');
  }
  if (w7.bed && w7.bed.n >= 3) {
    out.bullets.push(`موعد النوم: متوسط ${clockLabel(w7.bed.mean)}، تفريق ±${ar(Math.round(w7.bed.sd))} دقيقة.`);
    out.bullets.push(`موعد النهوض: متوسط ${clockLabel(w7.wake.mean)}، تفريق ±${ar(Math.round(w7.wake.sd))} دقيقة.`);
  }
  if (w7.efficiency != null) {
    out.bullets.push(`كفاءة النوم ${ar(Math.round(w7.efficiency))}٪ (النوم من وقت الفراش).`);
  }
  if (w7.latencyMin != null) {
    out.bullets.push(`تأخير الدخول في النوم ${fmtDurLong(w7.latencyMin / 60)} بالمتوسط.`);
  }
  if (w14.n >= 7) {
    const delta = w7.avgAsleep - w14.avgAsleep;
    if (Math.abs(delta) >= 0.25) {
      out.bullets.push(`المتوسط ${delta > 0 ? 'أعلى' : 'أوطى'} من متوسط الأسبوعين (${fmtDur(w14.avgAsleep)}) بـ${fmtDurLong(Math.abs(delta))}.`);
    }
  }
  const best = w7.nights.reduce((a, b) => (b.asleep > a.asleep ? b : a));
  const worst = w7.nights.reduce((a, b) => (b.asleep < a.asleep ? b : a));
  if (w7.n >= 3 && best !== worst) {
    out.bullets.push(`أطول ليلة ${fmtDur(best.asleep)} (${dayName(best.key)})، وأقصرها ${fmtDur(worst.asleep)} (${dayName(worst.key)}).`);
  }
  out.verdict = verdict(w7, target);
  return out;
}

function dayName(key) {
  const [y, m, d] = key.split('-').map(Number);
  const days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  return `${days[new Date(y, m - 1, d).getDay()]} ${ar(d)}`;
}

function verdict(w, target) {
  if (w.n < 3) return { level: 'unknown', text: 'البيانات قليلة — أقل من ٣ ليالٍ، فما في حكم على الأسبوع.' };
  const parts = [];
  const avgGap = w.avgAsleep - target;
  if (avgGap <= -1) parts.push('المدة أقل من الهدف بوضوح');
  else if (avgGap <= -0.4) parts.push('المدة أقل من الهدف شوي');
  else if (avgGap >= 0.4) parts.push('المدة فوق الهدف');
  else parts.push('المدة قريبة من الهدف');
  if (w.bed && w.bed.sd > 75) parts.push('التوقيت غير منتظم');
  else if (w.bed && w.bed.sd <= 40) parts.push('التوقيت منتظم');
  if (w.efficiency != null && w.efficiency < 85) parts.push('كفاءة النوم منخفضة');
  const level = (avgGap <= -1 || (w.bed && w.bed.sd > 90)) ? 'watch' : 'ok';
  return { level, text: parts.join('، ') + '.' };
}

/* ---------- 14-night strip for the chart ---------- */
export function strip(state, days = 14, now = new Date()) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const n = state.nights[key];
    out.push({ key, asleep: n ? derive(n).asleep : null });
  }
  return out;
}

/* ================= problems → fixes ================= */
// Each item names the problem his own numbers show, the evidence, and the fix. No generic advice.
export function problems(state, now = new Date()) {
  const { target, w7, w14, all } = metrics(state, now);
  const out = [];
  const nights = all.nights;
  if (w7.n < 2) return out;

  if (w7.balance != null && w7.balance <= -2.5) {
    out.push({
      id: 'debt', severity: w7.balance <= -6 ? 'high' : 'med',
      title: 'رصيد نوم سالب على الأسبوع',
      evidence: `${ar(w7.n)} ليالٍ مسجّلة، مجموع النقص ${fmtDurLong(-w7.balance)} عن هدفك (${fmtDur(target)}). ${ar(w7.shortNights)} منها تحت الهدف.`,
      fix: `قدّم موعد النوم ${ar(Math.min(60, Math.max(15, Math.round((Math.abs(w7.balance) / 7) * 60 / 4 / 5) * 5)))} دقيقة كل ليلة لحد ما ينصفّر الرصيد؛ ما بتحتاج تنام ٩ ساعات ليلة وحدة.`,
    });
  }

  const recent = nights.slice(-10);
  if (recent.length >= 5) {
    const unwrapped = [];
    let prev = null, shift = 0;
    for (const n of recent) {
      if (n.bedMin == null) continue;
      let v = n.bedMin + shift;
      if (prev != null) {
        while (v - prev > 720) { v -= 1440; shift -= 1440; }
        while (prev - v > 720) { v += 1440; shift += 1440; }
      }
      unwrapped.push({ v, key: n.key });
      prev = v;
    }
    if (unwrapped.length >= 5) {
      const xs = unwrapped.map((_, i) => i);
      const ys = unwrapped.map((p) => p.v);
      const n = xs.length;
      const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
      const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
      const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1;
      const slope = num / den;
      const drift = slope * (n - 1);
      if (slope > 6 && drift > 40) {
        out.push({
          id: 'drift', severity: drift > 90 ? 'high' : 'med',
          title: 'وقت النوم بيتأخر تدريجياً',
          evidence: `آخر ${ar(n)} ليالٍ، وقت النوم تأخّر ${ar(Math.round(drift))} دقيقة بمعدل ${ar(Math.round(slope))} دقيقة كل ليلة.`,
          fix: 'ثبّت وقت النهوض أول (نفس الساعة كل يوم، حتى بعد ليلة قصيرة)، وقتها وقت النوم بيرجع لحاله. إذا بدك تعوّض، قدّم النوم ١٥ دقيقة كل ليلتين مش مرة وحدة.',
        });
      }
    }
  }

  if (w7.wake && w7.wake.n >= 3 && w7.wake.sd > 90) {
    out.push({
      id: 'shifts', severity: w7.wake.sd > 150 ? 'high' : 'med',
      title: 'وقت النهوض متغيّر كتير',
      evidence: `تفريق النهوض ±${ar(Math.round(w7.wake.sd))} دقيقة على ${ar(w7.wake.n)} ليالٍ.`,
      fix: 'احمي نافذة نوم ثابتة ٤ ساعات تنام فيها بنفس الوقت كل يوم، والباقي قيلولة ٢٠–٣٠ دقيقة بالنهار.',
    });
  }

  const earlyShort = nights.filter((n) => n.wakeMin != null && n.wakeMin < 7 * 60 && n.asleep != null && n.asleep < target - 1);
  if (earlyShort.length >= 2) {
    out.push({
      id: 'early', severity: earlyShort.length >= 3 ? 'high' : 'med',
      title: 'ليالٍ قصيرة قبل نهوض بكير',
      evidence: `${ar(earlyShort.length)} ليالٍ نهوضها قبل السابعة ونومها أقل من ${fmtDur(target - 1)} (${earlyShort.slice(-3).map((n) => dayName(n.key)).join('، ')}).`,
      fix: `حدّد وقت النوم من وقت النهوض: ${fmtDur(target)} + ${ar(20)} دقيقة قبل ما تنام. وإذا صار النوم أقل من ${fmtDur(target - 1.5)}، قيلولة ${ar(20)} دقيقة بتحسّن اليقظة بلا ما تأثر على نوم الليل.`,
    });
  }

  const cafLate = nights.filter((n) => n.caffeineAt && n.bedAt && (new Date(n.bedAt) - new Date(n.caffeineAt)) / 3600e3 < 6 && (new Date(n.bedAt) - new Date(n.caffeineAt)) / 3600e3 >= 0);
  if (cafLate.length >= 2) {
    out.push({
      id: 'caffeine', severity: 'med',
      title: 'كافيين قريب من النوم',
      evidence: `${ar(cafLate.length)} ليالٍ آخر كافيين فيها كان قبل النوم بأقل من ٦ ساعات.`,
      fix: 'خلّي آخر كافيين قبل النوم بـ٦ ساعات على الأقل (نص عمر الكافيين بالجسم ٥–٦ ساعات). لو بدك شي دافي قبل النوم، بلا كافيين.',
    });
  }

  if (w7.efficiency != null && w7.efficiency < 85) {
    out.push({
      id: 'efficiency', severity: w7.efficiency < 80 ? 'high' : 'med',
      title: 'وقت الفراش أطول من النوم',
      evidence: `كفاءة النوم ${ar(Math.round(w7.efficiency))}٪ (النوم ÷ وقت الفراش) على ${ar(w7.n)} ليالٍ.`,
      fix: 'إذا صحيت بالليل وما رجعت نمت خلال ٢٠ دقيقة، اقعد بغرفة تانية بضوء خفيف لحد ما تجيك النعسة، وارجع. وخلّي وقت النهوض ثابت.',
    });
  }

  const scr = nights.filter((n) => n.screenMin >= 30);
  if (scr.length >= 3) {
    out.push({
      id: 'screen', severity: 'low',
      title: 'شاشة قبل النوم',
      evidence: `${ar(scr.length)} ليالٍ فيها ${ar(30)}+ دقيقة شاشة قبل النوم.`,
      fix: 'جرّب آخر ٣٠ دقيقة بلا شاشة لثلاث ليالٍ وقارن مدة النوم وتأخير الدخول في النوم — القرار من أرقامك مش من نصيحة عامة.',
    });
  }

  const order = { high: 0, med: 1, low: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

/* ================= achievements ================= */
export function achievements(state, now = new Date()) {
  const target = +state.target || 7.5;
  const nights = sortedNights(state).map(derive);
  const list = [];
  const add = (id, title, desc, earnedAt, progress) => list.push({ id, title, desc, earnedAt, progress });

  add('first', 'أول ليلة', 'سجّلت أول ليلة نوم', nights.length ? nights[0].key : null,
    { cur: Math.min(1, nights.length), need: 1 });

  const streak = longestStreak(nights.map((n) => n.key));
  add('streak7', '٧ ليالٍ متتالية', 'تسجيل متواصل ٧ ليالٍ', streak.first7,
    { cur: Math.min(7, streak.cur), need: 7 });

  add('month30', '٣٠ ليلة', 'ثلاثين ليلة مسجّلة', nights.length >= 30 ? nights[29].key : null,
    { cur: Math.min(30, nights.length), need: 30 });

  add('hundred', '١٠٠ ليلة', 'مية ليلة مسجّلة', nights.length >= 100 ? nights[99].key : null,
    { cur: Math.min(100, nights.length), need: 100 });

  let run = 0, hitTarget = null;
  for (const n of nights) {
    if (n.asleep != null && n.asleep >= target - 0.25) {
      run++;
      if (run >= 7 && !hitTarget) hitTarget = n.key;
    } else run = 0;
  }
  add('target7', '٧ ليالٍ داخل الهدف', `سبع ليالٍ متتالية نومها ${fmtDur(target)} أو أكتر`, hitTarget,
    { cur: Math.min(7, run), need: 7 });

  let steady = null, win = [];
  for (const n of nights) {
    if (n.bedMin == null) { win = []; continue; }
    win.push(n);
    if (win.length > 7) win.shift();
    if (win.length === 7 && !steady && spreadCirc(win.map((x) => x.bedMin)) <= 60) steady = n.key;
  }
  add('steady7', 'أسبوع بمواعيد منتظمة', '٧ ليالٍ متتالية وقت النوم فيها ضمن ساعة واحدة', steady,
    { cur: steady ? 7 : Math.min(7, win.length), need: 7 });

  let earlyRun = 0, earlyHit = null;
  for (const n of nights) {
    if (n.wakeMin != null && n.wakeMin < 7 * 60 && n.asleep != null && n.asleep >= target - 0.5) {
      earlyRun++;
      if (earlyRun >= 3 && !earlyHit) earlyHit = n.key;
    } else earlyRun = 0;
  }
  add('early3', 'نهوض مبكر ٣ ليالٍ', '٣ ليالٍ نهوضها قبل السابعة ونومها داخل الهدف', earlyHit,
    { cur: Math.min(3, earlyRun), need: 3 });

  const last7 = nights.slice(-7);
  const shortFree = last7.length === 7 && last7.every((n) => n.asleep == null || n.asleep >= 6);
  add('noShort', 'أسبوع بلا ليلة قصيرة', '٧ ليالٍ ولا وحدة تحت ٦ ساعات', shortFree ? last7[6].key : null,
    { cur: last7.filter((n) => n.asleep != null && n.asleep >= 6).length, need: 7 });

  return list;
}

function spreadCirc(mins) {
  let best = 0;
  for (const a of mins) for (const b of mins) {
    const d = Math.abs(a - b) % 1440;
    best = Math.max(best, Math.min(d, 1440 - d));
  }
  return best;
}

function longestStreak(keys) {
  let cur = 0, best = 0, first7 = null;
  let prevDate = null;
  for (const k of keys) {
    const [y, m, d] = k.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const consecutive = prevDate && Math.round((date - prevDate) / 86400e3) === 1;
    if (consecutive) cur++; else cur = 1;
    if (cur >= 7 && !first7) first7 = k;
    best = Math.max(best, cur);
    prevDate = date;
  }
  return { cur, best, first7 };
}

/* ---------- dashboard: his numbers, each against his own 14-night baseline ---------- */
const MIN_N = 3;
const meanOf = (a) => {
  const v = a.filter((x) => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};
const extraOf = (n, k) => (n.extras && n.extras[k] != null ? n.extras[k] : null);

export function dashboard(state, now = new Date()) {
  const target = +state.target || 7.5;
  const d7 = nightsWithin(state, 7, now).map(derive);
  const d14 = nightsWithin(state, 14, now).map(derive);
  const a7 = d7.filter((n) => n.asleep != null);
  const a14 = d14.filter((n) => n.asleep != null);

  const avg = (arr, f) => {
    const v = arr.map(f).filter((x) => x != null);
    return v.length >= MIN_N ? meanOf(v) : null;
  };

  const rows = [];
  const add = (label, kind, f, note) => {
    const v7 = avg(a7, f);
    const v14 = avg(a14, f);
    if (v7 == null && v14 == null) return;
    rows.push({ label, kind, v7, v14, note: note || '' });
  };

  add('النوم بالليلة', 'dur', (n) => n.asleep);
  add('كفاءة النوم', 'pct', (n) => n.efficiency);
  add('تأخير الدخول', 'min', (n) => (n.latency != null ? n.latency * 60 : null));
  add('النبض', 'num', (n) => extraOf(n, 'hr'), 'bpm');
  add('HRV', 'num', (n) => extraOf(n, 'hrv'), 'ms');
  add('SpO2', 'num', (n) => extraOf(n, 'spo2'), '%');
  add('معدل التنفس', 'num', (n) => extraOf(n, 'rr'), 'brpm');

  const sd = (arr, f) => {
    const v = arr.map(f).filter((x) => x != null);
    if (v.length < MIN_N) return null;
    const m = meanOf(v);
    return Math.sqrt(meanOf(v.map((x) => (x - m) ** 2)));
  };
  const sd7 = sd(d7.filter((n) => n.bedMin != null), (n) => n.bedMin);
  const sd14 = sd(d14.filter((n) => n.bedMin != null), (n) => n.bedMin);
  if (sd7 != null || sd14 != null) rows.push({ label: 'ثبات وقت النوم', kind: 'min', v7: sd7, v14: sd14, note: 'انحراف' });

  const sum = (f) => {
    const v = a14.map(f).filter((x) => x != null);
    return v.length >= MIN_N ? v.reduce((s, x) => s + x, 0) : null;
  };
  const totAsleep = sum((n) => n.asleep);
  const deep = sum((n) => n.deep);
  const rem = sum((n) => n.rem);
  let light = sum((n) => n.light);
  if (light == null && totAsleep != null && deep != null && rem != null) light = totAsleep - deep - rem;
  const split = totAsleep ? {
    deep: deep != null ? (deep / totAsleep) * 100 : null,
    light: light != null ? (light / totAsleep) * 100 : null,
    rem: rem != null ? (rem / totAsleep) * 100 : null,
    nights: a14.length,
  } : null;

  const balance7 = a7.length >= MIN_N ? a7.reduce((s, n) => s + (n.asleep - target), 0) : null;
  const balance14 = a14.length >= MIN_N ? a14.reduce((s, n) => s + (n.asleep - target), 0) : null;

  return {
    target,
    n7: a7.length,
    n14: a14.length,
    rows,
    split,
    balance7,
    balance14,
    shortNights7: a7.filter((n) => n.asleep < target - 0.25).length,
  };
}

/* ---------- commitments: the small set of named behaviours, defined in coach.json ---------- */
export function commitments(state, defs, now = new Date()) {
  const d14 = nightsWithin(state, 14, now).map(derive);
  const d7 = nightsWithin(state, 7, now).map(derive);
  const last = d14.length ? d14[d14.length - 1] : null;
  const med = (arr) => {
    const v = arr.filter((x) => x != null).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  };
  const wakeMed = med(d14.map((n) => n.wakeMin));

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

  return (defs || []).map((def) => {
    let streak = 0;
    for (let i = d14.length - 1; i >= 0; i--) {
      if (evalOne(def, d14[i]) === true) streak++;
      else break;
    }
    return {
      id: def.id,
      label: def.label,
      kind: def.kind,
      last: evalOne(def, last),
      streak,
      week: d7.map((n) => evalOne(def, n)),
    };
  });
}
