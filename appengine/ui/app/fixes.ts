import { coveredBy, dql, type Run } from "./data";
import { analyze, evalCrit } from "./proof/verdict.js";
import type { Ranked } from "./problems/rank.js";
import { fmtCrit, fmtVal, notNeeded, readHistory, recordCheck, type FixHistory } from "./fixhistory";

/** One suggested fix with the check the platform runs against current data (the same check as "Check fix"). */
export type FixCheck = { problem: string; e8: string; exec: string; idx: number; action: string; result: "PASS" | "FAIL" | "NOT_EVALUABLE" | "ERROR"; detail: string; healthyWhen: string; at: string; history: FixHistory };

const cache = new Map<string, { at: number; p: Promise<FixCheck[]> }>();
const RECENT_H = 24, MAX_RUNS = 8, MAX_PER_RUN = 3;

async function checkRun(run: Run): Promise<FixCheck[]> {
  const key = String(run.execution_id), hit = cache.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.p;
  const p = (async () => {
    let fix: any[] = []; try { fix = analyze(run).FIX ?? []; } catch { return []; }
    const hist = await readHistory(key);
    // fixes marked not needed are not checked any more; their history stays
    const usable = fix.map((a, idx) => ({ a, idx })).filter(({ a, idx }) => a.verify?.dql && a.verify?.criterion && a.verify?.during?.result !== "PASS" && a.verify?.during?.result !== "ERROR" && !notNeeded(hist, idx)).slice(0, MAX_PER_RUN);
    let last: FixHistory = hist;
    const out = await Promise.all(usable.map(async ({ a, idx }): Promise<FixCheck> => {
      const base = { problem: String(run.problem), e8: key.slice(0, 8), exec: key, idx, action: String(a.action ?? ""), healthyWhen: fmtCrit(a.verify.criterion), at: new Date().toISOString(), history: hist };
      try {
        const n = Date.now(), rm = a.verify.relative_minutes;
        const recs = await dql(a.verify.dql, 1000, rm ? { from: new Date(n - rm * 60e3).toISOString(), to: new Date(n).toISOString() } : undefined);
        const e = evalCrit(a.verify.criterion, recs);
        const k = a.verify.criterion.kind, got = e.measured == null ? "" : k === "absent" || k === "exists" ? `${e.measured} matching record${e.measured === 1 ? "" : "s"}` : fmtVal(String(a.verify.criterion.field ?? ""), e.measured);
        return { ...base, result: e.result, detail: e.result === "NOT_EVALUABLE" ? String(e.detail ?? "") : got ? `now ${got}` : "" };
      } catch (err: any) { return { ...base, result: "ERROR", detail: String(err?.message ?? err).slice(0, 120) }; }
    }));
    // record each result in the shared history, one write at a time
    for (const c of out) { if (c.result === "PASS" || c.result === "FAIL") { try { last = await recordCheck(key, c.idx, c.result === "PASS" ? "gone" : "present", c.detail.replace(/^now /, ""), c.action); } catch { /* history is best effort */ } } }
    return out.map((c) => ({ ...c, history: last }));
  })();
  cache.set(key, { at: Date.now(), p }); p.catch(() => cache.delete(key));
  return p;
}

/** Checks the suggested fixes of the latest answer for each problem that is open or closed in the last 24 hours. */
export async function checkFixes(runs: Run[], groups: Ranked[]): Promise<FixCheck[]> {
  const now = Date.now();
  const recent = groups.filter((g) => g.active || g.occurrences.some((o) => o.end && Date.parse(o.end) >= now - RECENT_H * 3600e3));
  const latest = recent.map((g) => { const ids = new Set(g.occurrences.map((o) => o.id));
    return runs.filter((r) => coveredBy(r).some((x) => ids.has(x))).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; })
    .filter((r): r is Run => !!r).slice(0, MAX_RUNS);
  const out: FixCheck[] = [];
  for (let i = 0; i < latest.length; i += 3) (await Promise.all(latest.slice(i, i + 3).map(checkRun))).forEach((x) => out.push(...x));
  return out;
}
