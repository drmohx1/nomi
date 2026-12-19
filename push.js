// push.js — real Web Push (VAPID). The subscription is stored by our own Cloudflare Worker, which also
// runs the schedule (see nomi-push/src/index.js). Nothing else is sent.
export const API_BASE = 'https://nomi-push.drmohx1.workers.dev';
export const VAPID_PUBLIC = 'BGy1gq2k87MY-0bJceUql_QsbRAhXXhjEBXVB1FMhxk8YJNIuUbLJeLJUtTRnnO-bW8PEstaqiBfmXrPHo5aNhk';

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64ToBytes(s) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : '';
  const bin = atob(t + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
const toMins = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (isFinite(h) ? h : 0) * 60 + (isFinite(m) ? m : 0);
};

/** the times the worker should send at, in his local minutes-of-day */
export function planFromState(state, usualBed, usualWake) {
  const bed = usualBed != null ? usualBed : 23 * 60;
  const wake = usualWake != null ? usualWake : 8 * 60;
  let morning = Math.round(wake + 60);
  if (morning < 6 * 60) morning = 6 * 60;
  if (morning > 13 * 60) morning = 13 * 60;
  const r = state.settings && state.settings.reminders ? state.settings.reminders : {};
  const eve = r.eveningAt != null ? toMins(r.eveningAt) : Math.round(bed) - 30;
  const mor = r.morningAt != null ? toMins(r.morningAt) : morning;
  return {
    evening: r.evening !== false,
    morning: r.morning !== false,
    eveningAt: ((Math.round(eve) % 1440) + 1440) % 1440,
    bedtimeAt: ((Math.round(bed) % 1440) + 1440) % 1440,
    morningAt: ((Math.round(mor) % 1440) + 1440) % 1440,
  };
}

export function stateForPush(state) {
  const nights = Object.values(state.nights || {}).sort((a, b) => (a.key < b.key ? -1 : 1));
  const last = nights[nights.length - 1];
  const t = +state.target || 7.5;
  const th = Math.floor(t);
  const tm = Math.round((t - th) * 60);
  return {
    lastNightKey: last ? last.key : null,
    lastNightText: last ? `${clockOf(last.bedAt)}→${clockOf(last.wakeAt)}` : '',
    targetText: tm ? `${th}:${String(tm).padStart(2, '0')}` : `${th}:00`,
  };
}

function clockOf(iso) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function post(path, body) {
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  return { ok: res.ok && data.ok !== false, status: res.status, data };
}

export async function currentSubscription() {
  if (!supported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch (e) { return null; }
}

export async function enablePush(state, plan) {
  if (!supported()) {
    return { ok: false, reason: 'هالمتصفح ما بيدعم Web Push. على iPhone لازم iOS 16.4+ والتطبيق مضاف عالشاشة الرئيسية.' };
  }
  if (isIOS() && !isStandalone()) {
    return { ok: false, reason: 'على iPhone: أضف التطبيق عالشاشة الرئيسية أول (زر المشاركة ← إضافة إلى الشاشة الرئيسية)، وبعدها افتحه من الأيقونة وشغّل الإشعارات.' };
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: 'المتصفح ما سمح بالإشعارات — بتقدر تسمح من إعدادات الموقع.' };

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
  }
  const res = await post('/api/subscribe', {
    subscription: sub.toJSON(),
    tz: -new Date().getTimezoneOffset(),
    plan,
    state: stateForPush(state),
  });
  if (!res.ok) return { ok: false, reason: 'السيرفر ما رد (' + res.status + ')' };
  return { ok: true };
}

export async function syncPush(state, plan) {
  const sub = await currentSubscription();
  if (!sub) return { ok: false, reason: 'ما في اشتراك' };
  return post('/api/sync', {
    endpoint: sub.endpoint,
    tz: -new Date().getTimezoneOffset(),
    plan,
    state: stateForPush(state),
  });
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return { ok: true };
  try { await post('/api/unsubscribe', { endpoint: sub.endpoint }); } catch (e) { /* ignore */ }
  await sub.unsubscribe().catch(() => {});
  return { ok: true };
}

export async function testPush() {
  const sub = await currentSubscription();
  if (!sub) return { ok: false, reason: 'ما في اشتراك — شغّل الإشعارات أول' };
  return post('/api/test', { endpoint: sub.endpoint });
}
