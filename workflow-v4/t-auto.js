import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { workflowsClient, executionsClient } from "@dynatrace-sdk/client-automation";
//RANK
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
