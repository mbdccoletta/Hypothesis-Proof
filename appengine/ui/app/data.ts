import { localizeUtc } from "./timefmt.js";
import "./tz";
import { documentsClient } from "@dynatrace-sdk/client-document";
import { workflowsClient, executionsClient } from "@dynatrace-sdk/client-automation";
import { queryExecutionClient, type FilterSegment } from "@dynatrace-sdk/client-query";
import { DEFAULT_SCOPE, dqlTime, scopeKey, type Scope } from "./scope";

export const DOC_TYPE = "proofchain-run";

export type Run = Record<string, any> & { execution_id: string; problem: string; claims: any[]; created_at?: string };

/** Newest proofchain-run documents, parsed. Unreadable documents are skipped and counted. */
/**
 * The SRE Agent writes its times in UTC; the user reads them in their Dynatrace timezone, like every other time in the app.
 * Only the agent's prose changes: queries, criteria and the structured times the checks use stay exactly as recorded.
 */
function localizeRunText(r: any) {
  const at = r.created_at, L = (x: unknown) => (typeof x === "string" ? localizeUtc(x, at) : x);
  const each = (xs: any, ks: string[]) => { if (Array.isArray(xs)) for (const x of xs) if (x) for (const k of ks) x[k] = L(x[k]); };
  r.root_cause = L(r.root_cause); r.narrative = L(r.narrative);
  if (r.selected_root_cause) { r.selected_root_cause.why = L(r.selected_root_cause.why);
    const wn = r.selected_root_cause.why_not; if (wn && typeof wn === "object") for (const k of Object.keys(wn)) wn[k] = L(wn[k]); }
  each(r.hypotheses, ["title", "why"]); each(r.claims, ["title", "statement"]); each(r.remediation, ["action", "risk"]);
  if (r.severity) r.severity.why = L(r.severity.why);
  const S = r.situation; if (S) { S.summary = L(S.summary); S.impact = L(S.impact); each(S.chain, ["how"]); each(S.actions, ["action"]);
    if (Array.isArray(S.open_questions)) { S.open_questions_utc = [...S.open_questions]; S.open_questions = S.open_questions.map(L); } // the agent gets its own UTC wording back
    if (S.problems) for (const p of Object.values(S.problems) as any[]) if (p) { p.why = L(p.why); p.role = L(p.role); } }
  const RP = r.relationship?.problems; if (RP) for (const p of Object.values(RP) as any[]) if (p) { p.why = L(p.why); p.hypothesis = L(p.hypothesis); }
}

