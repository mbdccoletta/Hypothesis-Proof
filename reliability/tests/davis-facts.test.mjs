// Davis facts (workflow-v4/lib.js): analyzer output → deterministic fact, using a real analyzer answer (travelbooker load, 24 Nov).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadLib } from "./load-lib.mjs";
const L = await loadLib(async () => ({ records: [] }));
const real = JSON.parse(readFileSync(new URL("./fixtures/analyzer-load-spike.json", import.meta.url)));
const meta = { label: "Requests to travelbooker", category: "load", entity: "SERVICE-A8D754BAA386FEC2", analyzer: "auto-adaptive", condition: "ABOVE", query: "q" };
test("anomalia real: início às 14:00, base ~995 e pico ~4.917 req/min", () => {
  const [f] = L.factsFromAnalyzer(meta, real, "2026-11-24T12:00:00Z", "2026-11-24T14:10:00Z");
  assert.equal(f.kind, "anomaly"); assert.equal(f.onset, "2026-11-24T14:00:00.000Z");
  assert.ok(f.before > 900 && f.before < 1100, String(f.before)); assert.ok(f.peak > 4800, String(f.peak)); assert.ok(f.ratio > 4);
});
test("alerta fora da janela do problema vira NO ANOMALY", () => {
  const [f] = L.factsFromAnalyzer(meta, real, "2026-11-24T12:00:00Z", "2026-11-24T13:00:00Z");
  assert.equal(f.kind, "no_anomaly");
});
test("texto dos fatos para o agente", () => {
  const fs = L.factsFromAnalyzer(meta, real, "2026-11-24T12:00:00Z", "2026-11-24T14:10:00Z"); fs[0].id = "F1";
  fs.push({ id: "F2", kind: "no_anomaly", category: "dependency", signal: "Dependency p90 latency · dynamodb" });
  const t = L.factsText(fs);
  assert.match(t, /F1 · DAVIS ANOMALY DETECTION · load · Requests to travelbooker · anomaly from 14:00 UTC/); assert.match(t, /F2 · DAVIS ANOMALY DETECTION · dependency · .* · no anomaly/);
});
test("other context signals: user detectors, alerts, Kubernetes events, SLOs", () => {
  const t = L.factsText([
    { id: "F1", kind: "event", source: "user_detector", category: "custom_alert", signal: "Payment errors: high", onset: "2026-11-24T13:50:00Z", count: 3 },
    { id: "F2", kind: "event", source: "davis_alert", category: "slowdown", signal: "Response time degradation", onset: "2026-11-24T13:56:00Z", count: 2 },
    { id: "F3", kind: "event", source: "k8s_event", category: "info", signal: "OOMKilled", onset: "2026-11-24T10:11:00Z", count: 21 },
    { id: "F4", kind: "slo", source: "slo", category: "slo", signal: '"Availability" on ad', during: 0, before: 100, target: 98 },
    { id: "F5", kind: "slo_na", source: "slo", category: "slo", signal: '"Availability" has no value for the affected services' }]);
  assert.match(t, /F1 · USER ANOMALY DETECTOR · .*Payment errors/); assert.match(t, /F2 · DAVIS ALERT/); assert.match(t, /F3 · KUBERNETES EVENT · .*OOMKilled/);
  assert.match(t, /F4 · SLO · .*0% during the problem vs 100% the day before · target 98%/); assert.match(t, /F5 · SLO · .*no value/);
});
test("séries sem alerta viram NO ANOMALY (o analisador não as devolve)", () => {
  const recs = [{ timeframe: { start: "2026-11-24T12:00:00Z" }, interval: "60000000000", dep: "dynamodb", v: [6, 7, 295, 8] }, { timeframe: {}, interval: "60000000000", dep: "s3", v: [null, null] }];
  const q = L.quietFacts({ label: "Dependency p90 latency", category: "dependency", entity: "S" }, recs, new Set());
  assert.equal(q.length, 1); assert.equal(q[0].kind, "no_anomaly"); assert.equal(q[0].signal, "Dependency p90 latency · dynamodb");
});
test("custom alerts, CI/CD deployments matched by name, and SLOs evaluated by the platform", () => {
  const t = L.factsText([
    { id: "F1", kind: "event", source: "custom_alert", category: "custom_alert", signal: "High payment latency", onset: "2026-11-24T13:50:00Z", count: 2 },
    { id: "F2", kind: "change", source: "deploy", category: "deployment", signal: "github-actions deployment: demo-app (demo)", onset: "2026-11-24T08:42:00Z", count: 68, detail: "possibly related: matched by name, not by topology" },
    { id: "F3", kind: "slo_eval", source: "slo", category: "slo", signal: '"K8s cluster CPU efficiency"', during: 42.7, status: "FAILURE", error_budget: -52.3, before: 61, before_status: "FAILURE", target: 95 }]);
  assert.match(t, /F1 · CUSTOM ALERT · .*High payment latency/);
  assert.match(t, /F2 · CI\/CD EVENT · deployment · github-actions deployment: demo-app .* possibly related/);
  assert.match(t, /F3 · SLO · .*42\.7% \(FAILURE, error budget -52\.3\) during the problem vs 61% \(FAILURE\) the day before · target 95%/);
});
