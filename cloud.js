// cloud.js — optional sync to HIS OWN Firebase project.
// Nothing here runs unless a project config is present in cloud-config.js.
// Data stays in localStorage; the cloud copy is a mirror, scoped to his uid.
let cfg = null;
try { cfg = (await import('./cloud-config.js')).default; } catch (e) { cfg = null; }

let fb = null;
let user = null;
let db = null;

export const enabled = () => !!(cfg && cfg.apiKey && cfg.projectId);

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

export async function signIn() {
  const f = await ready();
  if (!f) throw new Error('no-config');
  const provider = new f.authMod.GoogleAuthProvider();
  const res = await f.authMod.signInWithPopup(f.auth, provider);
  user = res.user;
  return user;
}

export async function signOut() {
  const f = await ready();
  if (!f) return;
  await f.authMod.signOut(f.auth);
  user = null;
}

export function currentUser() {
  return user;
}

export async function pull() {
  const f = await ready();
  if (!f || !user) return null;
  const ref = f.dbMod.doc(db, 'users', user.uid, 'data', 'main');
  const snap = await f.dbMod.getDoc(ref);
  return snap.exists() ? snap.data() : null;
}

export async function push(state) {
  const f = await ready();
  if (!f || !user) return false;
  const ref = f.dbMod.doc(db, 'users', user.uid, 'data', 'main');
  await f.dbMod.setDoc(ref, { ...JSON.parse(JSON.stringify(state)), updatedAt: new Date().toISOString() }, { merge: true });
  return true;
}
