// Testes do verificador do workflow (workflow-v4/lib.js), sem rede: as consultas são simuladas.
import test from "node:test";
import assert from "node:assert/strict";
import { loadLib } from "./load-lib.mjs";

let RESULT = { records: [] };
const L = await loadLib(async () => (RESULT instanceof Error ? (() => { throw RESULT; })() : RESULT));

const T0 = "2026-11-24T10:00:00.000000000Z";
const ts = (arr, field = "v", start = T0, intervalNs = 60e9) => [{ timeframe: { start, end: "2026-11-24T11:00:00Z" }, interval: String(intervalNs), [field]: arr }];
const iso = (m) => new Date(Date.parse("2026-11-24T10:00:00Z") + m * 60000).toISOString();

test("threshold: limite exato com >= passa; um abaixo falha", () => {
  const rec = ts([1, null, 314.6, 2]);
  assert.equal(L.evaluate({ kind: "threshold", field: "v", aggregate: "max", operator: ">=", value: 314.6 }, rec).result, "PASS");
  assert.equal(L.evaluate({ kind: "threshold", field: "v", aggregate: "max", operator: ">=", value: 314.7 }, rec).result, "FAIL");
});

test("threshold em campo escalar por linha", () => {
  const rec = [{ timestamp: iso(1), n: 3 }, { timestamp: iso(2), n: 9 }];
  assert.equal(L.evaluate({ kind: "threshold", field: "n", aggregate: "sum", operator: "==", value: 12 }, rec).result, "PASS");
});

test("ratio usa as janelas antes/depois sobre o eixo de tempo da série (intervalo em ns)", () => {
  const a = Array.from({ length: 60 }, (_, i) => (i < 30 ? 10 : 50));
  const c = { kind: "ratio", field: "v", aggregate: "avg", operator: ">", value: 4, before: { from: iso(0), to: iso(29) }, after: { from: iso(30), to: iso(59) } };
  const r = L.evaluate(c, ts(a));
  assert.equal(r.result, "PASS"); assert.equal(r.measured, 5);
});

test("ratio com janela sem pontos não é avaliável (não vira FAIL)", () => {
  const c = { kind: "ratio", field: "v", aggregate: "avg", operator: ">", value: 2, before: { from: "2026-11-23T00:00:00Z", to: "2026-11-23T01:00:00Z" }, after: { from: iso(0), to: iso(10) } };
  assert.equal(L.evaluate(c, ts([1, 2, 3])).result, "NOT_EVALUABLE");
});

test("ratio com 'antes' igual a zero não pode virar prova automática", () => {
  const a = Array.from({ length: 10 }, (_, i) => (i < 5 ? 0 : 1));
  const c = { kind: "ratio", field: "v", aggregate: "max", operator: ">", value: 10, before: { from: iso(0), to: iso(4) }, after: { from: iso(5), to: iso(9) } };
  assert.equal(L.evaluate(c, ts(a)).result, "NOT_EVALUABLE", "divisão por zero deve ser declarada, não aprovada");
});

test("série sem intervalo: ratio não avaliável, threshold ainda avalia", () => {
  const rec = [{ timeframe: { start: T0 }, v: [1, 2, 3] }];
  assert.equal(L.evaluate({ kind: "threshold", field: "v", aggregate: "max", operator: ">", value: 2 }, rec).result, "PASS");
  assert.equal(L.evaluate({ kind: "ratio", field: "v", aggregate: "avg", operator: ">", value: 1, before: { from: iso(0), to: iso(1) }, after: { from: iso(1), to: iso(2) } }, rec).result, "NOT_EVALUABLE");
});

test("exists / absent", () => {
  assert.equal(L.evaluate({ kind: "exists", value: 2 }, [{}, {}]).result, "PASS");
  assert.equal(L.evaluate({ kind: "exists", value: 3 }, [{}, {}]).result, "FAIL");
  assert.equal(L.evaluate({ kind: "absent" }, []).result, "PASS");
  assert.equal(L.evaluate({ kind: "absent" }, [{}]).result, "FAIL");
});

test("campo errado, operador inválido e critério ausente são 'não avaliável'", () => {
  assert.equal(L.evaluate({ kind: "threshold", field: "x", aggregate: "max", operator: ">", value: 1 }, ts([1])).result, "NOT_EVALUABLE");
  assert.equal(L.evaluate({ kind: "threshold", field: "v", aggregate: "max", operator: "=>", value: 1 }, ts([1])).result, "NOT_EVALUABLE");
  assert.equal(L.evaluate(null, ts([1])).result, "NOT_EVALUABLE");
});

test("cobertura da janela: consulta fora da janela da afirmação", () => {
  const dql = `timeseries m=avg(x), from:"2026-11-23T10:00:00Z", to:"2026-11-23T11:00:00Z"`;
  assert.equal(L.coverage(dql, { from: "2026-11-24T10:00:00Z", to: "2026-11-24T11:00:00Z" }), 0);
  assert.equal(L.coverage(dql.replaceAll("23T", "24T"), { from: "2026-11-24T10:00:00Z", to: "2026-11-24T11:00:00Z" }), 1);
  assert.equal(L.coverage("fetch logs, from:now()-2h", { from: "2026-11-24T10:00:00Z", to: "2026-11-24T11:00:00Z" }), null);
});

