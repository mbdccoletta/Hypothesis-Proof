//LIB
export default async function ({ execution_id }) {
  const pt = (await taskResult(execution_id, "parse_triage")).result ?? {};
  const hyps = pt.hypotheses ?? [];
  const its1 = iterations((await taskResult(execution_id, "test_h")).result);
  const ff = (await taskResult(execution_id, "find_failed")).result ?? { failed: [] };
  const its2 = iterations((await taskResult(execution_id, "test_h2")).result);
  const byH = {};
  hyps.forEach((h, i) => { const j = extractJson(textOf(its1[i])); if (j && Array.isArray(j.claims)) byH[h.id] = { ...j, attempt: 1, text: textOf(its1[i]) }; });
  (ff.failed || []).forEach((h, i) => { const j = extractJson(textOf(its2[i])); if (j && Array.isArray(j.claims)) byH[h.id] = { ...j, attempt: 2, text: textOf(its2[i]) }; });
  let n = 0; const claims = [], steps = [], hypotheses = [];
  const remap = (list, prefixMap) => list.map((c) => { const gid = `C${++n}`; prefixMap[c.id] = gid; return { ...c, _local: c.id, id: gid }; });
  const symMap = {}; const sym = remap(pt.symptom_claims || [], symMap).map((c) => ({ ...c, hypothesis: "SYMPTOM", depends_on: [] }));
  claims.push(...sym);
  steps.push({ n: 1, hypothesis: "SYMPTOM", action: pt.fallback ? "The agent did not finish triage; default hypotheses by category" : "Triage: symptoms and competing hypotheses", outcome: pt.symptom_summary || "", claim_ids: sym.map((c) => c.id) });
  for (const h of hyps) {
    const r = byH[h.id]; const map = {};
    if (!r) { hypotheses.push({ id: h.id, title: h.title, category: h.category, status: "not_tested", why: "The agent did not finish testing this hypothesis (step limit, two attempts).", claim_ids: [], attempt: 2 }); continue; }
    const cl = remap(r.claims, map).map((c) => ({ ...c, hypothesis: h.id, depends_on: (c.depends_on || []).map((d) => map[d] || symMap[d]).filter(Boolean) }));
    claims.push(...cl);
    (r.steps || []).forEach((s) => steps.push({ n: steps.length + 1, hypothesis: h.id, action: s.action, outcome: s.outcome, claim_ids: (s.claim_ids || []).map((d) => map[d]).filter(Boolean) }));
    const covered = new Set(steps.filter((s) => s.hypothesis === h.id).flatMap((s) => s.claim_ids)); const rest = cl.map((c) => c.id).filter((id) => !covered.has(id));
    if (rest.length) steps.push({ n: steps.length + 1, hypothesis: h.id, action: `Teste de ${h.title}`, outcome: r.why || "", claim_ids: rest });
    hypotheses.push({ id: h.id, title: h.title, category: h.category, status: r.status || "inconclusive", explains_symptoms: r.explains_symptoms, why: r.why || "", claim_ids: cl.map((c) => c.id), attempt: r.attempt });
  }
  const verified = []; for (let i = 0; i < claims.length; i += 5) verified.push(...(await Promise.all(claims.slice(i, i + 5).map(verifyClaim))));
  const adj = hypotheses.map((h) => ({ id: h.id, title: h.title, status: h.status, explains_symptoms: h.explains_symptoms, why: h.why,
    claims: verified.filter((c) => c.hypothesis === h.id).map((c) => ({ id: c.id, type: c.type, verdict: c.verdict, title: c.title, statement: c.statement, observed: c.observed?.text, criterion: c.verification?.criterion_eval?.result ?? c.verification?.state, measured: c.verification?.criterion_eval?.detail, rows_failed: undefined, rules_failed: (c.checks || []).filter((k) => k.result === "FAIL").map((k) => k.rule) })) }));
  const symptoms = verified.filter((c) => c.hypothesis === "SYMPTOM").map((c) => ({ id: c.id, title: c.title, observed: c.observed?.text, criterion: c.verification?.criterion_eval?.result }));
  const out = { triage_fallback: !!pt.fallback, symptoms_onset: pt.symptoms_onset, symptom_summary: pt.symptom_summary, hypotheses, steps, claims: verified,
    adjudication_input: JSON.stringify({ symptoms_onset: pt.symptoms_onset, symptoms, hypotheses: adj }) };
  log("verify", { hypotheses: hypotheses.map((h) => [h.id, h.status, h.attempt]), claims: verified.length });
  return out;
}
