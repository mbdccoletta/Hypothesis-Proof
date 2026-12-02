/**
 * Times as Dynatrace apps show them: in the user's timezone (set once by tz.ts from the Dynatrace profile).
 * Plain JS so the canvas, the detectors and the tests share it.
 */
let TZ;
export const setTz = (tz) => { TZ = tz || undefined; };
export const getTz = () => TZ;
const f = (t, o) => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleString("en-US", { ...o, timeZone: TZ }); };
/** 2:05 PM, the clock format the rest of the app uses */
export const hm = (t) => f(t, { hour: "numeric", minute: "2-digit" });
/** Nov 24 */
export const md = (t) => f(t, { month: "short", day: "numeric" });
/** Nov 24, 2:05 PM */
export const mdhm = (t) => f(t, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** minutes the user's timezone is ahead of UTC at time t */
export const tzOffsetMin = (t) => { const d = new Date(t); if (isNaN(d)) return 0;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(d).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - (d.getTime() - d.getSeconds() * 1000 - d.getMilliseconds())) / 60000); };

/**
 * The SRE Agent writes times in UTC ("02:40 UTC", "23:42:08Z", "2026-11-30T02:50:00Z"). Shown to the user they read
 * in the user's timezone, like every other time in Dynatrace. Only prose goes through here, never a query.
 * anchor: when the text was written (the run), to know the UTC offset of that day.
 */
export function localizeUtc(text, anchor) {
  if (typeof text !== "string" || !text) return text;
  const off = tzOffsetMin(anchor ?? Date.now());
  if (!off && (TZ === "UTC" || TZ === "Etc/UTC")) return text;
  const clock = (h, m, s) => { let t = (h * 60 + m + off) % 1440; if (t < 0) t += 1440;
    const H = Math.floor(t / 60), h12 = H % 12 || 12; return `${h12}:${String(t % 60).padStart(2, "0")}${s ?? ""} ${H < 12 ? "AM" : "PM"}`; };
  return text
    .replace(/\b(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?Z\b/g, (m0) => { const d = Date.parse(m0); return isNaN(d) ? m0 : mdhm(d); })
    .replace(/\b([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?(?:\s?UTC\b|Z\b)/g, (m0, h, m, s) => clock(+h, +m, s));
}
