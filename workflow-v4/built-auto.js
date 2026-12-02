import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { workflowsClient, executionsClient } from "@dynatrace-sdk/client-automation";
/* Problem ranking: one deterministic rule, shown to the user as is. No AI is involved in ranking or in the engine suggestion. */
const CATEGORY_WEIGHT = { AVAILABILITY: 5, ERROR: 3, SLOWDOWN: 2, RESOURCE_CONTENTION: 2, CUSTOM_ALERT: 1 };
const log10 = (x) => Math.log10(1 + Math.max(0, x || 0));

/** rows: one per problem (display_id, name, category, status, start, end, users, affected[], rootCause, rootCauseName). */
function rankProblems(rows, now = Date.now()) {
  const sig = (r) => `${r.name}|${[...(r.affected || [])].sort().join(",")}`;
  const groups = new Map();
  for (const r of rows) { const k = sig(r); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  const out = [];
  for (const [k, list] of groups) {
    list.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    const latest = list[0];
    const active = list.some((r) => r.status === "ACTIVE");
    const dur = list.reduce((s, r) => s + Math.max(0, ((r.end ? Date.parse(r.end) : now) - Date.parse(r.start)) / 60000), 0);
    const users = Math.max(0, ...list.map((r) => Number(r.users) || 0));
    const ents = Math.max(1, (latest.affected || []).length);
    const w = CATEGORY_WEIGHT[latest.category] ?? 1;
    const parts = { category: w, users: 1 + log10(users), entities: 1 + 0.5 * Math.log2(ents), duration: 1 + log10(dur) / 2, recurrence: 1 + Math.log10(list.length) / 2, open: active ? 1.5 : 1 };
    const score = Object.values(parts).reduce((a, b) => a * b, 1);
    out.push({ key: k, latest, occurrences: list, count: list.length, active, durationMin: Math.round(dur), users, entities: ents, score, parts, engine: suggestEngine(latest, ents) });
  }
  out.sort((a, b) => b.score - a.score);
  const n = out.length;
  out.forEach((g, i) => { g.level = i < Math.ceil(n * 0.15) || (g.active && g.latest.category === "AVAILABILITY") ? "High" : i < Math.ceil(n * 0.5) ? "Medium" : "Low"; g.rank = i + 1; });
  return out;
}

/** Assist (public API here) explains from the problem record; it cannot query data. So it fits only when Davis already pinpointed the cause. */
function suggestEngine(p, ents) {
  if (p.rootCause && ents <= 3) return { engine: "Assist", reason: `Davis already found the root cause entity (${p.rootCauseName || p.rootCause}); Assist can explain it from the problem record.` };
  if (p.rootCause) return { engine: "SRE Agent", reason: `Davis found a root cause entity, but ${ents} entities are affected; the chain between them needs an investigation that queries data.` };
  return { engine: "SRE Agent", reason: "Davis did not pinpoint a root cause; this needs an investigation that queries data and tests hypotheses." };
}

function explainScore(g) {
  const f = (x) => x.toFixed(2);
  return `${f(g.parts.category)} category × ${f(g.parts.users)} users × ${f(g.parts.entities)} entities × ${f(g.parts.duration)} duration × ${f(g.parts.recurrence)} recurrence × ${f(g.parts.open)} open = ${g.score.toFixed(1)}`;
}

// Auto-investigate: starts SRE Agent investigations for open high-impact problems, within fixed limits.
const MAX_RUNNING = 2, MAX_PER_HOUR = 4, SETTLE_MIN = 10, ANSWERED_WITHIN_H = 24, MAX_AGE_H = 24;
const MARKER = "[reasoning-canvas-workflow v";
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };

async function dql(query) {
  let q = await queryExecutionClient.queryExecute({ body: { query, requestTimeoutMilliseconds: 60000, maxResultRecords: 10000 } });
  if (q.result) return q.result.records ?? [];
  for (;;) { const p = await queryExecutionClient.queryPoll({ requestToken: q.requestToken, requestTimeoutMilliseconds: 5000 });
    if (p.state === "SUCCEEDED") return p.result?.records ?? []; if (p.state !== "RUNNING" && p.state !== "NOT_STARTED") throw new Error(`query ${p.state}`); }
}