export async function loadRuns(limit = 25): Promise<{ runs: Run[]; skipped: number }> {
  const list = await documentsClient.listDocuments({ filter: `type == '${DOC_TYPE}'`, sort: "-modificationInfo.lastModifiedTime", pageSize: limit });
  let skipped = 0;
  const runs = await Promise.all(list.documents.map(async (d) => {
    try {
      const bin = await documentsClient.downloadDocumentContent({ id: d.id });
      const r = JSON.parse(await bin.get("text")) as Run;
      if (!Array.isArray(r.claims) || !r.execution_id) { skipped++; return null; }
      if (/triagem|verificação/i.test(String(r.pipeline ?? ""))) return null; // earlier Portuguese runs: kept in the environment, not shown while the app is English-only
      r.document_id = d.id;
      // the agent cites its evidence as [C11] or [F2] inside the cause text; people read the evidence by name elsewhere
      if (typeof r.root_cause === "string") r.root_cause = r.root_cause.replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g, "").replace(/\s+([.,;])/g, "$1").trim();
      localizeRunText(r);
      if (r.subject?.mode === "situation" && typeof r.problem_name === "string") r.problem_name = r.problem_name.replace(/^Joint investigation/, "Situation analysis");
      return r;
    } catch { skipped++; return null; }
  }));
  const ok = runs.filter((r): r is Run => !!r).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  // joint and situation answers show each problem by name and onset; one problem query fills what the document does not carry
  const need = [...new Set(ok.filter((r) => Array.isArray(r.subject?.problems) && r.subject.problems.length > 1 && !r.subject.names).flatMap((r) => r.subject.problems.map(String)))];
  if (need.length) { try {
    // the last 7 days first: a problem with any record there gives the same name, start (a field on every record) and latest status;
    // only the ids not seen in 7 days need the 90-day read, which costs about ten times more
    const byIds = (ids: string[], days: number) => dql(`fetch dt.davis.problems, from:now()-${days}d | filter in(display_id, {${ids.map((x) => `"${x.replace(/"/g, "")}"`).join(", ")}}) | summarize {name = takeLast(event.name), start = min(event.start), status = takeLast(event.status)}, by:{display_id}`, 500);
    const ids = need.slice(0, 200), recent = await byIds(ids, 7), seen = new Set(recent.map((x) => String(x.display_id)));
    const rest = ids.filter((x) => !seen.has(x)), rec = rest.length ? [...recent, ...await byIds(rest, 90)] : recent;
    const by = new Map(rec.map((x) => [String(x.display_id), x]));
    for (const r of ok) if (Array.isArray(r.subject?.problems) && !r.subject.names) {
      r.subject.names = Object.fromEntries(r.subject.problems.map((id: string) => [id, String(by.get(id)?.name ?? "")]));
      r.subject.starts = Object.fromEntries(r.subject.problems.map((id: string) => [id, String(by.get(id)?.start ?? "")]));
      r.subject.open = Object.fromEntries(r.subject.problems.map((id: string) => [id, by.get(id)?.status === "ACTIVE"]));
    }
  } catch { /* names are a nicety */ } }
  return { runs: ok, skipped };
}

export type ProblemRow = { id: string; name: string; status: string; start: string };

export async function dql(query: string, maxResultRecords = 1000, tf?: { from: string; to: string }, segments?: FilterSegment[]): Promise<any[]> {
  const q = await queryExecutionClient.queryExecute({ body: { query, requestTimeoutMilliseconds: 30000, maxResultRecords, ...(tf ? { defaultTimeframeStart: tf.from, defaultTimeframeEnd: tf.to } : {}), ...(segments?.length ? { filterSegments: segments } : {}) } });
  if (q.result) return q.result.records ?? [];
  let token = q.requestToken!;
  for (;;) {
    const p = await queryExecutionClient.queryPoll({ requestToken: token, requestTimeoutMilliseconds: 5000 });
    if (p.state === "SUCCEEDED") return p.result?.records ?? [];
    if (p.state !== "RUNNING" && p.state !== "NOT_STARTED") throw new Error(`Query ${p.state}`);
  }
}

/** Davis problems of the last 7 days, newest first. */
export async function loadProblems(): Promise<ProblemRow[]> {
  const rec = await dql(`fetch dt.davis.problems, from:now()-7d
| filter not(dt.davis.is_duplicate)
| summarize {name = takeLast(event.name), status = takeLast(event.status), start = min(event.start)}, by:{display_id}
| sort start desc
| limit 60`);
  return rec.map((r) => ({ id: String(r?.display_id), name: String(r?.name ?? ""), status: String(r?.status ?? ""), start: String(r?.start ?? "") }));
}

