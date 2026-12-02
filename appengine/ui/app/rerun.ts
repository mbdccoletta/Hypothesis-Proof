import { loadProblemRecord, rankedProblems, type Run } from "./data";
import type { WorkflowState } from "./workflow/workflow";

const span = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };

/** Why investigating again could change the answer. Empty when nothing new exists since the latest run of this problem:
    the agent would only see the same data with the same workflow, so the button is not offered. */
export async function rerunReasons(run: Run, runs: Run[], wf: WorkflowState): Promise<string[]> {
  if (run.subject?.kind === "joint") return []; // a joint answer is not re-run as such; each problem can still be investigated alone
  const latest = runs.filter((r) => r.problem === run.problem).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? run;
  if (latest.execution_id !== run.execution_id) return [];
  const at = Date.parse(String(run.created_at)); if (isNaN(at)) return [];
  const out: string[] = [];
  if (wf.status === "ready" && wf.modified && Date.parse(wf.modified) > at) out.push(`The investigation workflow was updated after this run (now v${wf.version})`);
  try {
    const rec = await loadProblemRecord(String(run.problem));
    const st = String(rec?.["event.status"] ?? ""), end = Date.parse(String(rec?.["event.end"] ?? ""));
    if (st === "ACTIVE") out.push(`The problem is still open: ${span(Date.now() - at)} of new data since this run`);
    else if (!isNaN(end) && end > at) out.push(`The problem closed after this run, so its whole window is now available`);
  } catch { /* problem record unavailable */ }
  try {
    const g = (await rankedProblems()).find((x) => x.occurrences.some((o) => o.id === run.problem));
    const later = (g?.occurrences ?? []).filter((o) => o.id !== run.problem && Date.parse(o.start) > at).length;
    if (later) out.push(`The problem repeated ${later}× since this run`);
  } catch { /* ranking unavailable */ }
  return out;
}
