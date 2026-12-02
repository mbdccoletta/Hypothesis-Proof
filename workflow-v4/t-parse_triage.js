//LIB
const FALLBACK = [
  ["Configuration change or deployment", "config"], ["Load increase", "load"], ["Slow dependency", "dependency"],
  ["Resource limit or saturation", "resource"], ["Restart or crash loop", "crash"], ["Code or image regression", "code"], ["Infrastructure or network failure", "infra"]];
export default async function ({ execution_id }) {
  const tri = await taskResult(execution_id, "triage"); const text = textOf(tri.result);
  const p = extractJson(text);
  const gp = await taskResult(execution_id, "get_problem"); const rec = gp.result?.records?.[0] ?? {};
  if (p?.hypotheses?.length) {
    const hyps = p.hypotheses.slice(0, 4).map((h, i) => ({ id: h.id || `H${i + 1}`, title: h.title || `Hypothesis ${i + 1}`, category: h.category || "", test_plan: h.test_plan || "" }));
    return { ok: true, fallback: false, symptoms_onset: p.symptoms_onset || rec["event.start"], symptom_summary: p.symptom_summary || "", symptom_claims: p.symptom_claims || [], hypotheses: hyps, triage_text: text };
  }
  return { ok: false, fallback: true, symptoms_onset: rec["event.start"], symptom_summary: rec["event.name"] || "", symptom_claims: [],
    hypotheses: FALLBACK.map(([t, c], i) => ({ id: `H${i + 1}`, title: t, category: c, test_plan: "Look for evidence for and against this category of cause in the problem window." })),
    triage_text: text, triage_error: MAXSTEP.test(text) ? "step limit" : "no JSON" };
}