/** What an investigation starts from: a Davis problem, or a Davis event (custom alert, anomaly) that is not part of a problem. */
export type Subject = string | { event: string; label: string } | { problems: string[]; label: string; mode?: "situation"; focus?: string; question?: string };
/** Label of a joint investigation (several problems in one run): stable for the same set of problems. */
export function jointLabel(ids: string[], prefix = "J") { let h = 0; for (const c of [...ids].sort().join(",")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `${prefix}-${String(h % 1000000).padStart(6, "0")}`; }
/** A situation analysis: the open problems of one application looked at as one incident (origin, effects, independent). */
export const situationSubject = (ids: string[]) => ({ problems: ids, label: jointLabel(ids, "S"), mode: "situation" as const });
/** The problems an answer covers: one, or all of a joint investigation. */
/** One investigation per subject: the newest run for each problem, situation or event asked. Every count in the app uses this. */
export const latestPerSubject = <T extends { problem: string; created_at?: string }>(runs: T[]): T[] => { const seen = new Set<string>();
  return [...runs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).filter((r) => { const k = String(r.problem); if (seen.has(k)) return false; seen.add(k); return true; }); };
export const coveredBy = (r: { problem?: unknown; subject?: any }): string[] => (Array.isArray(r.subject?.problems) && r.subject.problems.length ? r.subject.problems.map(String) : [String(r.problem)]);
/** Short, stable label for an event investigation, shown where a problem id would be. */
export const eventLabel = (eventId: string) => `E-${(String(eventId).replace(/\D/g, "").slice(0, 19).slice(-6) || "000000")}`;
/** A follow-up question as the workflow can carry it: one line, no quotes or template marks, at most 400 characters. */
export const cleanQuestion = (q: string) => q.replace(/[\r\n]+/g, " ").replace(/["\\{}%]/g, "'").replace(/\s+/g, " ").trim().slice(0, 400);
export const subjectKey = (s: Subject) => (typeof s === "string" ? s : s.label);
export async function startInvestigation(subject: Subject, workflowId: string): Promise<string> {
  const input = typeof subject === "string" ? { problem: subject } : "problems" in subject ? { problems: subject.problems.join(","), label: subject.label, ...(subject.mode ? { mode: subject.mode } : {}), ...(subject.focus ? { focus: subject.focus } : {}), ...(subject.question ? { question: subject.question } : {}) } : { event: subject.event, label: subject.label };
  const ex = await workflowsClient.runWorkflow({ id: workflowId, body: { input } });
  return ex.id;
}

export type Progress = { state: string; done: number; total: number; running: string[] };

export async function progressOf(executionId: string): Promise<Progress> {
  const ex = await executionsClient.getExecution({ id: executionId });
  let done = 0, total = 0; const running: string[] = [];
  try {
    const tasks = await executionsClient.getTaskExecutions({ executionId });
    const list = Object.values(tasks as Record<string, any>);
    total = list.length;
    for (const t of list) {
      if (["SUCCESS", "SKIPPED", "ERROR", "CANCELLED"].includes(t.state)) done++;
      else if (t.state === "RUNNING") running.push(String(t.name));
    }
  } catch { /* task list is a nicety */ }
  return { state: String(ex.state), done, total, running };
}

import type { ProblemRow as RankRow } from "./problems/rank.js";
/** Every Davis problem in the scope (timeframe and segments), one row per problem (duplicates excluded). */
const arr = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String).filter(Boolean);
export async function loadProblemRows(scope: Scope = DEFAULT_SCOPE): Promise<RankRow[]> {
  const rec = await dql(`fetch dt.davis.problems, from:${dqlTime(scope.from)}, to:${dqlTime(scope.to)}
| filter not(dt.davis.is_duplicate)
| summarize {eventId=takeLast(event.id), name=takeLast(event.name), category=takeLast(event.category), status=takeLast(event.status), start=min(event.start), end=max(event.end), users=takeMax(dt.davis.affected_users_count), affected=takeLast(affected_entity_ids), affectedNames=takeLast(affected_entity_names), affectedTypes=takeLast(affected_entity_types), rootCause=takeLast(root_cause_entity_id), impact=takeLast(dt.davis.impact_level), sev=min(toLong(event.severity)), related=takeLast(related_entity_names), relatedIds=takeLast(related_entity_ids), ns=takeLast(k8s.namespace.name), wl=takeLast(k8s.workload.name), cl=takeLast(k8s.cluster.name), rootCauseName=takeLast(root_cause_entity_name), tags=takeLast(entity_tags), team=takeLast(primary_tags.team), papp=takeLast(primary_tags.app), powner=takeLast(primary_tags.owner)}, by:{id=display_id}
| sort start desc
| limit 10000`, 10000, undefined, scope.segments);
  return rec.map((r) => ({ id: String(r.id), eventId: r.eventId ? String(r.eventId) : undefined, name: String(r.name ?? ""), category: String(r.category ?? ""), status: String(r.status ?? ""), start: String(r.start), end: r.end ? String(r.end) : null,
    users: r.users == null ? null : Number(r.users), affected: Array.isArray(r.affected) ? r.affected.map(String) : [], affectedNames: Array.isArray(r.affectedNames) ? r.affectedNames.map(String) : [], affectedTypes: Array.isArray(r.affectedTypes) ? r.affectedTypes.map(String) : [],
    sev: r.sev == null ? null : Number(r.sev),
    related: arr(r.related), relatedIds: arr(r.relatedIds), namespaces: arr(r.ns), workloads: arr(r.wl), clusters: arr(r.cl),
    impact: (Array.isArray(r.impact) ? r.impact : r.impact ? [r.impact] : []).map(String),
    rootCause: r.rootCause ? String(r.rootCause) : null, rootCauseName: r.rootCauseName ? String(r.rootCauseName) : null,
    tags: [...(Array.isArray(r.tags) ? r.tags.map(String) : []), ...[["primary_tags.team", r.team], ["primary_tags.app", r.papp], ["primary_tags.owner", r.powner]].flatMap(([k, v]) => (Array.isArray(v) ? v : v ? [v] : []).map((x: unknown) => `${k}:${String(x)}`))] }));
}
/** The problem record Assist explains from: title, category, times, root cause, affected entities and Davis' own description. */
/** Which of these problems are open right now (Davis status today, not when they were investigated). */
export async function openNow(ids: string[], startOf: Record<string, string> = {}): Promise<Set<string>> {
  const ps = [...new Set(ids.filter((x) => /^P-\d+$/.test(x)))]; if (!ps.length) return new Set();
  // the latest status of a problem is in its newest record: the last 7 days hold it for every problem updated since,
  // and only the ids not seen there need the 90-day read, which costs about ten times more
  const byIds = (ids: string[], days: number) => dql(`fetch dt.davis.problems, from:now()-${days}d | filter in(display_id, array(${ids.map((x) => `"${x}"`).join(",")})) | summarize s = takeLast(event.status), by:{display_id}`, 1000);
  // widen the window only for the ids not found yet: 7 days, then from the earliest known start (or 30 days), then 90 days.
  // A problem's newest record is in the first window that has any of its records, so the status is the same as one 90-day read.
  const rows: any[] = []; let rest = ps;
  for (const step of [7, -1, 90]) {
    if (!rest.length) break;
    const st = rest.map((x) => Date.parse(startOf[x] ?? "")), known = !st.some((t) => isNaN(t));
    const days = step > 0 ? step : known ? Math.min(90, Math.max(8, Math.ceil((Date.now() - Math.min(...st)) / 864e5) + 1)) : 30;
    const got = await byIds(rest, days), seen = new Set(got.map((r) => String(r.display_id)));
    rows.push(...got); rest = rest.filter((x) => !seen.has(x));
    if (step === -1 && known) break; // nothing older than its start can hold a record of it
  }
  return new Set(rows.filter((r) => r.s === "ACTIVE").map((r) => String(r.display_id)));
}

export async function loadProblemRecord(id: string): Promise<Record<string, unknown> | null> {
  const r = (await dql(`fetch dt.davis.problems, from:now()-30d
| filter display_id == "${id.replace(/"/g, "")}"
| sort timestamp desc | limit 1
| fields display_id, event.name, event.category, event.status, event.start, event.end, root_cause_entity_name, affected_entity_ids, dt.davis.affected_users_count, event.description`))[0];
  return r ?? null;
}

import { rankProblems, type Ranked } from "./problems/rank.js";
const rankedCache = new Map<string, { at: number; p: Promise<Ranked[]> }>();
const rowsCache = new Map<string, { at: number; p: Promise<any[]> }>();
/** Ranked problem groups for a scope, shared by Overview and Problems; refreshed after 5 minutes or on demand. */
export function rankedProblems(scope: Scope = DEFAULT_SCOPE, force = false, single = false): Promise<Ranked[]> {
  const k = scopeKey(scope) + (single ? "|single" : ""), hit = rankedCache.get(k);
  if (!force && hit && Date.now() - hit.at <= 300000) return hit.p;
  // grouped (Overview) and one-per-problem (table) rank the same rows: read them once
  const rk = scopeKey(scope), rh = rowsCache.get(rk);
  const rows = !force && rh && Date.now() - rh.at <= 300000 ? rh.p : loadProblemRows(scope);
  if (rows !== rh?.p) { rowsCache.set(rk, { at: Date.now(), p: rows }); rows.catch(() => rowsCache.delete(rk)); if (rowsCache.size > 12) rowsCache.delete(rowsCache.keys().next().value as string); }
  const p = rows.then((r) => rankProblems(r, Date.now(), { single }));
  p.catch(() => rankedCache.delete(k));
  rankedCache.set(k, { at: Date.now(), p });
  if (rankedCache.size > 12) rankedCache.delete(rankedCache.keys().next().value as string);
  return p;
}

export type SignalGroup = { cat: string; type: string; name: string; inProblem: boolean; n: number; last: string; sources: number; example: string | null; lastId: string | null };
const SIGNAL_CATS = ["ERROR", "SLOWDOWN", "AVAILABILITY", "RESOURCE_CONTENTION", "CUSTOM_ALERT", "WARNING"];
/** Davis events of the alerting categories in the scope, grouped by name, each marked as inside a problem or not.
    One server-side summarize: the page never pulls raw events. AI-generated events are left out. */
export function signalsQuery(scope: Scope): string {
  const tf = `from:${dqlTime(scope.from)}, to:${dqlTime(scope.to)}`;
  return `fetch dt.davis.events, ${tf}
| filter event.kind == "DAVIS_EVENT" and in(event.category, {${SIGNAL_CATS.map((c) => `"${c}"`).join(",")}}) and not(contains(toString(event.name), "Dynatrace Intelligence"))
| summarize {name = takeLast(event.name), cat = takeLast(event.category), type = takeLast(event.type), src = takeLast(dt.source_entity), last = max(timestamp)}, by:{event.id}
| lookup [fetch dt.davis.problems, ${tf} | expand eid = dt.davis.event_ids | dedup eid | fields eid, display_id], sourceField:event.id, lookupField:eid, prefix:"p."
| fieldsAdd inProblem = isNotNull(p.display_id)
| sort last asc
| summarize {n = count(), last = max(last), sources = countDistinct(src), example = takeLast(src), lastId = takeLast(event.id)}, by:{cat, type, name, inProblem}
| sort n desc
| limit 500`;
}
const signalsCache = new Map<string, { at: number; p: Promise<SignalGroup[]> }>();
export function loadSignals(scope: Scope = DEFAULT_SCOPE, force = false): Promise<SignalGroup[]> {
  const k = scopeKey(scope), hit = signalsCache.get(k);
  if (!force && hit && Date.now() - hit.at <= 300000) return hit.p;
  const p = dql(signalsQuery(scope), 500, undefined, scope.segments).then((rec) => rec.map((r) => ({
    cat: String(r.cat ?? ""), type: String(r.type ?? ""), name: String(r.name ?? ""), inProblem: r.inProblem === true || r.inProblem === "true",
    n: Number(r.n ?? 0), last: String(r.last ?? ""), sources: Number(r.sources ?? 0), example: r.example ? String(r.example) : null, lastId: r.lastId ? String(r.lastId) : null })));
  p.catch(() => signalsCache.delete(k));
  signalsCache.set(k, { at: Date.now(), p });
  if (signalsCache.size > 12) signalsCache.delete(signalsCache.keys().next().value as string);
  return p;
}
/** DQL that lists the events of one signal group, for opening in a notebook. */
export function signalEventsQuery(scope: Scope, g: SignalGroup): string {
  return `fetch dt.davis.events, from:${dqlTime(scope.from)}, to:${dqlTime(scope.to)}
| filter event.kind == "DAVIS_EVENT" and event.category == "${g.cat}" and event.name == "${g.name.replace(/"/g, '\\"')}"
| fields timestamp, event.name, event.status, dt.source_entity, event.start, event.end
| sort timestamp desc`;
}
