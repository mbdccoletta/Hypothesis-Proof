import { stateClient } from "@dynatrace-sdk/client-state";
import { getCurrentUserDetails } from "@dynatrace-sdk/app-environment";
import { dql } from "./data";

/** What happened to each suggested fix of an answer, shared by everyone using the app (app state, one key per answer).
    Only changes are stored: repeated checks with the same result extend the last entry instead of adding one. */
export type FixState = "present" | "gone" | "unknown";
export type FixEvent = { kind: "check"; state: FixState; first: string; last: string; measured?: string; hint?: string }
  | { kind: "not_needed"; at: string; by: string; reason: string } | { kind: "reopened"; at: string; by: string };
/** Per answer: events per fix (key: fix index) and who opened the suggested fixes. Entries are only ever added, never removed:
    the history is the record of what was suggested, what the platform measured, and who saw and decided what. */
export type FixHistory = { [fix: string]: any; _viewed?: { by: string; first: string; last: string }[]; _suggested?: string };

const key = (exec: string) => `fix-history-${String(exec).slice(0, 8)}`;
const me = () => { try { const u = getCurrentUserDetails(); const n = u.name && !/^dt\.missing/.test(u.name) ? u.name : ""; return n || u.email || u.id || "someone"; } catch { return "someone"; } };

export async function readHistory(exec: string): Promise<FixHistory> {
  try { const s = await stateClient.getAppState({ key: key(exec) }); const v = JSON.parse(String(s.value ?? "{}")); return v && typeof v === "object" ? v : {}; }
  catch { return {}; }
}
const write = (exec: string, h: FixHistory) => stateClient.setAppState({ key: key(exec), body: { value: JSON.stringify(h) } as any });

/** Latest decision on a fix: marked not needed (and not reopened since) or not. */
export function notNeeded(h: FixHistory, i: number): { by: string; at: string; reason: string } | null {
  const ev: FixEvent[] = h[String(i)] ?? []; for (let k = ev.length - 1; k >= 0; k--) { const e = ev[k]; if (e.kind === "reopened") return null; if (e.kind === "not_needed") return e; } return null;
}
export function lastCheck(h: FixHistory, i: number): Extract<FixEvent, { kind: "check" }> | null {
  const ev: FixEvent[] = h[String(i)] ?? []; for (let k = ev.length - 1; k >= 0; k--) { const e = ev[k]; if (e.kind === "check") return e; } return null;
}

/** Change events on the same workload or entity in the hour before the condition went away. Shown as a clue, never as proof that the fix was applied. */
async function changeHint(fixText: string, at: string): Promise<string | undefined> {
  try {
    const t = Date.parse(at), from = new Date(t - 3600e3).toISOString();
    const rec = await dql(`fetch dt.davis.events, from:"${from}", to:"${at}"
| filter event.name == "Deployment spec change" or in(event.type, {"CUSTOM_DEPLOYMENT", "CUSTOM_CONFIGURATION", "DEPLOYMENT_CHANGED"}) or event.category == "CONFIG_CHANGE"
| fields timestamp, event.name, k8s.workload.name, ent = dt.source_entity.name
| sort timestamp desc | limit 50`, 50);
    const txt = fixText.toLowerCase();
    const hit = rec.find((r) => [r["k8s.workload.name"], r.ent].some((n) => n && txt.includes(String(n).toLowerCase())));
    if (!hit) return undefined;
    const min = Math.max(0, Math.round((t - Date.parse(String(hit.timestamp))) / 60000));
    return `${min} min after a ${String(hit["event.name"]).toLowerCase()} on ${hit["k8s.workload.name"] ?? hit.ent}`;
  } catch { return undefined; }
}

