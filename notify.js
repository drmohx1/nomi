// notify.js — reminders inside the app, plus the hook where real push would go.
//
// Honest platform note (also shown in the UI): a web app cannot schedule a notification by itself.
// In-app reminders fire while the app is open. A real background push on iOS needs the app installed to
// the home screen (iOS 16.4+) AND a push service with VAPID keys — a server this app does not have.
// `enablePush()` below is the single place that would change if a server is added later.

export const REMINDER_DEFAULTS = {
  on: false,
  evening: true,       // nudge before the usual bedtime
  morning: true,       // nudge to log the night after waking
  eveningLeadMin: 30,
  lastFired: {},       // { evening: 'YYYY-MM-DD', morning: 'YYYY-MM-DD' }
};

export function reminderState(state) {
  return { ...REMINDER_DEFAULTS, ...(state.settings && state.settings.reminders ? state.settings.reminders : {}) };
}

export function setReminders(state, patch) {
  state.settings = state.settings || {};
  state.settings.reminders = { ...reminderState(state), ...patch };
  return state.settings.reminders;
}

const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pad = (n) => String(n).padStart(2, '0');
const clock = (mins) => {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/** his usual bedtime from the last 7 logged nights (median of clock minutes, wrap-safe) */
export function usualBedtime(state, now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13);
  const mins = Object.values(state.nights)
    .filter((n) => n.bedAt && new Date(n.bedAt) >= from)
    .map((n) => {
      const d = new Date(n.bedAt);
      return d.getHours() * 60 + d.getMinutes();
    })
    .sort((a, b) => a - b);
  if (!mins.length) return 23 * 60;
  return mins[Math.floor(mins.length / 2)];
}

/** what, if anything, is due right now */
export function due(state, now = new Date()) {
  const r = reminderState(state);
  if (!r.on) return null;
  const today = keyOf(now);
  const mins = now.getHours() * 60 + now.getMinutes();
  const bed = usualBedtime(state, now);

  if (r.evening && r.lastFired.evening !== today) {
    const start = bed - r.eveningLeadMin;
    const inWindow = ((mins - start) + 1440) % 1440 <= 45;   // 45-minute window from the nudge time
    if (inWindow && !state.open) {
      return {
        kind: 'evening', key: today,
        title: 'قرب موعد نومك',
        body: `موعد نومك المعتاد ${clock(bed)}. إذا بدك تحافظ على ${clock(bed)}، خلّص اللي بيدك هلق.`,
      };
    }
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yKey = keyOf(yesterday);
  if (r.morning && r.lastFired.morning !== today && mins >= 8 * 60 && mins <= 13 * 60) {
    if (state.open && (now - new Date(state.open.bedAt)) > 60 * 60e3) {
      return {
        kind: 'morning', key: today,
        title: 'صحيت؟',
        body: 'سجّل نومتك بضغطة — بدك ١٥ ثانية بس.',
      };
    }
    if (!state.nights[yKey] && !state.nights[today]) {
      return {
        kind: 'morning', key: today,
        title: 'ليلة أمس مش مسجّلة',
        body: 'سجّلها قبل ما تنسى التفاصيل — أو ارفع سكرين شوت من هواوي.',
      };
    }
  }
  return null;
}

export function markFired(state, kind, now = new Date()) {
  const r = reminderState(state);
  r.lastFired = { ...r.lastFired, [kind]: keyOf(now) };
  setReminders(state, { lastFired: r.lastFired });
}

export async function askPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch (e) {
    return 'denied';
  }
}

export function systemNotify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, tag: 'nomi-reminder' });
    }
  } catch (e) { /* ignore */ }
}

/**
 * Real push (iOS/Android, app closed) needs a push service: a server holding VAPID keys, a
 * subscription stored per device, and a scheduler. Nothing here fakes it.
 */
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, reason: 'هالمتصفح ما بيدعم Web Push — على iPhone لازم التطبيق يكون مضاف على الشاشة الرئيسية (iOS 16.4+).' };
  }
  return {
    ok: false,
    reason: 'الإشعارات الحقيقية بتحتاج سيرفر يحمل مفاتيح VAPID ويبعت الإشعار. ما في سيرفر لهالتطبيق، فالتذكيرات شغالة جوا التطبيق.',
  };
}
