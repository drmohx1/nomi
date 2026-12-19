# Firebase (Spark plan, no billing)

The app works fully offline with no project at all. With a project it mirrors his
nights to his own account so a night saved on his phone survives a reinstall and
shows up on another device.

## Console steps (once, by the account owner)

1. https://console.firebase.google.com → **Create project** → name `nomi` → Google
   Analytics **off** → Create. Stay on the **Spark** plan; nothing here needs billing.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**, set a
   support email, Save.
3. **Build → Firestore Database → Create database** → *Production mode* → region
   `europe-west1` (or `me-central1`) → Enable.
4. **Firestore → Rules** → paste `firestore.rules` from this repo → Publish.
5. **Project settings (gear) → Your apps → Web (</>)** → nickname `nomi` → Register.
   Copy the `firebaseConfig` object.
6. **Authentication → Settings → Authorized domains** → add `drmohx1.github.io`.
7. Paste the config into `cloud-config.js` in this repo and deploy.

## What the client does

- `cloud.js` loads Firebase only when `cloud-config.js` has an `apiKey` and `projectId`.
- Sign-in is Google only, popup with a redirect fallback for iOS Safari.
- On sign-in: pull `users/{uid}/data/main`, merge into the local state, push back,
  then stay subscribed so another device's night appears without a reload.
- Every save schedules one push 1.2 s later; a failed push never blocks the device.
- Merge is per key: nights and journal entries union by key, newest `savedAt` wins,
  so two devices cannot overwrite each other's night.

## What is stored

Nights (times, stages, score), the journal, target, Fajr, settings, import audit.
It lives in his own project under his uid and nowhere else. The public repo carries
only `cloud-config.js` — project identifiers, which are public by design — and never
any of his data.

## Free tier headroom

Spark gives 50k document reads and 20k writes a day, 1 GiB stored. One document per
user, one write per save, one read per sign-in: a decade of nightly use is a rounding
error against that.
