import { SEV_NAME, type Ranked } from "./problems/rank.js";
import { coveredBy, type Run } from "./data";

/** Severity after the SRE Agent analysis. Dynatrace's value stays the record; the agent's reassessment, when it changes it, is shown next to it
    with the claims it cites. Applies only when the answer is for the problem shown (the latest occurrence). */
export type Reassessed = { from: string; to: string; toNum: number; change: "raise" | "lower" | "set"; why: string; cited: number; confirmed: number };

export function reassessment(g: Ranked, run: Run | null): Reassessed | null {
  if (run?.subject?.kind === "joint") { // joint investigation: the SRE Agent's severity for this problem, from the relationship answer
    const R = run.relationship, e = R?.problems?.[g.latest.id]; const to = Number(e?.severity);
    if (!e || !SEV_NAME[to] || to === g.sevNum) return null;
    return { from: g.level, to: SEV_NAME[to], toNum: to, change: g.sevNum == null ? "set" : to < g.sevNum ? "raise" : "lower", why: String(e.why ?? R.why ?? ""),
      cited: (R.claim_ids ?? []).length, confirmed: (R.supported_by ?? []).length };
  }
  const s = run?.severity;
  if (!s || run?.problem !== g.latest.id || !["raise", "lower", "set"].includes(s.change) || !SEV_NAME[s.assessed]) return null;
  return { from: g.level, to: SEV_NAME[s.assessed], toNum: Number(s.assessed), change: s.change, why: String(s.why ?? "").replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g, "").replace(/\s+([,.;])/g, "$1"),
    cited: (s.claim_ids ?? []).length, confirmed: (s.supported_by ?? []).length };
}
/** Wording for the data behind a reassessment, in the trust-seal words used elsewhere. */
export const sealOf = (r: Reassessed) => (r.cited === 0 ? "No evidence cited" : r.confirmed === r.cited ? "Confirmed by data" : r.confirmed > 0 ? "Partly confirmed by data" : "Confirmation pending");
/** The severity a problem group counts with everywhere: the SRE Agent's reassessment when its latest answer changed it, else Dynatrace's. */
export function effectiveLevel(g: Ranked, runs: Run[]): string {
  const run = runs.filter((r) => coveredBy(r).includes(g.latest.id)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;
  return reassessment(g, run)?.to ?? g.level;
}
