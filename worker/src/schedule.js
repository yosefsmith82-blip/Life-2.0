// Decides which reminders are due right now, in the user's time zone.
import { dailyChallenge } from '../../data.js';

export const WINDOW_MIN = 15; // the Cron Trigger runs every 15 minutes

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Local date/time parts for a moment in an IANA time zone (handles daylight saving). */
export function localParts(date, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    y: +p.year, m: +p.month, d: +p.day,
    hour: +p.hour, minute: +p.minute,
    dow: WEEKDAYS[p.weekday],
    minutes: +p.hour * 60 + +p.minute,
    dateKey: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`,
  };
}

const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };

/** No reminders from Friday 2 pm until Saturday night (Shabbat). */
export function isQuiet(t) {
  return t.dow === 6 || (t.dow === 5 && t.minutes >= 14 * 60);
}

export const DEFAULT_PREFS = {
  challenge: { on: true, time: '12:30' },
  checkin: { on: true, time: '21:00' },
  reflection: { on: true, time: '20:00' },
};

/**
 * Returns the notifications due in this 15-minute window.
 * Each: { kind, title, body, url, tag }
 */
export function dueNotifications(now, timeZone, prefs = DEFAULT_PREFS, level = 1) {
  const t = localParts(now, timeZone);
  if (isQuiet(t)) return [];
  const p = { ...DEFAULT_PREFS, ...(prefs || {}) };
  const inWindow = (hhmm) => { const s = toMin(hhmm); return t.minutes >= s && t.minutes < s + WINDOW_MIN; };
  const out = [];

  // Today's challenge: Sunday to Friday
  if (p.challenge?.on && t.dow <= 5 && inWindow(p.challenge.time)) {
    out.push({
      kind: 'challenge',
      title: "Today's challenge",
      body: dailyChallenge(level, t.y, t.m, t.d),
      url: './?tab=today',
      tag: 'challenge',
    });
  }
  // Stamp + check-in: Sunday to Thursday
  if (p.checkin?.on && t.dow <= 4 && inWindow(p.checkin.time)) {
    out.push({
      kind: 'checkin',
      title: 'Comfort Zone Passport',
      body: 'Log your stamp and do your check-in',
      url: './?action=checkin',
      tag: 'checkin',
    });
  }
  // Monthly reflection: first Sunday of the month
  if (p.reflection?.on && t.dow === 0 && t.d <= 7 && inWindow(p.reflection.time)) {
    out.push({
      kind: 'reflection',
      title: 'Monthly reflection',
      body: 'Where you started vs. now. Take five minutes to look back.',
      url: './?action=reflect',
      tag: 'reflection',
    });
  }
  return out.map((n) => ({ ...n, dateKey: t.dateKey }));
}
