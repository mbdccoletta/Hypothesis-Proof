// Etapa de reparo (find_weak) sobre execuções reais re-verificadas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
async function findWeak(run) {
  let src = readFileSync(join(here, "../../workflow-v4/built-find_weak.js"), "utf8").replace(/^import .*$/gm, "");
  src = "const executionsClient = globalThis.__EXC; const queryExecutionClient = null;\n" + src;
  globalThis.__EXC = { getTaskExecution: async ({ id }) => ({ state: "SUCCESS", result: id === "verify_all" ? run : { hypotheses: run.hypotheses.map((h) => ({ id: h.id, test_plan: "x" })) } }) };
  const f = join(here, `.fw-${Math.random().toString(36).slice(2)}.mjs`); writeFileSync(f, src);
  return (await import(pathToFileURL(f).href)).default({ execution_id: "x" });
}
const R = (n) => { const f = join(here, `../runs/${n}.v42.json`); return existsSync(f) ? JSON.parse(readFileSync(f)) : null; };

test("reabre o limite de CPU descartado com métrica inexistente (P-26114738 · ab8c9c58)", async (t) => {
  const run = R("P-26114738-ab8c9c58"); if (!run) return t.skip("sem execução");
  const out = await findWeak(run); const h1 = out.retest.find((r) => /CPU/i.test(r.title) && /limit/i.test(r.title));
  assert.ok(h1, JSON.stringify(out.retest.map((r) => r.title))); assert.match(h1.feedback, /does not exist/);
});

test("reabre o limite de CPU na execução que errou (P-26114738 · e5c267c4)", async (t) => {
  const run = R("P-26114738-e5c267c4"); if (!run) return t.skip("sem execução");
  const out = await findWeak(run); assert.ok(out.retest.some((r) => /CPU|throttl/i.test(r.title)), JSON.stringify(out.retest.map((r) => r.title)));
});

test("não reabre nada além de 3 hipóteses e não reabre a escolhida", async () => {
  for (const n of ["P-26115827-1832457e", "P-26114738-ece34868", "P-26115935-845f5388"]) { const run = R(n); if (!run) continue;
    const out = await findWeak(run); assert.ok(out.retest.length <= 3);
    assert.ok(!out.retest.some((r) => r.id === run.selected_root_cause?.hypothesis), n); }
});
