// The investigation workflow the app creates in any environment.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const W = JSON.parse(readFileSync(new URL("../../appengine/ui/app/workflow/investigation-workflow.json", import.meta.url)));
const V = readFileSync(new URL("../../appengine/ui/app/workflow/version.ts", import.meta.url), "utf8").match(/WORKFLOW_VERSION = "([\d.]+)"/)[1];
const built = (n) => readFileSync(new URL(`../../workflow-v4/built-${n}.js`, import.meta.url), "utf8");
test("descrição carrega o marcador e a versão que o app procura", () => assert.ok(W.description.includes(`[reasoning-canvas-workflow v${V}]`)));
test("sem valores da bwm98081 nem ids de workflows antigos", () => { const s = JSON.stringify(W); for (const x of ["bwm98081", "57ea2467", "75af2860", "35b8da82", "b281d29e"]) assert.ok(!s.includes(x), x); });
test("toda predecessora existe e o grafo começa em get_problem e termina em assemble", () => {
  const T = W.tasks; for (const [k, t] of Object.entries(T)) for (const p of t.predecessors || []) assert.ok(T[p], `${k} → ${p}`);
  assert.deepEqual(T.get_problem.predecessors, []); assert.ok(!Object.values(T).some((t) => (t.predecessors || []).includes("assemble")));
});
test("scripts iguais aos do verificador atual", () => {
  for (const k of ["verify_all", "parse_triage", "find_failed", "find_weak", "verify_final", "context_signals", "chosen"]) assert.equal(W.tasks[k].input.script, built(k), k);
  assert.equal(W.tasks.assemble.input.script, built("assemble43"));
});
test("prompts do agente e adjudicação de reserva presentes", () => {
  for (const k of ["triage", "test_h", "test_h2", "test_h3", "adjudicate", "adjudicate2"]) assert.ok(W.tasks[k].input.prompt.length > 200, k);
  assert.equal(W.tasks.adjudicate2.conditions.states.adjudicate, "NOK");
});
