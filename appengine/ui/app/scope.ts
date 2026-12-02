import type { FilterSegment } from "@dynatrace-sdk/client-query";
import { DIMS, type Group } from "./groups";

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
export const dqlTime = (v: string) => (/^now/.test(v.trim()) ? v.trim() : `"${v.replace(/"/g, "")}"`);

/** Short words for the period, used in sentences ("this week", "in the last 24 hours"). */
export function periodLabel(s: Scope): string {
  const m = s.to === "now()" ? s.from.match(/^now\(\)-(\d+)([mhdw])$/) : null;
  if (!m) return "in the selected period";
  const n = Number(m[1]), u = { m: "minute", h: "hour", d: "day", w: "week" }[m[2] as "m" | "h" | "d" | "w"];
  if (n === 7 && u === "day") return "this week";
  return `in the last ${n === 1 ? "" : `${n} `}${u}${n === 1 ? "" : "s"}`;
}
