// cloud.js — optional sync to HIS OWN Firebase project (Spark plan, no billing).
// Nothing here runs unless cloud-config.js carries a project config. localStorage
// stays the source of truth on the device; the cloud copy is a mirror under his uid,
// and two devices merge night by night instead of overwriting each other.
let cfg = null;
try { cfg = (await import('./cloud-config.js?v=66')).default; } catch (e) { cfg = null; }

let fb = null;
let user = null;
let db = null;
let unsubDoc = null;
let pushTimer = null;
let lastPush = null;

export const enabled = () => !!(cfg && cfg.apiKey && cfg.projectId);
export const currentUser = () => user;

export async function ready() {
  if (!enabled()) return null;
  if (fb) return fb;
  const appMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
  const authMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
  const dbMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
  const app = appMod.initializeApp(cfg);
  const auth = authMod.getAuth(app);
  db = dbMod.getFirestore(app);
  fb = { app, auth, db, authMod, dbMod };
  return fb;
}

const docRef = () => fb.dbMod.doc(db, 'users', user.uid, 'data', 'main');

// popup first; iOS Safari blocks popups often enough that redirect is the fallback
export async function signIn() {
  const f = await ready();
  if (!f) throw new Error('no-config');
  const provider = new f.authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  // iOS and an installed (standalone) app cannot open the popup Firebase needs:
  // the window opens blank and the flow never starts. Go straight to the redirect.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (ios || standalone) {
    await f.authMod.signInWithRedirect(f.auth, provider);
    return null;
  }
  try {
    const res = await f.authMod.signInWithPopup(f.auth, provider);
    user = res.user;
    return user;
  } catch (e) {
    await f.authMod.signInWithRedirect(f.auth, provider);
    return null;
  }
}

// returns the user when the page came back from a redirect sign-in
export async function completeRedirect() {
  const f = await ready();
  if (!f) return null;
  try {
    const res = await f.authMod.getRedirectResult(f.auth);
    if (res && res.user) { user = res.user; return user; }
  } catch (e) { /* nothing to finish */ }
  return null;
}

export function onAuth(cb) {
  if (!enabled()) return;
  ready().then((f) => {
    if (!f) return;
    f.authMod.onAuthStateChanged(f.auth, (u) => { user = u || null; cb(user); });
  });
}

export async function signOut() {
  const f = await ready();
  if (!f) return;
  if (unsubDoc) { unsubDoc(); unsubDoc = null; }
  await f.authMod.signOut(f.auth);
  user = null;
}

export async function pull() {
  const f = await ready();
  if (!f || !user) return null;
  const snap = await f.dbMod.getDoc(docRef());
  return snap.exists() ? snap.data() : null;
}

export async function push(state) {
  const f = await ready();
  if (!f || !user) return false;
  const body = JSON.parse(JSON.stringify(state));
  body.updatedAt = new Date().toISOString();
  // A device with nothing on it must never erase the cloud. If this device has no
  // nights and the cloud has some, the cloud is the truth: skip the push entirely.
  if (!Object.keys(body.nights || {}).length) {
    try {
      const snap = await f.dbMod.getDoc(docRef());
      const remoteNights = snap.exists() ? (snap.data().nights || {}) : {};
      if (Object.keys(remoteNights).length) return false;
    } catch (e) { /* cannot tell: fall through and push */ }
  }
  // merge, never replace: a night written from another device stays where it is
  await f.dbMod.setDoc(docRef(), body, { merge: true });
  lastPush = body.updatedAt;
  return true;
}

// a save on this device lands in the cloud once, shortly after, and never in a storm
export function pushSoon(state) {
  if (!enabled() || !user) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushTimer = null; push(state).catch(() => {}); }, 1200);
}

export function subscribe(cb) {
  if (!enabled()) return;
  ready().then((f) => {
    if (!f || !user) return;
    if (unsubDoc) unsubDoc();
    unsubDoc = f.dbMod.onSnapshot(docRef(), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.updatedAt && data.updatedAt === lastPush) return; // our own echo
      cb(data);
    }, () => {});
  });
}

export const lastPushAt = () => lastPush;

// two copies of the same app: nights and journal union by key, newest entry wins,
// and nothing he wrote on one device is thrown away by the other
export function mergeStates(local, remote) {
  if (!remote) return local;
  const out = { ...local };
  const newer = (a, b) => {
    const ta = a && (a.savedAt || a.updatedAt) ? new Date(a.savedAt || a.updatedAt).getTime() : 0;
    const tb = b && (b.savedAt || b.updatedAt) ? new Date(b.savedAt || b.updatedAt).getTime() : 0;
    return tb > ta ? b : a;
  };
  const nights = { ...(remote.nights || {}) };
  for (const k of Object.keys(local.nights || {})) {
    nights[k] = nights[k] ? newer(local.nights[k], nights[k]) : local.nights[k];
  }
  out.nights = nights;

  const journal = { ...(remote.journal || {}) };
  for (const k of Object.keys(local.journal || {})) {
    journal[k] = journal[k] ? newer(local.journal[k], journal[k]) : local.journal[k];
  }
  out.journal = journal;

  const remoteNewer = remote.updatedAt && (!local.updatedAt || new Date(remote.updatedAt) > new Date(local.updatedAt));
  out.target = remoteNewer && remote.target != null ? remote.target : local.target;
  out.fajr = remoteNewer && remote.fajr ? remote.fajr : local.fajr;
  out.settings = { ...(local.settings || {}), ...(remote.settings || {}), ...(local.settings || {}) };
  out.dayStart = local.dayStart != null ? local.dayStart : remote.dayStart;
  out.imports = local.imports || remote.imports || [];
  out.open = local.open || null;
  return out;
}

// ---- push: one real notification on the phone ---------------------------------
let lastToken = null;

export async function enablePush() {
  const f = await ready();
  if (!f) throw new Error('no-config');
  if (!('Notification' in window)) throw new Error('no-notify');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('denied');
  const reg = await navigator.serviceWorker.register('./firebase-messaging-sw.js', { scope: './' });
  const msgMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js');
  const messaging = msgMod.getMessaging(f.app);
  const token = await msgMod.getToken(messaging, { vapidKey: cfg.vapidKey, serviceWorkerRegistration: reg });
  if (!token) throw new Error('no-token');
  lastToken = token;
  if (user) {
    try {
      await f.dbMod.setDoc(f.dbMod.doc(db, 'users', user.uid, 'data', 'push'),
        { token, at: new Date().toISOString() }, { merge: true });
    } catch (e) { /* the token still works for a test; it just is not filed yet */ }
  }
  return token;
}

export const pushTokenValue = () => lastToken;

// ---- no login, ever ------------------------------------------------------------
// The app opens straight into الليلة. If the device already carries a session it is
// used silently; if it does not, an anonymous session is created behind the scenes.
export async function ensureSession() {
  const f = await ready();
  if (!f) return null;
  if (user) return user;
  try {
    const res = await f.authMod.signInAnonymously(f.auth);
    user = res.user;
    return user;
  } catch (e) {
    return null;
  }
}

export const isAnonymous = () => !!(user && user.isAnonymous);
