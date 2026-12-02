// Validates every automatic fix the readiness check proposes against the official settings schema (downloaded with dtctl).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const S = (id) => JSON.parse(readFileSync(new URL(`./schemas/${id.replace(":", "_")}.json`, import.meta.url)));
function check(schema, def, v, path, errs) {
  for (const [k, p] of Object.entries(def.properties || {})) {
    const x = v?.[k];
    if (x == null) { if (!p.nullable && !p.precondition && p.default === undefined && !(p.type === "boolean")) errs.push(`${path}${k}: required`); continue; }
    validate(schema, p, x, `${path}${k}`, errs);
  }
  for (const k of Object.keys(v || {})) if (!(k in (def.properties || {}))) errs.push(`${path}${k}: unknown field`);
}
function validate(schema, p, x, path, errs) {
  const t = p.type;
  if (t && t.$ref && t.$ref.includes("/enums/")) { const e = schema.enums[t.$ref.split("/").pop()]; if (!e.items.some((i) => i.value === x)) errs.push(`${path}: ${x} not in enum`); return; }
  if (t && t.$ref) return check(schema, schema.types[t.$ref.split("/").pop()], x, path + ".", errs);
  if (t === "boolean" && typeof x !== "boolean") errs.push(`${path}: expected boolean`);
  if ((t === "integer" || t === "float") && typeof x !== "number") errs.push(`${path}: expected number`);
  if (t === "integer" && !Number.isInteger(x)) errs.push(`${path}: expected integer`);
  if (t === "text" && typeof x !== "string") errs.push(`${path}: expected text`);
  if ((t === "set" || t === "list") && !Array.isArray(x)) errs.push(`${path}: expected list`);
  if ((t === "set" || t === "list") && Array.isArray(x) && p.items) x.forEach((e, i) => validate(schema, p.items, e, `${path}[${i}]`, errs));
  for (const c of p.constraints || []) if (c.type === "RANGE" && typeof x === "number" && ((c.minimum != null && x < c.minimum) || (c.maximum != null && x > c.maximum))) errs.push(`${path}: ${x} outside ${c.minimum}–${c.maximum}`);
  if (typeof t === "string" && t.startsWith("enum")) {/* enums not used by our fixes */}
}
const F = existsSync(new URL("../readiness-fixture.json", import.meta.url)) ? JSON.parse(readFileSync(new URL("../readiness-fixture.json", import.meta.url))) : {};
const fixes = Object.values(F).flatMap((r) => r.items).map((i) => ({ id: i.id, fix: i.fix })).filter((x) => x.fix?.kind === "auto");
test("há correções automáticas para validar", () => assert.ok(fixes.length > 0));
for (const { id, fix } of fixes) test(`correção válida pelo esquema: ${id}`, () => {
  const schema = S(fix.schemaId); const errs = [];
  check(schema, schema, fix.value, "", errs);
  assert.deepEqual(errs, [], errs.join("; "));
  const scopes = schema.allowedScopes || [];
  assert.ok(scopes.includes(fix.scope) || scopes.some((s) => fix.scope.startsWith(s + "-")), `escopo ${fix.scope} fora de ${scopes}`);
});

test("o validador reprova valores fora do esquema", () => {
  const svc = fixes.find((f) => f.fix.schemaId === "builtin:anomaly-detection.services");
  const det = fixes.find((f) => f.fix.schemaId === "builtin:davis.anomaly-detectors");
  const bad1 = structuredClone(svc.fix.value); bad1.loadSpikes.loadSpikePercent = 5000;
  const e1 = []; const s1 = S(svc.fix.schemaId); check(s1, s1, bad1, "", e1); assert.ok(e1.some((e) => /outside/.test(e)), e1.join(";"));
  const bad2 = structuredClone(det.fix.value); delete bad2.executionSettings;
  const e2 = []; const s2 = S(det.fix.schemaId); check(s2, s2, bad2, "", e2); assert.ok(e2.some((e) => /executionSettings: required/.test(e)), e2.join(";"));
});