/** Adds a check result. Same state as the last check: only its "last" time moves. A change: new entry (with a change clue when the condition went away). */
export async function recordCheck(exec: string, i: number, state: FixState, measured: string | undefined, fixText: string): Promise<FixHistory> {
  const h = await readHistory(exec), ev: FixEvent[] = (h[String(i)] ??= []), now = new Date().toISOString(), prev = lastCheck(h, i);
  if (prev && prev.state === state) { prev.last = now; if (measured) prev.measured = measured; }
  else { const e: FixEvent = { kind: "check", state, first: now, last: now, ...(measured ? { measured } : {}) };
    if (state === "gone" && prev?.state === "present") { const hint = await changeHint(fixText, now); if (hint) (e as any).hint = hint; }
    ev.push(e); }
  await write(exec, h); return h;
}
/** Records that someone opened the suggested fixes (one entry per person, with first and last time). */
export async function recordView(exec: string, suggestedAt?: string): Promise<FixHistory> {
  const h = await readHistory(exec), who = me(), now = new Date().toISOString();
  if (suggestedAt && !h._suggested) h._suggested = suggestedAt;
  const v = (h._viewed ??= []), mine = v.find((x) => x.by === who);
  if (mine) { if (Date.parse(now) - Date.parse(mine.last) < 600000) return h; mine.last = now; } else v.push({ by: who, first: now, last: now });
  await write(exec, h); return h;
}
/** Plain-text export of one answer's fix history, for records outside the platform. */
export function exportText(h: FixHistory, meta: { problem: string; name: string; exec: string; fixes: { action: string }[] }): string {
  const L = [`Suggested fixes history · ${meta.problem} · ${meta.name}`, `Answer ${meta.exec} · suggested ${h._suggested ?? "?"} · exported ${new Date().toISOString()}`, ""];
  (h._viewed ?? []).forEach((v) => L.push(`Opened by ${v.by} · first ${v.first} · last ${v.last}`));
  meta.fixes.forEach((f, i) => { const ev: FixEvent[] = h[String(i)] ?? []; L.push("", `${i + 1}. ${f.action}`);
    for (const e of ev) L.push(e.kind === "check" ? `   ${e.first} → ${e.last} · condition ${e.state === "present" ? "still present" : e.state === "gone" ? "gone" : "not evaluated"}${e.measured ? ` · ${e.measured}` : ""}${e.hint ? ` · ${e.hint}` : ""}`
      : e.kind === "not_needed" ? `   ${e.at} · marked not needed by ${e.by}: ${e.reason}` : `   ${e.at} · reopened by ${e.by}`);
    if (!ev.length) L.push("   no check recorded yet"); });
  return L.join("\n");
}
export async function markNotNeeded(exec: string, i: number, reason: string): Promise<FixHistory> {
  const h = await readHistory(exec); (h[String(i)] ??= []).push({ kind: "not_needed", at: new Date().toISOString(), by: me(), reason }); await write(exec, h); return h;
}
export async function reopen(exec: string, i: number): Promise<FixHistory> {
  const h = await readHistory(exec); (h[String(i)] ??= []).push({ kind: "reopened", at: new Date().toISOString(), by: me() }); await write(exec, h); return h;
}

/** Numbers as people read them: bytes as MiB/GiB, CPU as millicores, big counts compact. */
export function fmtVal(field: string, v: number): string {
  if (!isFinite(v)) return String(v);
  const f = field.toLowerCase();
  if (/mem|ws|byte|limit_mem|working/.test(f) && Math.abs(v) >= 1048576) { const g = v / 1073741824; return g >= 1 ? `${Math.round(g * 100) / 100} GiB` : `${Math.round(v / 1048576)} MiB`; }
  if (/cpu|millicore/.test(f) && Math.abs(v) < 100000) return `${Math.round(v)}m`;
  if (Math.abs(v) >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
  return Math.abs(v) >= 100 ? String(Math.round(v)) : String(Math.round(v * 100) / 100);
}
export function fmtCrit(c: any): string {
  if (!c) return "";
  if (c.kind === "absent") return "no matching records";
  if (c.kind === "exists") return "matching records exist";
  const op = ({ ">=": "≥", "<=": "≤", "==": "=" } as Record<string, string>)[c.operator] ?? c.operator;
  return `${c.field} ${op} ${fmtVal(String(c.field ?? ""), Number(c.value))}`;
}
