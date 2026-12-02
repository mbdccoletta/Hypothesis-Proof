// Testes de mutação das regras da tela (ui/app/proof/verdict.js, gerado do protótipo).
// Cada mutação injeta um defeito conhecido numa execução real; as regras precisam acusá-lo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { analyze } from "../../appengine/ui/app/proof/verdict.js";

// real SRE Agent runs from the development tenant; not in the public repository, where these tests skip
const HAS = existsSync(new URL("../../agent-data-v4b-26115827.json", import.meta.url)) && existsSync(new URL("../../agent-data-v4b-26114738.json", import.meta.url));
const load = (f) => HAS ? JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url))) : {};
const BASE = {
  "P-26115827": load("agent-data-v4b-26115827.json"),
  "P-26114738": load("agent-data-v4b-26114738.json"),
};
const clone = (o) => structuredClone(o);
const sel = (R) => R.hypotheses.find((h) => h.id === R.selected_root_cause.hypothesis);
// proven links first, so a mutation always hits a link that held
const chainOf = (R) => { const z = analyze(R); return [...z.chain.filter(z.proven), ...z.chain.filter((c) => !z.proven(c))]; };
const sevs = (z) => z.GAPS.map((g) => g.sev);
const EXPECT = [['hipótese concorrente confirmada', /is also confirmed and is not linked/],['também passam 24 h antes', /also holds 24 h earlier/],['descarte com métrica inexistente', /metric is not available/],['descarte só com consultas vazias', /ruled out with queries that returned no data/],['descarte apoiado só', /did not confirm the evidence against it/],['consulta do agente não roda', /could not be re-run/],['veredito invertido', /recorded as "refuted"/],['elo confirmado sem linhas', /re-run returned no records/],['causa escolhida marcada como refutada', /is the selected root cause and is marked/],['causa escolhida inexistente', /is not among the listed hypotheses/],['evidência com saída de IA', 'proof'],['critério de um elo não avaliável', 'proof'],['consulta de um elo fora da janela', 'proof'],['hipótese concorrente não testada', /not tested/],['causa escolhida sem nenhuma', /No piece of evidence for the selected cause|Left open by the SRE Agent/],['nenhuma causa escolhida', /Left open by the SRE Agent|No piece of evidence for the selected cause/],['causa escolhida começa depois', /min after the symptoms/],['não explica os sintomas', /does not explain all symptoms/],['confiança 95%', 'proof']];
const PASS = { result: "PASS", detail: "x" };

// Linha de base registrada: se mudar, a regra mudou e o relatório precisa ser refeito.
const GOLDEN = {
  // 26/11: "exists"/"absent" with a value aggregate is not evaluable (C6 in 26115827, C9 in 26114738 had passed by counting rows)
  "P-26115827": { proofState: "Partly confirmed", provenN: 10, chain: 13 },
  "P-26114738": { proofState: "Partly confirmed", provenN: 6, chain: 7 },
};

