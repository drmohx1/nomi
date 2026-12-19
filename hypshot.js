// hypshot.js — read the night's shape out of a Huawei sleep screenshot.
// The chart is classified column by column against the three stage colours,
// smoothed, and turned into segments. It never trusts itself: the caller
// compares the totals it produces with the totals printed on the screenshot.
const REF = {
  deep: [127, 50, 218],
  light: [184, 83, 221],
  rem: [236, 136, 134],
};
const TOL = 150;

function nearestStage(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 18) return null;
  let best = null;
  let bestD = 1e9;
  for (const k of Object.keys(REF)) {
    const [rr, gg, bb] = REF[k];
    const d = Math.abs(r - rr) + Math.abs(g - gg) + Math.abs(b - bb);
    if (d < bestD) { bestD = d; best = k; }
  }
  return bestD < TOL ? best : null;
}

function medianSmooth(arr, k = 7) {
  const out = [];
  const h = Math.floor(k / 2);
  for (let i = 0; i < arr.length; i++) {
    const win = arr.slice(Math.max(0, i - h), i + h + 1).filter(Boolean);
    if (!win.length) { out.push(null); continue; }
    const counts = {};
    for (const v of win) counts[v] = (counts[v] || 0) + 1;
    out.push(Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a)));
  }
  return out;
}

async function toCanvas(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  return { c, w: bmp.width, h: bmp.height };
}

// the plot is the dense block of stage colours: find the densest row and column,
// then grow out from each while the band stays dense. Legend dots and text are sparse
// and cannot pull the box open the way a global min/max does.
function findPlot(data, w, h) {
  const rowCount = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (nearestStage(data[i], data[i + 1], data[i + 2])) rowCount[y]++;
    }
  }
  let maxR = 0, yPeak = -1;
  for (let y = 0; y < h; y++) if (rowCount[y] > maxR) { maxR = rowCount[y]; yPeak = y; }
  if (!maxR) return null;
  const rTh = Math.max(3, maxR * 0.25);
  let y0 = yPeak, y1 = yPeak;
  while (y0 > 0 && rowCount[y0 - 1] >= rTh) y0--;
  while (y1 < h - 1 && rowCount[y1 + 1] >= rTh) y1++;
  if (y1 - y0 < 15) return null;

  const colCount = new Int32Array(w);
  for (let y = y0; y <= y1; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (nearestStage(data[i], data[i + 1], data[i + 2])) colCount[x]++;
    }
  }
  let maxC = 0, xPeak = -1;
  for (let x = 0; x < w; x++) if (colCount[x] > maxC) { maxC = colCount[x]; xPeak = x; }
  if (!maxC) return null;
  const cTh = Math.max(3, maxC * 0.2);
  let x0 = xPeak, x1 = xPeak;
  while (x0 > 0 && colCount[x0 - 1] >= cTh) x0--;
  while (x1 < w - 1 && colCount[x1 + 1] >= cTh) x1++;
  if (x1 - x0 < 40) return null;
  return { x0, x1, y0, y1 };
}

function classifyColumn(data, w, x, y0, y1) {
  const counts = { deep: 0, light: 0, rem: 0 };
  for (let y = y0; y <= y1; y++) {
    const i = (y * w + x) * 4;
    const k = nearestStage(data[i], data[i + 1], data[i + 2]);
    if (k) counts[k]++;
  }
  const total = counts.deep + counts.light + counts.rem;
  if (total < 3) return null;
  return Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a));
}

export async function extractHypnogram(file, spanMin) {
  const { c, w, h } = await toCanvas(file);
  const data = c.getContext('2d').getImageData(0, 0, w, h).data;
  const plot = findPlot(data, w, h);
  if (!plot) return { ok: false, reason: 'ما لقيت رسم المراحل بالصورة' };
  const raw = [];
  for (let x = plot.x0; x <= plot.x1; x++) raw.push(classifyColumn(data, w, x, plot.y0, plot.y1));
  const cols = medianSmooth(raw);
  const n = cols.length;
  const span = spanMin && spanMin > 30 ? spanMin : 0;
  if (!span) return { ok: false, reason: 'ما في إجمالي نوم أستند عليه' };

  // runs -> segments
  const segments = [];
  let start = 0;
  let prev = cols[0];
  for (let i = 1; i <= n; i++) {
    const cur = i < n ? cols[i] : '__end__';
    if (cur !== prev) {
      if (prev) segments.push({ stage: prev, startMin: (start / n) * span, endMin: (i / n) * span });
      start = i;
      prev = cur;
    }
  }
  if (!segments.length) return { ok: false, reason: 'الرسم ما انقرأ' };

  const totals = { deep: 0, light: 0, rem: 0 };
  for (const s of segments) totals[s.stage] += s.endMin - s.startMin;
  const awakeMin = span - (totals.deep + totals.light + totals.rem);
  return {
    ok: true,
    segments: segments.map((s) => ({ stage: s.stage, startMin: Math.round(s.startMin), endMin: Math.round(s.endMin) })),
    totals,
    awakeMin,
    plot,
    columns: n,
  };
}

// the honest check: does the shape agree with what the screenshot prints?
export function compareTotals(extracted, printed, toleranceMin = 5) {
  if (!extracted || !extracted.ok || !printed) return { ok: true, rows: [] };
  const rows = ['deep', 'light', 'rem'].map((k) => {
    const got = extracted.totals[k];
    const want = printed[k];
    const diff = want == null ? null : got - want;
    return { stage: k, got, want, diff, bad: diff != null && Math.abs(diff) > toleranceMin };
  });
  return { ok: rows.every((r) => !r.bad), rows };
}
