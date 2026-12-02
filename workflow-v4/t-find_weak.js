//LIB
// Repair step: ruled-out (or inconclusive) hypotheses whose conclusion has no valid evidence go back to the agent.
export default async function ({ execution_id }) {
  const v = (await taskResult(execution_id, "verify_all")).result ?? {};
  const pt = (await taskResult(execution_id, "parse_triage")).result ?? {};
  const plan = Object.fromEntries((pt.hypotheses ?? []).map((h) => [h.id, h]));
  const claims = v.claims ?? [];
  const ev = (c) => c.verification?.criterion_eval?.result;
  const invalid = (c) => !!c.verification?.unknown_metrics || ["QUERY_FAILED", "REJECTED", "NO_EVIDENCE"].includes(c.verification?.state);
  const holds = (c) => !invalid(c) && !(c.checks || []).some((k) => k.result === "FAIL" && !["AGENT_VERDICT_MATCHES_CRITERION", "SPECIFIC_TO_INCIDENT", "DQL_WINDOW_CLOSED", "DQL_ABSOLUTE_WINDOW"].includes(k.rule)) &&
    ((c.verdict === "refuted" && ev(c) === "FAIL") || (c.verdict === "confirmed" && ev(c) === "PASS"));
  const why = (c) => c.verification?.unknown_metrics ? `the metric ${c.verification.unknown_metrics.join(", ")} does not exist in this environment, so the empty result proves nothing`
    : c.verification?.state === "QUERY_FAILED" ? `the query does not run (${String(c.verification.error || "").slice(0, 120)})`
    : ["REJECTED", "NO_EVIDENCE"].includes(c.verification?.state) ? "no executable DQL query was given"
    : ev(c) === "NOT_EVALUABLE" ? `the criterion could not be evaluated (${c.verification?.criterion_eval?.detail || ""})`
    : `your own criterion gave ${ev(c)} while you marked the claim ${c.verdict} (${c.verification?.criterion_eval?.detail || ""})`;
  const retest = [];
  for (const h of v.hypotheses ?? []) {
    if (!["refuted", "inconclusive"].includes(h.status)) continue;
    const mine = claims.filter((c) => c.hypothesis === h.id);
    const against = mine.filter((c) => c.verdict !== "inconclusive" && !(c.verdict === "confirmed" && ["cause", "mechanism"].includes(c.type)));
    const held = against.filter(holds), broken = mine.filter((c) => invalid(c) || (against.includes(c) && !holds(c)));
    const weak = h.status === "refuted" ? (held.length === 0 || broken.some((c) => c.verification?.unknown_metrics)) : broken.some(invalid);
    if (weak && broken.length) retest.push({ id: h.id, title: h.title, category: h.category, test_plan: plan[h.id]?.test_plan ?? "", prev_status: h.status,
      feedback: broken.slice(0, 6).map((c) => `- "${c.title}": ${why(c)}`).join("\n") });
  }
  retest.sort((a, b) => (a.prev_status === "refuted" ? 0 : 1) - (b.prev_status === "refuted" ? 0 : 1));
  // Check repair: evidence for a kept hypothesis that the platform could not check (a defect in how the check was written, not data against it).
  // Only the query and the criterion field may change; verify_final keeps everything else from the original claim.
  // an empty result from a query without an absolute window proves nothing: it only read the default last 2 hours
  const noWindowEmpty = (c) => c.verification?.state === "EMPTY" && (c.checks || []).some((k) => k.rule === "DQL_ABSOLUTE_WINDOW" && k.result === "FAIL");
  const unchecked = (c) => c.verdict === "confirmed" && (noWindowEmpty(c) || invalid(c) || (c.verification?.state === "EXECUTED" && ev(c) === "NOT_EVALUABLE" && !c.verification?.criterion_eval?.code) || (ev(c) === "FAIL" && scopeOff(c)));
  const why2 = (c) => { if (noWindowEmpty(c)) return `the query has no absolute from:"..." to:"...", so it read only the default last 2 hours and returned nothing. Run it again with the claim window (${c.timeframe?.from || "?"} to ${c.timeframe?.to || "?"}) as absolute from:/to:`;
    const so = ev(c) === "FAIL" ? scopeOff(c) : null;
    return so ? `the claim is about ${so.named.join(", ")}, but the query also returned ${so.other.slice(0, 3).join(", ")}${so.other.length > 3 ? ` and ${so.other.length - 3} more` : ""}, so the criterion (${c.verification?.criterion_eval?.detail || ""}) measured other entities too. Filter the query to the entity the claim is about` : why(c); };
  const retested = new Set(retest.slice(0, 3).map((r) => r.id));
  const hs = Object.fromEntries((v.hypotheses ?? []).map((h) => [h.id, h]));
  const TYPE = { cause: 0, mechanism: 1, counterfactual: 2, observation: 3, refutation: 4 };
  const cand = claims.filter((c) => hs[c.hypothesis] && !retested.has(c.hypothesis) && unchecked(c))
    .sort((a, b) => (hs[a.hypothesis].status === "confirmed" ? 0 : 1) - (hs[b.hypothesis].status === "confirmed" ? 0 : 1) || (TYPE[a.type] ?? 5) - (TYPE[b.type] ?? 5)).slice(0, 6);
  // one agent call per run, at most 6 pieces of evidence
  const repair = cand.length ? [{ n: cand.length, keys: cand.map((c) => `${c.hypothesis}/${c._local || c.id}`),
    claims_text: cand.map((c) => [`### ${c.hypothesis} / ${c._local || c.id} · ${c.title}`, `Hypothesis: ${hs[c.hypothesis].title} (you concluded: ${hs[c.hypothesis].status})`,
      `Statement (fixed): ${c.statement || ""}`, `Window (fixed): ${c.timeframe?.from || "?"} to ${c.timeframe?.to || "?"}`,
      `Criterion (fixed except "field"): ${JSON.stringify(c.criterion || {})}`, `Query you ran: ${c.evidence_dql || "none"}`, `Why it could not be checked: ${why2(c)}`].join("\n")).join("\n\n") }] : [];
  const out = { retest: retest.slice(0, 3), count: Math.min(3, retest.length), repair, repair_count: repair.length };
  log("weak", out.retest.map((r) => [r.id, r.prev_status, r.feedback.split("\n").length]), "repair", out.repair.map((r) => r.keys)); return out;
}
