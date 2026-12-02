// Problem ranking (appengine/ui/app/problems/rank.js): deterministic, explained, grouped.
import test from "node:test";
import assert from "node:assert/strict";
import { rankProblems, suggestEngine, explainScore } from "../../appengine/ui/app/problems/rank.js";
const NOW = Date.parse("2026-11-25T12:00:00Z");
const p = (id, o = {}) => ({ id, name: "Failure rate increase", category: "ERROR", status: "CLOSED", start: "2026-11-25T10:00:00Z", end: "2026-11-25T10:10:00Z", users: null, affected: ["SERVICE-1"], rootCause: null, rootCauseName: null, ...o });
test("repetições do mesmo problema viram um grupo com contagem", () => {
  const g = rankProblems([p("P-1"), p("P-2", { start: "2026-11-25T11:00:00Z" }), p("P-3", { affected: ["SERVICE-2"] })], NOW);
  assert.equal(g.length, 2); const big = g.find((x) => x.count === 2); assert.equal(big.latest.id, "P-2");
});
test("mais usuários, disponibilidade e problema aberto pesam mais", () => {
  const g = rankProblems([p("A", { users: 5000, affected: ["S-1"] }), p("B", { affected: ["S-2"] }), p("C", { category: "AVAILABILITY", affected: ["S-9"] }), p("D", { status: "ACTIVE", affected: ["S-8"] })], NOW);
  const r = Object.fromEntries(g.map((x) => [x.latest.id, x.score]));
  assert.ok(r.A > r.B && r.C > r.B && r.D > r.B);
});
test("nível = severidade do Dynatrace (event.severity) da ocorrência mostrada; vazio vira Not set; ordem por severidade", () => {
  const g = rankProblems([p("A", { affected: ["S-1"], users: 9000 }), p("B", { affected: ["S-2"], sev: 3 }), p("C", { affected: ["S-3"], sev: 1 }),
    p("D1", { affected: ["S-4"], sev: 2, start: "2026-11-25T08:00:00Z" }), p("D2", { affected: ["S-4"], start: "2026-11-25T11:00:00Z" })], NOW);
  const lv = Object.fromEntries(g.map((x) => [x.latest.id, x.level]));
  assert.equal(lv.C, "Critical"); assert.equal(lv.B, "Minor"); assert.equal(lv.A, "Not set");
  assert.equal(lv.D2, "Not set"); // a severidade de uma repetição antiga não passa para a ocorrência mostrada
  assert.deepEqual(g.slice(0, 2).map((x) => x.latest.id), ["C", "B"]);
});
test("Assist só quando o Davis já apontou a causa em poucas entidades", () => {
  assert.equal(suggestEngine(p("X", { rootCause: "SERVICE-1", rootCauseName: "ad" }), 1).engine, "Assist");
  assert.equal(suggestEngine(p("X", { rootCause: "SERVICE-1" }), 5).engine, "SRE Agent");
  assert.equal(suggestEngine(p("X"), 1).engine, "SRE Agent");
});
test("a conta exibida reproduz a pontuação", () => {
  const g = rankProblems([p("A", { users: 300 })], NOW)[0];
  const product = explainScore(g).split("=")[0].split("×").map((t) => parseFloat(t)).reduce((a, b) => a * b, 1);
  assert.ok(Math.abs(product - g.score) / g.score < 0.01);
});