for (const [p, R0] of HAS ? Object.entries(BASE) : []) {
  test(`${p}: linha de base`, () => {
    const z = analyze(R0);
    assert.equal(z.proofState[0], GOLDEN[p].proofState);
    if (GOLDEN[p].provenN != null) { assert.equal(z.provenN, GOLDEN[p].provenN); assert.equal(z.chain.length, GOLDEN[p].chain); }
  });

  const M = {
    "veredito invertido num elo (confirmado → refutado, critério PASS)": (R) => { const c = chainOf(R)[0]; c.verdict = "refuted"; c.verification.criterion_eval = PASS; c.checks = [...(c.checks || []).filter((k) => k.rule !== "AGENT_VERDICT_MATCHES_CRITERION"), { rule: "AGENT_VERDICT_MATCHES_CRITERION", result: "FAIL", detail: "agente: refuted · critério: PASS" }]; },
    "elo confirmado sem linhas": (R) => { const c = chainOf(R).find((c) => c.criterion?.kind !== "absent"); c.verification.rows = 0; c.verification.state = "EMPTY"; },
    "causa escolhida marcada como refutada": (R) => { sel(R).status = "refuted"; },
    "causa escolhida inexistente": (R) => { R.selected_root_cause.hypothesis = "H99"; },
    "evidência com saída de IA num elo": (R) => { const c = chainOf(R)[0]; c.checks = [...(c.checks || []), { rule: "AI_OUTPUT_IN_EVIDENCE", result: "FAIL" }]; },
    "critério de um elo não avaliável": (R) => { const c = chainOf(R)[0]; c.verification.criterion_eval = { result: "NOT_EVALUABLE", detail: "campo ausente" }; },
    "consulta de um elo fora da janela": (R) => { const c = chainOf(R)[0]; c.checks = [{ rule: "DQL_WINDOW_COVERS_CLAIM", result: "FAIL", detail: "0%" }]; },
    "hipótese concorrente não testada": (R) => { R.hypotheses.find((h) => h !== sel(R) && h.status === "refuted").status = "not_tested"; },
    "causa escolhida sem nenhuma afirmação confirmada": (R) => { R.claims.filter((c) => c.hypothesis === sel(R).id).forEach((c) => { c.verdict = "inconclusive"; }); R.mechanism_hypotheses = []; },
    "nenhuma causa escolhida e nada confirmado": (R) => { delete R.selected_root_cause; R.hypotheses.forEach((h) => { if (h.status === "confirmed") h.status = "inconclusive"; }); R.mechanism_hypotheses = []; },
    "causa escolhida começa depois dos sintomas": (R) => { R.claims.filter((c) => c.hypothesis === sel(R).id && c.cause_time).forEach((c) => { c.cause_time = new Date(Date.parse(R.symptoms_onset) + 3 * 3600e3).toISOString(); }); },
    "agente diz que a causa escolhida não explica os sintomas": (R) => { sel(R).explains_symptoms = false; },
    "consulta do agente não roda": (R) => { const c = chainOf(R)[0]; c.verification = { state: "QUERY_FAILED", error: "PARSE_ERROR_SINGLE_QUOTES" }; },
    "descarte apoiado só em afirmação não avaliável": (R) => { const h = R.hypotheses.find((h) => h.status === "refuted"); R.claims.filter((c) => c.hypothesis === h.id).forEach((c) => { c.verification = { ...(c.verification || {}), criterion_eval: { result: "NOT_EVALUABLE", detail: "x" } }; }); },
    "descarte só com consultas vazias": (R) => { const h = R.hypotheses.find((h) => h.status === "refuted"); R.claims.filter((c) => c.hypothesis === h.id).forEach((c) => { c.verdict = "confirmed"; c.type = "refutation"; c.criterion = { kind: "absent" }; c.verification = { state: "EMPTY", rows: 0, criterion_eval: { result: "PASS", detail: "0 linha(s)" } }; c.checks = []; }); },
    "descarte com métrica inexistente": (R) => { const h = R.hypotheses.find((h) => h.status === "refuted"); const c = R.claims.find((c) => c.hypothesis === h.id); c.verification = { state: "EMPTY", rows: 0, unknown_metrics: ["x.y"], criterion_eval: { result: "PASS" } }; c.checks = [{ rule: "METRIC_EXISTS", result: "FAIL", detail: "x.y" }]; },
    "provas da causa escolhida também passam 24 h antes": (R) => { const id = R.selected_root_cause.hypothesis; R.claims.filter((c) => c.hypothesis === id && c.verdict === "confirmed").forEach((c) => { c.checks = [...(c.checks || []), { rule: "SPECIFIC_TO_INCIDENT", result: "FAIL" }]; }); },
    "hipótese concorrente confirmada e não ligada": (R) => { const h = R.hypotheses.find((h) => h.status === "refuted"); h.status = "confirmed"; h.explains_symptoms = true; R.mechanism_hypotheses = (R.mechanism_hypotheses || []).filter((x) => x !== h.id); },
    "confiança 95% com menos da metade dos elos provados": (R) => { R.confidence = 0.95; chainOf(R).slice(0, Math.ceil(chainOf(R).length * 0.6)).forEach((c) => { c.verification.criterion_eval = { result: "FAIL", detail: "x" }; }); },
  };

  for (const [name, mutate] of Object.entries(M)) {
    test(`${p} · mutação detectada: ${name}`, () => {
      const base = analyze(R0); const R = clone(R0); mutate(R); const z = analyze(R);
      const want = EXPECT.find(([k]) => name.includes(k))[1];
      if (want === "proof") assert.ok(z.provenN / Math.max(1, z.chain.length) < base.provenN / Math.max(1, base.chain.length), `elos provados não caíram: ${z.provenN}/${z.chain.length}`);
      else assert.ok(z.GAPS.some((g) => want.test(g.title)), `sem ponto de atenção ${want}: ${z.GAPS.map((g) => g.title).join(" | ")}`);
      assert.notEqual(z.proofState[0], "Cause proven", "uma execução com defeito injetado não pode aparecer como provada");
      assert.notEqual(z.trust.word, "Verified", "uma execução com defeito injetado nunca pode aparecer como Verified");
    });
  }
}