test("extractJson prefere o bloco ```json e não quebra com chaves na prosa", () => {
  const t = 'Analisei {o pod} e concluí.\n```json\n{"status":"confirmed","claims":[]}\n```\nfim {x}';
  assert.deepEqual(L.extractJson(t), { status: "confirmed", claims: [] });
  assert.equal(L.extractJson("The maximum number of steps has been reached"), null);
});

const claim = (o = {}) => ({ id: "C1", title: "t", verdict: "confirmed", evidence_dql: `fetch events, from:"${iso(0)}", to:"${iso(60)}"`, timeframe: { from: iso(0), to: iso(60) }, criterion: { kind: "exists", value: 1 }, ...o });

test("verifyClaim: veredito do agente contra o próprio critério", async () => {
  RESULT = { records: [] };
  const v = await L.verifyClaim(claim());
  assert.equal(v.verification.state, "EMPTY");
  assert.equal(v.checks.find((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION").result, "FAIL");
  const r = await L.verifyClaim(claim({ verdict: "refuted" }));
  assert.equal(r.checks.find((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION").result, "PASS");
});

test("verifyClaim: evidência com saída de IA é marcada", async () => {
  RESULT = { records: [{ "event.name": "Dynatrace Intelligence root cause" }] };
  const v = await L.verifyClaim(claim());
  assert.equal(v.checks.find((k) => k.rule === "AI_OUTPUT_IN_EVIDENCE")?.result, "FAIL");
});

test("verifyClaim: causa depois do efeito", async () => {
  RESULT = { records: [{}] };
  const v = await L.verifyClaim(claim({ cause_time: iso(10), effect_onset: iso(5) }));
  assert.equal(v.checks.find((k) => k.rule === "CAUSE_BEFORE_EFFECT").result, "FAIL");
});

test("verifyClaim: só aceita consulta de leitura; comentário inicial não deveria rejeitar", async () => {
  RESULT = { records: [{}] };
  assert.equal((await L.verifyClaim(claim({ evidence_dql: "delete from logs" }))).verification.state, "REJECTED");
  assert.equal((await L.verifyClaim(claim({ evidence_dql: `// memória do ad\nfetch events, from:"${iso(0)}", to:"${iso(60)}"` }))).verification.state, "EXECUTED");
});

test("verifyClaim: falha da consulta fica registrada como falha, não como 0 linhas", async () => {
  RESULT = new Error("PARSE_ERROR: unknown field");
  const v = await L.verifyClaim(claim());
  assert.equal(v.verification.state, "QUERY_FAILED");
  assert.equal(v.verification.rows, undefined);
});

test("determinismo: mesma entrada, mesmo hash", async () => {
  RESULT = { records: [{ a: 1 }, { a: 2 }] };
  const a = await L.verifyClaim(claim()), b = await L.verifyClaim(claim());
  assert.equal(a.verification.sha256, b.verification.sha256);
});

test("verifyClaim: DQL com aspas simples é corrigida pela plataforma e marcada", async () => {
  const seen = [];
  const L2 = await loadLib(async (q) => { seen.push(q); if (q.includes("'")) throw new Error("PARSE_ERROR_SINGLE_QUOTES"); return { records: [{}] }; });
  const v = await L2.verifyClaim(claim({ evidence_dql: `fetch events, from:"${iso(0)}", to:"${iso(60)}" | filter display_id == 'P-1'` }));
  assert.equal(v.verification.state, "EXECUTED"); assert.ok(v.verification.normalized); assert.match(seen[1], /"P-1"/);
});

test("verifyClaim: consulta sem janela absoluta é sinalizada", async () => {
  RESULT = { records: [{}] };
  const v = await L.verifyClaim(claim({ evidence_dql: "fetch events | filter x == 1" }));
  assert.equal(v.checks.find((k) => k.rule === "DQL_ABSOLUTE_WINDOW")?.result, "FAIL");
});

test("threshold respeita a janela da afirmação quando a consulta é mais larga", () => {
  const a = Array.from({ length: 25 }, (_, i) => (i < 12 ? 10 : 2700));
  const c = { kind: "threshold", field: "v", aggregate: "max", operator: "<", value: 50 };
  assert.equal(L.evaluate(c, ts(a)).result, "FAIL");
  assert.equal(L.evaluate(c, ts(a), { from: iso(0), to: iso(11) }).result, "PASS");
  assert.equal(L.evaluate(c, ts(a), { from: "2026-11-23T00:00:00Z", to: "2026-11-23T01:00:00Z" }).result, "NOT_EVALUABLE");
});

test("verifyClaim: janela que termina no futuro é sinalizada", async () => {
  RESULT = { records: [{}] };
  const fut = new Date(Date.now() + 3600e3).toISOString();
  const v = await L.verifyClaim(claim({ evidence_dql: `fetch events, from:"${iso(0)}", to:"${fut}"` }));
  assert.equal(v.checks.find((k) => k.rule === "DQL_WINDOW_CLOSED")?.result, "FAIL");
  const w = await L.verifyClaim(claim());
  assert.equal(w.checks.find((k) => k.rule === "DQL_WINDOW_CLOSED"), undefined);
});

test("verifyClaim: série vazia de métrica inexistente é marcada", async () => {
  const L3 = await loadLib(async (q) => (/^metrics/.test(q) ? { records: q.includes("cpu_throttled\"") ? [{}] : [] } : { records: [] }));
  const v = await L3.verifyClaim(claim({ verdict: "confirmed", type: "refutation", criterion: { kind: "absent" }, evidence_dql: `timeseries t=sum(dt.kubernetes.container.cpu_throttled_time), from:"${iso(0)}", to:"${iso(60)}"` }));
  assert.deepEqual(v.verification.unknown_metrics, ["dt.kubernetes.container.cpu_throttled_time"]);
  const ok = await L3.verifyClaim(claim({ criterion: { kind: "absent" }, evidence_dql: `timeseries t=sum(dt.kubernetes.container.cpu_throttled), from:"${iso(0)}", to:"${iso(60)}"` }));
  assert.equal(ok.verification.unknown_metrics, undefined);
});

test("controle negativo: critério que também passa 24 h antes é marcado", async () => {
  const L4 = await loadLib(async (q) => ({ records: q.includes("2026-11-23") ? [{ n: 5 }] : [{ n: 5 }] }));
  const v = await L4.verifyClaim(claim({ type: "observation", criterion: { kind: "exists", value: 1 } }));
  assert.equal(v.verification.control?.result, "PASS");
  assert.equal(v.checks.find((k) => k.rule === "SPECIFIC_TO_INCIDENT")?.result, "FAIL");
  const L5 = await loadLib(async (q) => ({ records: q.includes("2026-11-23") ? [] : [{ n: 5 }] }));
  const w = await L5.verifyClaim(claim({ type: "cause", criterion: { kind: "exists", value: 1 } }));
  assert.equal(w.checks.find((k) => k.rule === "SPECIFIC_TO_INCIDENT")?.result, "PASS");
});

test("causa antes do efeito tolera até 2 min (detecção do evento e intervalo da métrica)", async () => {
  RESULT = { records: [{}] };
  const near = await L.verifyClaim(claim({ cause_time: "2026-11-18T23:42:08Z", effect_onset: "2026-11-18T23:41:00Z" }));
  assert.equal(near.checks.find((k) => k.rule === "CAUSE_BEFORE_EFFECT").result, "PASS");
  const far = await L.verifyClaim(claim({ cause_time: "2026-11-18T23:45:00Z", effect_onset: "2026-11-18T23:41:00Z" }));
  assert.equal(far.checks.find((k) => k.rule === "CAUSE_BEFORE_EFFECT").result, "FAIL");
  assert.equal((await L.verifyClaim(claim({ evidence_dql: `metrics | filter metric.key == "dt.x" | limit 1` }))).verification.state, "EXECUTED");
});

test("critério que não testa o que nomeia é 'não avaliável', nunca PASS nem FAIL", () => {
  const r1 = L.evaluate({ kind: "exists", field: "failures", aggregate: "max", operator: ">=", value: 1 }, [{}, {}]);
  assert.equal(r1.result, "NOT_EVALUABLE"); assert.equal(r1.code, "CRITERION_KIND");
  assert.equal(L.evaluate({ kind: "absent", field: "oom", aggregate: "sum", operator: "==", value: 0 }, []).result, "NOT_EVALUABLE");
  assert.equal(L.evaluate({ kind: "exists", field: "x", aggregate: "count", operator: ">=", value: 5 }, [{}, {}, {}, {}, {}]).result, "PASS");
  const w = { from: "2026-01-01T10:00:00Z", to: "2026-01-01T10:10:00Z" };
  assert.equal(L.evaluate({ kind: "ratio", field: "v", aggregate: "avg", operator: ">", value: 2, before: w, after: w }, ts([1, 2])).code, "RATIO_WINDOWS");
  assert.equal(L.evaluate({ kind: "ratio", field: "v", aggregate: "avg", operator: ">", value: 2, after: w }, ts([1, 2])).code, "RATIO_WINDOWS");
});

test("critério que não pode falhar é 'não avaliável'", () => {
  const w1 = { from: "2026-11-24T10:00:00Z", to: "2026-11-24T10:01:00Z" }, w2 = { from: "2026-11-24T10:02:00Z", to: "2026-11-24T10:05:00Z" };
  assert.equal(L.evaluate({ kind: "ratio", field: "v", aggregate: "max", operator: ">", value: 0, before: w1, after: w2 }, ts([1, 2, 3, 4, 5])).code, "CANNOT_FAIL");
  assert.equal(L.evaluate({ kind: "threshold", field: "v", aggregate: "count", operator: ">=", value: 0 }, ts([1])).code, "CANNOT_FAIL");
  assert.notEqual(L.evaluate({ kind: "ratio", field: "v", aggregate: "max", operator: ">", value: 2, before: w1, after: w2 }, ts([1, 2, 3, 4, 5])).code, "CANNOT_FAIL");
});
