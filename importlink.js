// importlink.js — a night arrives as a link, not as a file.
// The payload rides in the URL fragment (#import=...), which the browser never sends
// to the server, so his nights stay private even though the app is a public page.
// It is base64url of gzip'd JSON, or plain base64url JSON when gzip is unavailable.

const MAGIC = [0x1f, 0x8b];

function b64urlToBytes(s) {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b.length % 4 ? '='.repeat(4 - (b.length % 4)) : '';
  const bin = atob(b + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function bytesToText(bytes) {
  if (bytes.length > 2 && bytes[0] === MAGIC[0] && bytes[1] === MAGIC[1] && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}

export async function payloadFromText(text) {
  const m = /import=([A-Za-z0-9\-_]{40,})/.exec(String(text || ''));
  if (!m) return null;
  try {
    const data = JSON.parse(await bytesToText(b64urlToBytes(m[1])));
    if (!data || !data.nights || typeof data.nights !== 'object') return null;
    return data;
  } catch (e) { return null; }
}

export async function payloadFromHash(hash = location.hash) {
  const m = /(?:^#|&)import=([A-Za-z0-9\-_]+)/.exec(hash || '');
  if (!m) return null;
  try {
    const text = await bytesToText(b64urlToBytes(m[1]));
    const data = JSON.parse(text);
    if (!data || !data.nights || typeof data.nights !== 'object') return null;
    return data;
  } catch (e) { return null; }
}

const stamp = (n) => (n && (n.savedAt || n.updatedAt) ? new Date(n.savedAt || n.updatedAt).getTime() : 0);

// the same rule as the rest of the app: a night already on the device is kept
// unless the incoming one is explicitly newer, and nothing is ever deleted
export function mergeNights(state, incoming) {
  let changed = 0;
  for (const key of Object.keys(incoming || {})) {
    const next = incoming[key];
    if (!next || !next.bedAt || !next.wakeAt) continue;
    const cur = state.nights[key];
    if (!cur) { state.nights[key] = { ...next, key }; changed++; continue; }
    if (stamp(next) > stamp(cur)) { state.nights[key] = { ...cur, ...next, key }; changed++; }
  }
  return changed;
}

export function stripHash() {
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* nothing to strip */ }
}
