//LIB
import { documentsClient } from "@dynatrace-sdk/client-document";
export default async function ({ execution_id }) {
  const v = (await taskResult(execution_id, "verify_final")).result ?? {};
  const adj1 = await taskResult(execution_id, "adjudicate"), adj2 = await taskResult(execution_id, "adjudicate2");
  const usedFallback = adj1.state !== "SUCCESS" && adj2.state === "SUCCESS";
  const adjText = textOf((usedFallback ? adj2 : adj1).result);
  const gp = (await taskResult(execution_id, "get_problem")).result?.records?.[0] ?? {};
  const df = (await taskResult(execution_id, "context_signals")).result ?? {};
  const task_states = {}; for (const t of ["triage", "test_h", "test_h2", "test_h3"]) task_states[t] = (await taskResult(execution_id, t)).state;
  task_states.adjudicate = usedFallback ? "SUCCESS" : adj1.state;
  const j = extractJson(adjText) || {};
  const narrative = adjText.slice(0, adjText.search(/```json/i) > 0 ? adjText.search(/```json/i) : adjText.length).trim();
  const claims = v.claims ?? []; const steps = [...(v.steps ?? [])];
  // remediation: each action's verification query is run over the problem window (it should FAIL: the check would have caught the problem) and now (current state)
  const stripTf = (q) => String(q || "").replace(/,?\s*\b(from|to)\s*:\s*[^,\s|]+/g, "");
  const pWin = { from: gp["event.start"], to: gp["event.end"] ?? new Date().toISOString() };
  const remediation = [];
  const remTask = await taskResult(execution_id, "remediate"); const rj = remTask.state === "SUCCESS" ? (extractJson(textOf(remTask.result)) || {}) : {};
  task_states.remediate = remTask.state;
  for (const r of (Array.isArray(rj.remediation) ? rj.remediation : []).slice(0, 3)) {
    const a = { action: String(r?.action || "").slice(0, 240), kind: r?.kind === "permanent" ? "permanent" : "immediate", risk: String(r?.risk || "").slice(0, 160),
      evidence: (Array.isArray(r?.evidence) ? r.evidence : []).map(String).slice(0, 8), verify: r?.verify && typeof r.verify === "object" ? { dql: String(r.verify.dql || ""), criterion: r.verify.criterion || null } : null };
    if (a.verify?.dql && a.verify.criterion) {
      try { const res = await runDql(stripTf(a.verify.dql), pWin); a.verify.during = { ...evaluate(a.verify.criterion, res.records ?? []), rows: (res.records ?? []).length }; }
      catch (e) { a.verify.during = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
      try { const res = await runDql(a.verify.dql); a.verify.at_analysis = { ...evaluate(a.verify.criterion, res.records ?? []), rows: (res.records ?? []).length, at: new Date().toISOString() }; }
      catch (e) { a.verify.at_analysis = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
    }
    // when the agent's check does not show the fix (does not run, or does not fail on the problem data), build one from the claim the action rests on:
    // same query (it ran and passed during the problem), last 30 minutes, inverted criterion
    if (a.verify?.during?.result !== "FAIL") {
      const NEG = { ">": "<=", ">=": "<", "<": ">=", "<=": ">" };
      const inv = (cr) => cr?.kind === "exists" ? { kind: "absent" } : cr?.kind === "absent" ? { kind: "exists", value: 1 } : cr?.kind === "threshold" && NEG[cr.operator] ? { ...cr, operator: NEG[cr.operator] } : null;
      const base = a.evidence.map((id) => claims.find((c) => c.id === id)).find((c) => c && ["cause", "mechanism", "observation"].includes(c.type) && c.verification?.criterion_eval?.result === "PASS" && c.evidence_dql && inv(c.criterion));
      if (base) {
        const d = { dql: stripTf(base.evidence_dql), relative_minutes: 30, criterion: inv(base.criterion), derived_from: base.id, agent_check: a.verify };
        try { const res = await runDql(d.dql, pWin); d.during = { ...evaluate(d.criterion, res.records ?? []), rows: (res.records ?? []).length }; } catch (e) { d.during = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
        try { const now = Date.now(); const res = await runDql(d.dql, { from: new Date(now - 1800e3).toISOString(), to: new Date(now).toISOString() }); d.at_analysis = { ...evaluate(d.criterion, res.records ?? []), rows: (res.records ?? []).length, at: new Date(now).toISOString() }; } catch (e) { d.at_analysis = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
        if (d.during.result === "FAIL") a.verify = d;
      }
    }
    remediation.push(a);
  }
  steps.push({ n: steps.length + 1, hypothesis: j.selected_root_cause?.hypothesis || "", action: "Adjudication: root cause chosen with the platform verification in hand", outcome: j.selected_root_cause?.why || (MAXSTEP.test(adjText) ? "the agent hit the step limit" : ""), claim_ids: [] });
  const count = (f) => claims.filter(f).length;
  // severity: Dynatrace's own value (from the problem record) and the SRE Agent's reassessment after the analysis, with the claims it cites
  const SEVN = { 1: "Critical", 2: "Major", 3: "Minor", 4: "Warning", 5: "Informational" };
  const num = (x) => { const n = Number(x); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };
  const dtSev = num(gp.dt_severity), js = j.severity && typeof j.severity === "object" ? j.severity : null;
  let severity = { dynatrace: dtSev, dynatrace_name: dtSev ? SEVN[dtSev] : null, assessed: null, assessed_name: null, change: "none", why: null, claim_ids: [], supported_by: [] };
  if (js) { const a = num(js.assessed); const ids = (Array.isArray(js.claim_ids) ? js.claim_ids : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const pass = ids.filter((id) => { const c = claims.find((x) => x.id === id); return (c?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS"); });
    severity = { ...severity, assessed: a, assessed_name: a ? SEVN[a] : null, change: a == null ? "none" : dtSev == null ? "set" : a < dtSev ? "raise" : a > dtSev ? "lower" : "keep",
      why: js.why ? String(js.why).slice(0, 400) : null, claim_ids: ids, supported_by: pass }; }
  // joint investigation: the problems it covers and whether they are related, per problem with its role and the SRE Agent's severity
  const problems = (Array.isArray(gp.problems) ? gp.problems : [gp.display_id]).map(String).filter((x) => x && x !== "null");
  let relationship = null; // set for joint investigations; a situation analysis fills it from its chain below
  if (gp.subject_kind === "joint" && j.relationship && typeof j.relationship === "object") { const R = j.relationship;
    const ids = (Array.isArray(R.claim_ids) ? R.claim_ids : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const pass = ids.filter((id) => (claims.find((x) => x.id === id)?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS"));
    const per = {}; for (const pid of problems) { const e = R.problems?.[pid]; if (!e) continue; const sv = num(e.severity);
      per[pid] = { hypothesis: e.hypothesis ? String(e.hypothesis) : null, role: e.role ? String(e.role).slice(0, 80) : null, severity: sv, severity_name: sv ? SEVN[sv] : null, why: e.why ? String(e.why).slice(0, 300) : null }; }
    const v = String(R.verdict || "").toLowerCase();
    relationship = { verdict: ["related", "partly related", "unrelated"].includes(v) ? v : null, why: R.why ? String(R.why).slice(0, 400) : null, claim_ids: ids, supported_by: pass, problems: per }; }
  // situation analysis: origins, effects and independent problems of one application, the chain between them and what to do first
  let situation = null;
  if (gp.subject_kind === "joint" && gp.subject_mode === "situation" && j.situation && typeof j.situation === "object") { const S = j.situation;
    const okIds = (xs) => (Array.isArray(xs) ? xs : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const passes = (id) => (claims.find((x) => x.id === id)?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS");
    const per = {}; for (const pid of problems) { const e = S.problems?.[pid]; if (!e) continue; const sv = num(e.severity);
      per[pid] = { role: e.role ? String(e.role).slice(0, 80) : null, hypothesis: e.hypothesis ? String(e.hypothesis) : null, severity: sv, severity_name: sv ? SEVN[sv] : null, why: e.why ? String(e.why).slice(0, 300) : null }; }
    const chain = (Array.isArray(S.chain) ? S.chain : []).filter((c) => problems.includes(String(c?.from)) && problems.includes(String(c?.to)) && c.from !== c.to).slice(0, 12)
      .map((c) => { const ids = okIds(c.claim_ids); return { from: String(c.from), to: String(c.to), how: c.how ? String(c.how).slice(0, 240) : null, claim_ids: ids, supported_by: ids.filter(passes) }; });
    const actions = (Array.isArray(S.actions) ? S.actions : []).slice(0, 8).map((a, i) => ({ order: Number(a?.order) || i + 1, action: String(a?.action ?? "").slice(0, 300), problems: (Array.isArray(a?.problems) ? a.problems : []).map(String).filter((x) => problems.includes(x)) })).filter((a) => a.action);
    const ids = okIds(S.claim_ids);
    situation = { summary: S.summary ? String(S.summary).slice(0, 700) : null, impact: S.impact ? String(S.impact).slice(0, 300) : null, problems: per, chain, actions,
      open_questions: (Array.isArray(S.open_questions) ? S.open_questions : []).slice(0, 5).map((x) => String(x).slice(0, 240)), claim_ids: ids, supported_by: ids.filter(passes) };
    // the relationship view shared with joint investigations: related when a supported chain link exists
    if (!relationship) relationship = { verdict: chain.some((c) => c.supported_by.length) ? (Object.values(per).some((e) => /independent/i.test(e.role || "")) ? "partly related" : "related") : "unrelated",
      why: situation.summary, claim_ids: ids, supported_by: situation.supported_by, problems: Object.fromEntries(Object.entries(per).map(([k, e]) => [k, { hypothesis: e.hypothesis, role: e.role, severity: e.severity, severity_name: e.severity_name, why: e.why }])) };
  }
  const out = { schema: "proofchain/v4", pipeline: "Context signals → triage → test per hypothesis → verification → repair → adjudication → fix check", execution_id, created_at: new Date().toISOString(),
    status: Object.entries(task_states).some(([k, v]) => k !== "remediate" && v === "ERROR") ? "INCOMPLETE" : "VERIFIED", task_states, subject: { kind: gp.subject_kind || "problem", mode: gp.subject_mode || null, focus: gp.subject_focus || null, question: gp.subject_question || null, problems, category: gp.subject_category || null, event_id: gp.subject_kind === "event" ? gp["event.id"] : null }, adjudication_fallback: usedFallback, context_signals: df.facts ?? [], context_signals_errors: df.errors ?? [], problem: gp.display_id, problem_name: gp["event.name"], triage_fallback: v.triage_fallback,
    verdict: j.verdict ?? null, root_cause: j.root_cause ?? null, confidence: j.confidence ?? null,
    selected_root_cause: j.selected_root_cause ?? null, severity, relationship, situation, remediation, mechanism_hypotheses: j.mechanism_hypotheses ?? [],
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