const t = HAS ? test : test.skip;
t("cadeia vazia nunca aparece como provada", () => {
  const R = clone(BASE["P-26115827"]); R.claims = R.claims.filter((c) => c.hypothesis === "SYMPTOM");
  const z = analyze(R);
  assert.equal(z.linkState[0], "Not confirmed yet");
});

t("execução do agente que falhou na plataforma aparece como incompleta, não como decisão", () => {
  const R = clone(BASE["P-26115827"]); R.task_states = { triage: "SUCCESS", test_h: "ERROR", test_h2: "ERROR", adjudicate: "SUCCESS" };
  const z = analyze(R);
  assert.equal(z.decState[0], "Incomplete run");
  assert.ok(z.GAPS.some((g) => /did not finish/.test(g.title)));
});

t("sem causa escolhida nunca aparece como decisão coerente", () => {
  const R = clone(BASE["P-26114738"]); delete R.selected_root_cause; R.mechanism_hypotheses = [];
  const z = analyze(R);
  assert.equal(z.decState[0], "No decision");
  assert.equal(z.proofState[0], "No cause selected");
});

t("context signals are context, not a verdict: they never change the trust label", () => {
  const R = clone(BASE["P-26115827"]); const sel = R.hypotheses.find((h) => h.id === R.selected_root_cause.hypothesis);
  sel.title = "Slow downstream dependency (DB)"; sel.category = "dependency";
  const before = analyze(clone(R)).trust.word;
  R.context_signals = [{ kind: "anomaly", source: "davis_ad", category: "load", signal: "Requests to svc", onset: "2026-11-24T14:00:00Z", before: 995, peak: 4917, ratio: 4.9 },
    { kind: "no_anomaly", source: "davis_ad", category: "dependency", signal: "Dependency p90 latency · dynamodb", onset: null },
    { kind: "event", source: "user_detector", category: "custom_alert", signal: "Payment errors: high", onset: "2026-11-24T13:50:00Z", count: 3 },
    { kind: "slo", source: "slo", category: "slo", signal: '"Availability" on svc', during: 0, before: 100, target: 98 }];
  const z = analyze(R);
  assert.equal(z.trust.word, before);
  assert.ok(!z.GAPS.some((g) => /Davis|context/i.test(`${g.word} ${g.title}`)), z.GAPS.map((g) => g.title).join(" | "));
});

t("recommended actions: checks on evidence and on the verification query, never on the trust label", () => {
  const R = clone(BASE["P-26115827"]);
  const before = analyze(clone(R)).trust.word;
  const pass = R.claims.find((c) => c.verification?.criterion_eval?.result === "PASS");
  const fail = R.claims.find((c) => c.verification?.criterion_eval?.result === "FAIL");
  const crit = { kind: "absent" };
  R.context_signals = [{ id: "F1", kind: "event", source: "k8s_event", signal: "OOMKilled" }];
  R.remediation = [
    { action: "Raise ad memory limit to 600Mi", kind: "immediate", evidence: [pass.id, "F1"], verify: { dql: "fetch events", criterion: crit, during: { result: "FAIL" } } },
    { action: "Generic advice", kind: "permanent", evidence: [], verify: null },
    { action: "Act on a failed claim", kind: "immediate", evidence: [fail?.id ?? "C999", "F9"], verify: { dql: "fetch events", criterion: crit, during: { result: "PASS" } } },
    { action: "Broken check", kind: "immediate", evidence: [pass.id], verify: { dql: "fetch nope", criterion: crit, during: { result: "ERROR" } } },
  ];
  const z = analyze(R);
  assert.deepEqual(z.FIX[0].warn, []);
  assert.ok(z.FIX[1].warn.includes("No evidence cited") && z.FIX[1].warn.includes("No check to confirm the fix"));
  assert.ok(z.FIX[2].warn.some((w) => /not confirmed on re-run|not in this run/.test(w)) && z.FIX[2].warn.includes("Cites a platform signal that is not in this run"));
  assert.ok(z.FIX[2].warn.some((w) => /also passes during the problem/.test(w)));
  assert.ok(z.FIX[3].warn.includes("The check query does not run"));
  assert.equal(z.trust.word, before);
});
