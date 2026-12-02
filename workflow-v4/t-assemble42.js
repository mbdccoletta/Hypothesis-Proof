//LIB
import { documentsClient } from "@dynatrace-sdk/client-document";
export default async function ({ execution_id }) {
  const v = (await taskResult(execution_id, "verify_final")).result ?? {};
  const adjText = textOf((await taskResult(execution_id, "adjudicate")).result);
  const gp = (await taskResult(execution_id, "get_problem")).result?.records?.[0] ?? {};
  const task_states = {}; for (const t of ["triage", "test_h", "test_h2", "test_h3", "adjudicate"]) task_states[t] = (await taskResult(execution_id, t)).state;
  const j = extractJson(adjText) || {};
  const narrative = adjText.slice(0, adjText.search(/```json/i) > 0 ? adjText.search(/```json/i) : adjText.length).trim();
  const claims = v.claims ?? []; const steps = [...(v.steps ?? [])];
  steps.push({ n: steps.length + 1, hypothesis: j.selected_root_cause?.hypothesis || "", action: "Adjudicação: escolha da causa raiz com a verificação da plataforma em mãos", outcome: j.selected_root_cause?.why || (MAXSTEP.test(adjText) ? "o agente atingiu o limite de passos" : ""), claim_ids: [] });
  const count = (f) => claims.filter(f).length;
  const out = { schema: "proofchain/v4", pipeline: "triagem → teste por hipótese → verificação → reparo → adjudicação", execution_id, created_at: new Date().toISOString(),
    status: Object.values(task_states).includes("ERROR") ? "INCOMPLETE" : "VERIFIED", task_states, problem: gp.display_id, problem_name: gp["event.name"], triage_fallback: v.triage_fallback,
    verdict: j.verdict ?? null, root_cause: j.root_cause ?? null, confidence: j.confidence ?? null,
    selected_root_cause: j.selected_root_cause ?? null, mechanism_hypotheses: j.mechanism_hypotheses ?? [],
    symptom_claim_ids: claims.filter((c) => c.hypothesis === "SYMPTOM").map((c) => c.id), symptoms_onset: v.symptoms_onset,
    hypotheses: v.hypotheses ?? [], steps, narrative: narrative || adjText,
    summary: { claims: claims.length, executed: count((c) => c.verification?.state === "EXECUTED"), criterion_pass: count((c) => c.verification?.criterion_eval?.result === "PASS"),
      criterion_fail: count((c) => c.verification?.criterion_eval?.result === "FAIL"), not_evaluable: count((c) => c.verification?.criterion_eval?.result === "NOT_EVALUABLE"),
      check_failures: claims.reduce((s, c) => s + (c.checks || []).filter((k) => k.result === "FAIL").length, 0) },
    claims };
  try { const d = await documentsClient.createDocument({ body: { name: `Proof Chain v4 · ${out.problem} · ${out.created_at}`, type: "proofchain-run", isPrivate: true, content: new Blob([JSON.stringify(out)], { type: "application/json" }) } }); out.document_id = d.id; }
  catch (e) { out.document_error = String(e?.message ?? e).slice(0, 200); }
  log("proofchain", out); return { document_id: out.document_id, problem: out.problem, selected: out.selected_root_cause?.hypothesis, claims: claims.length };
}