export default async function ({ execution_id }) {
  const self = await executionsClient.getExecution({ id: execution_id });
  const input = self.input ?? self.params ?? {};
  const dryRun = input.dry_run === true || input.dry_run === "true";
  // the investigation workflow, found by its marker (newest version)
  const wfs = (await workflowsClient.getWorkflows({ search: "Reasoning Canvas", limit: 100 })).results ?? [];
  const inv = wfs.map((w) => { const d = w.description ?? "", i = d.indexOf(MARKER); return i < 0 ? null : { w, v: d.slice(i + MARKER.length).split("]")[0].trim() }; })
    .filter(Boolean).sort((a, b) => (newer(a.v, b.v) ? -1 : newer(b.v, a.v) ? 1 : 0))[0];
  if (!inv) return { started: [], note: "investigation workflow not found" };
  const now = Date.now(), iso = (ms) => new Date(ms).toISOString();
  const ex = (await executionsClient.getExecutions({ workflow: [inv.w.id], startedAtGte: iso(now - ANSWERED_WITHIN_H * 3600e3), limit: 200 })).results ?? [];
  const probOf = (e) => String(e.input?.problem ?? e.params?.problem ?? "");
  const running = ex.filter((e) => e.state === "RUNNING").length;
  const autoLastHour = ex.filter((e) => (e.input?.source ?? e.params?.source) === "auto" && Date.parse(e.startedAt) >= now - 3600e3).length;
  const recent = new Set(ex.filter((e) => ["RUNNING", "SUCCESS"].includes(e.state)).map(probOf));
  // same rows and the same fixed ranking rule as the app
  const rows = (await dql(`fetch dt.davis.problems, from:now()-7d
| filter not(dt.davis.is_duplicate)
| summarize {name=takeLast(event.name), category=takeLast(event.category), status=takeLast(event.status), start=min(event.start), end=max(event.end), users=takeMax(dt.davis.affected_users_count), affected=takeLast(affected_entity_ids), rootCause=takeLast(root_cause_entity_id), rootCauseName=takeLast(root_cause_entity_name)}, by:{id=display_id}
| limit 10000`)).map((r) => ({ id: String(r.id), name: String(r.name ?? ""), category: String(r.category ?? ""), status: String(r.status ?? ""), start: String(r.start), end: r.end ? String(r.end) : null,
    users: r.users == null ? null : Number(r.users), affected: Array.isArray(r.affected) ? r.affected.map(String) : [], rootCause: r.rootCause ? String(r.rootCause) : null, rootCauseName: r.rootCauseName ? String(r.rootCauseName) : null }));
  const groups = rankProblems(rows, now);
  const cands = groups.filter((g) => g.level === "High" && g.active);
  const skipped = [], pick = [];
  for (const g of cands) {
    const p = g.latest;
    if (Date.parse(p.start) > now - SETTLE_MIN * 60e3) skipped.push([p.id, `opened less than ${SETTLE_MIN} min ago`]);
    else if (Date.parse(p.start) < now - MAX_AGE_H * 3600e3) skipped.push([p.id, `open for more than ${MAX_AGE_H} h: a standing problem, investigate it from the app`]);
    else if (g.occurrences.some((o) => recent.has(o.id))) skipped.push([p.id, `investigated in the last ${ANSWERED_WITHIN_H} h`]);
    else pick.push(g);
  }
  const slots = Math.max(0, Math.min(MAX_RUNNING - running, MAX_PER_HOUR - autoLastHour));
  const chosen = pick.slice(0, slots), started = [];
  for (const g of chosen) {
    if (dryRun) { started.push({ problem: g.latest.id, dry_run: true }); continue; }
    const r = await workflowsClient.runWorkflow({ id: inv.w.id, body: { input: { problem: g.latest.id, source: "auto" } } });
    started.push({ problem: g.latest.id, execution: r.id });
  }
  const out = { dry_run: dryRun, investigation_workflow: `v${inv.v}`, running, auto_last_hour: autoLastHour, slots, high_open: cands.length,
    started, waiting: pick.slice(slots).map((g) => g.latest.id), skipped: skipped.slice(0, 20) };
  console.log(JSON.stringify(out));
  return out;
}
