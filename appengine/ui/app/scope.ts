import type { FilterSegment } from "@dynatrace-sdk/client-query";
import { DIMS, type Group } from "./groups";
import { APP_TZ } from "./tz";

/** What the Overview and Problems pages look at: a timeframe and platform segments. Lives in the URL (tf_from, tf_to, seg)
    so a filtered view can be shared or reloaded as is. */
export type Scope = { from: string; to: string; segments: FilterSegment[]; group?: Group | null };

export const DEFAULT_SCOPE: Scope = { from: "now()-7d", to: "now()", segments: [] };
export const SCOPE_KEYS = ["tf_from", "tf_to", "seg", "grp"];

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

export function scopeFromParams(q: URLSearchParams): Scope {
  let segments: FilterSegment[] = [];
  try { const s = q.get("seg"); if (s) segments = JSON.parse(unb64(s)); } catch { /* bad link: no segments */ }
  const gp = q.get("grp"), i = gp ? gp.indexOf(":") : -1, dim = i > 0 ? gp!.slice(0, i) : "";
  const group = i > 0 && DIMS.some((d) => d.id === dim) ? { dim: dim as Group["dim"], value: gp!.slice(i + 1) } : null;
  return { from: q.get("tf_from") || DEFAULT_SCOPE.from, to: q.get("tf_to") || DEFAULT_SCOPE.to, segments: Array.isArray(segments) ? segments : [], group };
}

/** Writes the scope into the params, leaving defaults out so plain links stay short. */
export function scopeToParams(s: Scope, q: URLSearchParams): URLSearchParams {
  SCOPE_KEYS.forEach((k) => q.delete(k));
  if (s.from !== DEFAULT_SCOPE.from || s.to !== DEFAULT_SCOPE.to) { q.set("tf_from", s.from); q.set("tf_to", s.to); }
  if (s.segments.length) q.set("seg", b64(JSON.stringify(s.segments)));
  if (s.group) q.set("grp", `${s.group.dim}:${s.group.value}`);
  return q;
}

/** Data key: the group filter is applied in the app, so it does not change what is fetched. */
export const scopeKey = (s: Scope) => JSON.stringify([s.from, s.to, s.segments]);

/** A timeframe value as a DQL time: expressions (now()-7d) as they are, absolute times quoted. */
/** Offset of the app's timezone (the user's Dynatrace timezone) from UTC at a moment, in minutes. */
function tzOff(t: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: APP_TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000) / 60000);
}
const UNIT_MS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
/** Start of the unit (day, week, month…) that holds t, in the app's timezone: the "@d" of a Dynatrace timeframe. */
function alignTo(t: number, u: string): number {
  const off = tzOff(t), d = new Date(t + off * 6e4); // wall clock of the app timezone, read with UTC getters
  let y = d.getUTCFullYear(), mo = d.getUTCMonth(), da = d.getUTCDate(), h = d.getUTCHours(), mi = d.getUTCMinutes();
  if (u === "s") { /* already whole seconds below */ }
  if ("mhdwMqy".includes(u)) { /* drop seconds */ }
  if ("hdwMqy".includes(u)) mi = 0;
  if ("dwMqy".includes(u)) h = 0;
  if (u === "w") da -= (d.getUTCDay() + 6) % 7; // weeks start on Monday
  if ("Mqy".includes(u)) da = 1;
  if (u === "q") mo -= mo % 3;
  if (u === "y") mo = 0;
  const wall = Date.UTC(y, mo, da, h, mi, u === "s" ? d.getUTCSeconds() : 0);
  return wall - tzOff(wall - off * 6e4) * 6e4;
}
/** Absolute time of a timeframe value: an ISO date, or a Dynatrace expression such as now(), now()-2h, @d, now()-1d@d, -7d@w. */
export function resolveTime(v: string): number {
  const x = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(x)) { const t = Date.parse(x); if (!isNaN(t)) return t; }
  const m = /^(now\(\))?((?:\s*[+-]\s*\d+\s*[smhdwMqy])*)\s*(?:@\s*([smhdwMqy]))?$/.exec(x);
  if (!m || (!m[1] && !m[2] && !m[3])) { const t = Date.parse(x); return isNaN(t) ? Date.now() : t; }
  let t = Date.now();
  for (const [, sg, n, u] of m[2].matchAll(/([+-])\s*(\d+)\s*([smhdwMqy])/g)) {
    const k = sg === "-" ? -Number(n) : Number(n);
    if (UNIT_MS[u]) t += k * UNIT_MS[u];
    else { const d = new Date(t); const months = u === "y" ? 12 * k : u === "q" ? 3 * k : k; d.setUTCMonth(d.getUTCMonth() + months); t = d.getTime(); }
  }
  return m[3] ? alignTo(t, m[3]) : t;
}
/** A timeframe value for DQL: now() and now()-<n><unit> stay relative as before; anything else (@d, ISO, …) becomes its absolute time. */
export const dqlTime = (v: string) => (/^now\(\)(\s*-\s*\d+\s*[smhdw])?$/.test(v.trim()) ? v.trim() : `"${new Date(resolveTime(v)).toISOString()}"`);

/** Short words for the period, used in sentences ("this week", "in the last 24 hours"). */
export function periodLabel(s: Scope): string {
  if (s.to.trim() === "now()" && /^(now\(\))?\s*@d$/.test(s.from.trim())) return "today";
  const m = s.to === "now()" ? s.from.match(/^now\(\)-(\d+)([mhdw])$/) : null;
  if (!m) return "in the selected period";
  const n = Number(m[1]), u = { m: "minute", h: "hour", d: "day", w: "week" }[m[2] as "m" | "h" | "d" | "w"];
  if (n === 7 && u === "day") return "this week";
  return `in the last ${n === 1 ? "" : `${n} `}${u}${n === 1 ? "" : "s"}`;
}
