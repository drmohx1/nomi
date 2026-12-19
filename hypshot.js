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

// the plot is the block of stage colours. Its peaks are narrow and its valleys sparse,
// so the box is grown out from the densest row and column, tolerating a few empty rows
// (never a whole gap of page background) and stopping where the colour really ends.
const GAP_ROWS = 16;
const GAP_COLS = 14;

function grow(counts, peak, th, gapMax, lo, hi) {
  let a = peak, b = peak, gap = 0;
  for (let i = peak; i > lo; i--) {
    if (counts[i - 1] >= th) { a = i - 1; gap = 0; }
    else if (++gap > gapMax) break;
  }
  gap = 0;
  for (let i = peak; i < hi; i++) {
    if (counts[i + 1] >= th) { b = i + 1; gap = 0; }
    else if (++gap > gapMax) break;
  }
  return [a, b];
}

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
  const [y0, y1] = grow(rowCount, yPeak, Math.max(2, maxR * 0.05), GAP_ROWS, 0, h - 1);
  if (y1 - y0 < 20) return null;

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
  const [x0, x1] = grow(colCount, xPeak, Math.max(2, maxC * 0.05), GAP_COLS, 0, w - 1);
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
