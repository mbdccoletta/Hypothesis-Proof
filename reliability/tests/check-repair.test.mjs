// Reparo de checagem: evidência mantida que não pôde ser checada volta ao agente; só a consulta e o campo do critério mudam.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
async function runTask(name, results, records = []) {
  let src = readFileSync(join(here, `../../workflow-v4/built-${name}.js`), "utf8").replace(/^import .*$/gm, "");
  src = "const executionsClient = globalThis.__EXC; const queryExecutionClient = globalThis.__QEC;\n" + src;
  globalThis.__EXC = { getTaskExecution: async ({ id }) => ({ state: "SUCCESS", result: results[id] ?? null }) };
  globalThis.__QEC = { queryExecute: async () => ({ state: "SUCCEEDED", result: { records, metadata: {} } }), queryPoll: async () => { throw new Error("not used"); } };
  const f = join(here, `.cr-${Math.random().toString(36).slice(2)}.mjs`); writeFileSync(f, src);
  try { return await (await import(pathToFileURL(f).href)).default({ execution_id: "x" }); } finally { unlinkSync(f); }
}

test("manda para reparo as 3 provas não checáveis da causa (P-26116003 · 73fbfdff) e nenhuma que passou", async (t) => {
  const f = join(here, "../runs/P-26116003-73fbfdff.json"); if (!existsSync(f)) return t.skip("sem execução");
  const run = JSON.parse(readFileSync(f));
  for (const c of run.claims) { const ent = new Set(); for (const r of c.verification?.sample || []) for (const [k, x] of Object.entries(r)) if (k.startsWith("dt.entity.") && typeof x === "string") ent.add(x); if (ent.size) c.verification.entities = [...ent]; }
  const out = await runTask("find_weak", { verify_all: run, parse_triage: { hypotheses: run.hypotheses.map((h) => ({ id: h.id, test_plan: "x" })) } });
  const titles = out.repair.flatMap((r) => r.claims_text.split("\n").filter((l) => l.startsWith("### ")));
  assert.ok(out.repair_count <= 1 && out.repair.every((r) => r.n <= 6));
  assert.equal(out.repair_count, out.repair.length);
  for (const want of ["Failure rate 41", "Failures stopped at 10:41", "New RS ran 20 min"]) assert.ok(titles.some((t) => t.includes(want)), want + " · " + titles.join(" | "));
  const passed = run.claims.filter((c) => c.verification?.criterion_eval?.result === "PASS").map((c) => c.title);
  assert.ok(!titles.some((t) => passed.some((p) => t.endsWith(" · " + p))), titles.join(" | "));
  assert.match(out.repair.map((r) => r.claims_text).join("\n"), /Filter the query to the entity/);
});

test("verify_final aplica o reparo só na consulta e no campo; afirmação, veredito e critério ficam", async () => {
  const claim = { id: "C1", title: "Failures stopped", type: "observation", statement: "SERVICE-65D3CA16E64D1D0C had 0 failures", verdict: "confirmed",
    evidence_dql: 'timeseries f = sum(dt.service.request.failure_count), from:"2026-01-01T10:00:00Z", to:"2026-01-01T10:05:00Z"', timeframe: { from: "2026-01-01T10:00:00Z", to: "2026-01-01T10:05:00Z" },
    criterion: { kind: "threshold", field: "failures", aggregate: "max", operator: "==", value: 0 } };
  const other = { ...claim, id: "C2", title: "Other evidence", evidence_dql: claim.evidence_dql };
  const j = (o) => ({ text: "```json\n" + JSON.stringify(o) + "\n```" });
  const out = await runTask("verify_final", {
    parse_triage: { hypotheses: [{ id: "H1", title: "FAIL_RATE change" }], symptom_claims: [] },
    test_h: [j({ hypothesis: "H1", status: "confirmed", claims: [claim, other], steps: [] })], find_failed: { failed: [] },
    find_weak: { retest: [], repair: [{ keys: ["H1/C1"] }] },
    test_h4: [j({ repairs: [
      { hypothesis: "H1", id: "C1", evidence_dql: 'timeseries f2 = sum(dt.service.request.failure_count), filter: dt.entity.service == "SERVICE-65D3CA16E64D1D0C", from:"2026-01-01T10:00:00Z", to:"2026-01-01T10:05:00Z"', field: "f2", holds: true, note: "filtered", statement: "changed", verdict: "refuted", value: 99 },
      { hypothesis: "H1", id: "C2", evidence_dql: "fetch logs", field: "x" }] })],
  }, [{ f2: [0, 0, 0] }]);
  const c1 = out.claims.find((c) => c.title === "Failures stopped"), c2 = out.claims.find((c) => c.title === "Other evidence");
  assert.match(c1.evidence_dql, /filter: dt.entity.service/);
  assert.deepEqual(c1.criterion, { ...claim.criterion, field: "f2" });
  assert.equal(c1.statement, claim.statement); assert.equal(c1.verdict, "confirmed");
  assert.equal(c1.repair.original_field, "failures"); assert.equal(c1.repair.original_dql, claim.evidence_dql);
  assert.equal(c1.verification.criterion_eval.result, "PASS");
  assert.equal(c2.evidence_dql, claim.evidence_dql, "a claim not sent to repair must not change"); assert.equal(c2.repair, undefined);
});

test("manda para reparo o resultado vazio de consulta sem janela (P-26116003 · 46fde3ab)", async (t) => {
  const f = join(here, "../runs/P-26116003-46fde3ab.json"); if (!existsSync(f)) return t.skip("sem execução");
  const run = JSON.parse(readFileSync(f));
  const out = await runTask("find_weak", { verify_all: run, parse_triage: { hypotheses: run.hypotheses.map((h) => ({ id: h.id, test_plan: "x" })) } });
  const txt = out.repair.map((r) => r.claims_text).join("\n");
  for (const want of ["FAIL_RATE env var changed in deployment spec", "Error rate 41–52% during problem window", "49 spec changes from 09:32Z", "Error rate spike onset matches"]) assert.ok(txt.includes(want), want);
  assert.match(txt, /no absolute from/);
});
