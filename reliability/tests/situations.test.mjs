import { test } from "node:test";
import assert from "node:assert/strict";
import { situations, unitsOf, TYPES } from "../../appengine/ui/app/situations.js";

const H = 36e5, T0 = Date.UTC(2026, 10, 23), TO = T0 + 7 * 24 * H;
let n = 0;
const p = (h, name, entity, extra = {}) => ({ id: `P-${++n}`, t: T0 + h * H, name, entity, ns: "", problem: true, open: false, users: 0, ents: 1, ids: [entity], names: [entity], cat: "ERROR", end: null, ...extra });
const run = (xs, extra = {}) => situations(xs, { from: T0, to: TO, bucket: 3 * H, areaOf: (x) => x.ns || x.entity, ...extra });
const ofType = (s, t) => s.filter((x) => x.type === t);

test("spike: an area above its Davis baseline, with its problems and impact", () => {
  const xs = [p(30, "Slow", "cart", { ns: "shop", users: 50 }), p(31, "Errors", "checkout", { ns: "shop" })];
  const s = ofType(run(xs, { devWins: [{ area: "shop", from: T0 + 30 * H, to: T0 + 33 * H }] }), "spike");
  assert.equal(s.length, 1); assert.equal(s[0].area, "shop"); assert.equal(s[0].units.length, 2);
  assert.ok(s[0].why.includes("above its Davis baseline")); assert.equal(s[0].tpl, "situation");
});

test("spike of resource contention asks about saturation", () => {
  const xs = [p(30, "CPU", "node", { cat: "RESOURCE_CONTENTION" }), p(30.5, "Memory", "node", { cat: "RESOURCE_CONTENTION" })];
  const s = ofType(run(xs, { devWins: [{ area: "node", from: T0 + 30 * H, to: T0 + 33 * H }] }), "spike");
  assert.equal(s[0].tpl, "saturation");
});

test("wide impact: 3+ areas with impactful problems in the same window, or the environment above its baseline", () => {
  const xs = [p(10, "A", "a", { users: 200 }), p(10.5, "B", "b", { ents: 4 }), p(11, "C", "c", { users: 150 })];
  const w = ofType(run(xs), "wide");
  assert.equal(w.length, 1); assert.equal(w[0].title, "3 areas at once"); assert.equal(w[0].tpl, "dependencies");
  const d = ofType(run([p(50, "X", "x")], { totalDev: [{ from: T0 + 50 * H, to: T0 + 53 * H }] }), "wide");
  assert.equal(d.length, 1); assert.ok(d[0].why.includes("environment above its Davis baseline"));
});

test("user impact: 1,000+ users", () => {
  const u = ofType(run([p(70, "Checkout down", "pay", { users: 4899 })]), "users");
  assert.equal(u.length, 1); assert.ok(u[0].why.includes("4,899 users")); assert.equal(u[0].tpl, "users");
});

test("hot spot: 3+ different problems in one area at once, without a Davis deviation", () => {
  const xs = [p(90, "A", "svc", { ns: "ns1" }), p(90.5, "B", "svc", { ns: "ns1" }), p(91, "C", "db", { ns: "ns1" })];
  assert.equal(ofType(run(xs), "hotspot").length, 1);
  assert.equal(ofType(run(xs, { devWins: [{ area: "ns1", from: T0 + 90 * H, to: T0 + 93 * H }] }), "hotspot").length, 0);
});

test("keeps coming back: 5+ times over more than a day, sent as the latest occurrences", () => {
  const xs = Array.from({ length: 8 }, (_, i) => p(i * 6, "Postgres down", "db"));
  const r = ofType(run(xs), "recurring")[0];
  assert.ok(r); assert.equal(r.units.length, 5); assert.equal(r.more, 3);
  assert.equal(r.units[0].latest.t, T0 + 42 * H); assert.ok(r.why.includes("8 times")); assert.ok(r.why.includes("about every 6 h"));
  assert.equal(r.tpl, "recurring");
});

test("new: first seen in the last 24 h only", () => {
  const xs = [p(10, "Old", "a"), p(160, "Old", "a"), p(150, "Fresh", "b")];
  const s = ofType(run(xs), "new");
  assert.equal(s.length, 1); assert.deepEqual(s[0].units.map((u) => u.name), ["Fresh"]); assert.equal(s[0].tpl, "changes");
});

test("still open: open for more than a day", () => {
  const s = ofType(run([p(20, "Disk full", "h", { open: true }), p(160, "Blip", "h2", { open: true })]), "open");
  assert.equal(s.length, 1); assert.deepEqual(s[0].units.map((u) => u.name), ["Disk full"]);
});

test("every type can show: the best one of each type comes first, numbered by score", () => {
  const xs = [
    p(30, "Slow", "cart", { ns: "shop" }),
    p(10, "A", "a", { users: 200 }), p(10.5, "B", "b", { ents: 4 }), p(11, "C", "c", { users: 150 }),
    p(70, "Checkout down", "pay", { users: 4899 }),
    p(90, "H1", "svc", { ns: "ns1" }), p(90.5, "H2", "svc", { ns: "ns1" }), p(91, "H3", "db", { ns: "ns1" }),
    ...Array.from({ length: 6 }, (_, i) => p(i * 6 + 1, "Postgres down", "db2")),
    p(150, "Fresh", "z"), p(20, "Disk full", "h", { open: true }), p(60, "Pipeline failure", "data", { sev: 1 }),
  ];
  const s = run(xs, { devWins: [{ area: "shop", from: T0 + 30 * H, to: T0 + 33 * H }], maxSits: 30 });
  const got = new Set(s.map((x) => x.type));
  for (const t of ["wide", "spike", "users", "hotspot", "recurring", "new", "open", "critical"]) assert.ok(got.has(t), t);
  assert.deepEqual(s.map((x) => x.n), s.map((_, i) => i + 1));
  for (let i = 1; i < s.length; i++) assert.ok(s[i - 1].score >= s[i].score);
});

test("a lone low-impact problem is not a situation", () => {
  assert.equal(run([p(5, "Blip", "host-1")]).length, 0);
});

test("unitsOf groups by name and entity and keeps the latest occurrence", () => {
  const us = unitsOf([p(1, "A", "x"), p(5, "A", "x"), p(2, "B", "x")]);
  assert.equal(us.length, 2); assert.equal(us.find((u) => u.name === "A").latest.t, T0 + 5 * H);
});

test("critical, no answer: severity 1 or 2 without an SRE Agent answer, open first", () => {
  const a = p(100, "Pipeline failure", "data", { sev: 1, open: true }), b = p(120, "Payment errors", "pay", { sev: 2 }), c = p(130, "Answered one", "x", { sev: 1 }), d = p(140, "Minor", "y", { sev: 3 });
  const s = ofType(run([a, b, c, d], { answered: new Set([c.id]) }), "critical");
  assert.equal(s.length, 1); assert.deepEqual(s[0].units.map((u) => u.name), ["Pipeline failure", "Payment errors"]);
  assert.ok(s[0].why.includes("1 critical"));
});

const D = 24 * H;
test("outage: availability problems", () => {
  const s = ofType(run([p(40, "Service unavailable", "api", { cat: "AVAILABILITY" })]), "outage");
  assert.equal(s.length, 1); assert.equal(s[0].tpl, "dependencies");
});

test("SLO hit: an SLO event sends the problems of its area around it", () => {
  const slo = { ...p(50, "Checkout availability", "shop-svc", { ns: "shop" }), problem: false, cat: "SLO" };
  const s = ofType(run([slo, p(50.5, "Errors", "cart", { ns: "shop" }), p(51, "Other", "x", { ns: "other" })]), "slo");
  assert.equal(s.length, 1); assert.deepEqual(s[0].units.map((u) => u.name), ["Errors"]); assert.equal(s[0].title, "Checkout availability");
});

test("spreading: different areas sharing an affected entity in the same window", () => {
  const s = ofType(run([p(60, "A", "a", { ns: "n1", ids: ["SERVICE-1", "HOST-9"] }), p(60.5, "B", "b", { ns: "n2", ids: ["HOST-9"] })]), "spreading");
  assert.equal(s.length, 1); assert.ok(s[0].title.startsWith("2 areas"));
});

test("shared entity: one entity in 3+ different problems over the period", () => {
  const xs = [p(10, "A", "a", { ids: ["DB-1"], names: ["orders-db"] }), p(60, "B", "b", { ids: ["DB-1"], names: ["orders-db"] }), p(120, "C", "c", { ids: ["DB-1"], names: ["orders-db"] })];
  const s = ofType(run(xs), "shared"); assert.equal(s.length, 1); assert.equal(s[0].title, "orders-db"); assert.equal(s[0].units.length, 3);
});

test("flapping: 3+ short openings within 6 h", () => {
  const f = (h) => p(h, "Health check", "lb", { end: T0 + h * H + 5 * 6e4 });
  const s = ofType(run([f(80), f(81), f(83), p(90, "Long", "lb2", { end: T0 + 95 * H })]), "flapping");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].startsWith("3 times")); assert.equal(s[0].tpl, "recurring");
});

test("same time every day: around the same hour on 3+ days", () => {
  const s = ofType(run([2, 3, 4, 5].map((d) => p(d * 24 + 2, "Backup slow", "db", { end: T0 + (d * 24 + 3) * H }))), "daily");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].includes("around 02:00")); assert.equal(s[0].tpl, "changes");
  assert.equal(ofType(run([10, 40, 70, 100].map((h) => p(h, "Random", "x"))), "daily").length, 0);
});

test("getting worse: twice as many problems late in the period", () => {
  const xs = [p(5, "A", "s1", { ns: "ns" }), ...[120, 125, 130, 140, 150].map((h, i) => p(h, `L${i}`, `e${i}`, { ns: "ns" }))];
  const s = ofType(run(xs), "worse"); assert.equal(s.length, 1); assert.equal(s[0].area, "ns");
});

test("resource pressure: 3+ resource contention problems in one area", () => {
  const xs = [10, 60, 110].map((h, i) => p(h, `CPU ${i}`, "node-1", { ns: "k8s", cat: "RESOURCE_CONTENTION" }));
  const s = ofType(run(xs), "pressure"); assert.equal(s.length, 1); assert.equal(s[0].tpl, "saturation");
});

test("slow to resolve: 3x the usual time for the category, and over an hour", () => {
  const q = (h, d, name) => p(h, name, name, { end: T0 + (h + d) * H });
  const s = ofType(run([q(10, 0.2, "a"), q(20, 0.3, "b"), q(30, 0.25, "c"), q(40, 6, "d")]), "slowfix");
  assert.equal(s.length, 1); assert.deepEqual(s[0].units.map((u) => u.name), ["d"]);
});

test("back after an answer: occurrences after the SRE Agent answered", () => {
  const a = p(20, "Queue full", "mq"), b = p(100, "Queue full", "mq");
  const s = ofType(run([a, b], { answers: [{ ids: [a.id], at: T0 + 30 * H }] }), "returned");
  assert.equal(s.length, 1); assert.equal(s[0].units[0].latest.id, b.id);
  assert.equal(ofType(run([a, b], { answers: [{ ids: [a.id], at: T0 + 120 * H }] }), "returned").length, 0);
});

// anomalies outside problems: Davis warnings, network failures and vulnerabilities are situations too
const ev = (h, name, entity, cat, extra = {}) => ({ id: `E-${++n}`, t: T0 + h * H, name, entity, ns: "", problem: false, open: false, users: 0, ents: 1, ids: [entity], names: [entity], cat, end: null, n: 1, ...extra });

test("below the radar: repeated Davis warnings that never opened a problem", () => {
  const s = ofType(run([ev(10, "Process restart", "worker", "WARNING", { n: 30 })]), "radar");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].startsWith("30 warnings"));
  assert.equal(ofType(run([ev(10, "Process restart", "worker", "WARNING", { n: 3 })]), "radar").length, 0);
});

test("resource pressure counts resource warnings without a problem", () => {
  const s = ofType(run([ev(10, "Memory usage close to limits", "cart", "WARNING", { n: 4 })]), "pressure");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].includes("resource warnings"));
});

test("network: DNS and connection failures outside problems", () => {
  const s = ofType(run([ev(10, "dns test to coredns:* over udp failed after 2 attempts", "node-1", "NETWORK")]), "network");
  assert.equal(s.length, 1); assert.equal(s[0].tpl, "dependencies");
});

test("security exposure: only exposed, new, or where problems happen", () => {
  const v = (id, extra) => ev(0, `${id} · CVE`, "frontend", "SECURITY", { id, sev: 1, score: 9.4, ...extra });
  assert.equal(ofType(run([v("S-1", {})]), "security").length, 0);
  assert.equal(ofType(run([v("S-2", { exposed: true })]), "security").length, 1);
  assert.equal(ofType(run([v("S-3", {}), p(20, "Errors", "frontend", { users: 600 })]), "security").length, 1);
});

test("users: the largest single problem, never a sum that counts the same users once per problem", () => {
  const xs = [p(40, "Slow", "frontend", { users: 3800 }), p(60, "Errors", "frontend", { users: 2191 }), p(80, "Timeout", "frontend", { users: 1588 })];
  const s = run(xs).filter((x) => x.users);
  assert.ok(s.length > 0);
  for (const x of s) assert.ok(x.users <= 3800, `${x.type} shows ${x.users} users`);
});

test("still open: counts problems open now even when they started before the period", () => {
  const xs = [p(-200, "Old outage", "a", { open: true }), p(-100, "Older errors", "b", { open: true }), p(10, "New errors", "c", { open: true })];
  const o = ofType(run(xs, { olderOpen: xs.filter((x) => x.t < T0) }), "open");
  assert.equal(o.length, 1); assert.equal(o[0].title, "3 problems open for more than a day");
});

test("load surge: Davis unexpected high load that opened no problem", () => {
  const s = ofType(run([ev(10, "Unexpected high service load", "checkout", "LOAD")]), "load");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].includes("unexpected high load"));
});

test("below the radar: a Davis error left outside a problem always counts", () => {
  assert.equal(ofType(run([ev(10, "Failure rate increase", "cart", "WARNING", { orphan: true })]), "radar").length, 1);
  assert.equal(ofType(run([ev(10, "Some warning", "cart", "WARNING")]), "radar").length, 0);
});

test("synthetic failing: a monitor failing 3+ times with no problem", () => {
  const s = ofType(run([ev(10, "Synthetic monitor failing · wait for next step element timeout", "astroshop home", "SYNTHETIC", { n: 165, ents: 40, end: T0 + 100 * H })]), "synthetic");
  assert.equal(s.length, 1); assert.ok(s[0].why[0].includes("165 failed runs from 40 locations"));
  assert.equal(ofType(run([ev(10, "Synthetic monitor failing · x", "m", "SYNTHETIC", { n: 2 })]), "synthetic").length, 0);
});

test("monitoring gap: ActiveGates offline", () => {
  const s = ofType(run([ev(10, "Environment ActiveGate is offline", "ACTIVEGATE-1", "GAP"), ev(12, "Environment ActiveGate is offline", "ACTIVEGATE-2", "GAP")]), "gap");
  assert.equal(s.length, 1); assert.equal(s[0].title, "2 ActiveGates offline or unsupported");
});

test("after a change: problems within an hour after a deployment in the same area", () => {
  const dep = ev(20, "Deployment of demo-app · 763375c6", "demo-app", "CHANGE", { ns: "rollback-demo" });
  const s = ofType(run([dep, p(20.5, "Failure rate increase", "demo-app", { ns: "rollback-demo" }), p(25, "Late", "demo-app", { ns: "rollback-demo" })]), "change");
  assert.equal(s.length, 1); assert.equal(s[0].units.length, 1); assert.ok(s[0].why[0].includes("within 1 h after Deployment of demo-app"));
  assert.equal(ofType(run([dep, p(20.5, "Errors", "other", { ns: "shop" })]), "change").length, 0);
});

test("after a change: warnings right after a deployment count when no problem opened", () => {
  const dep = ev(20, "Deployment of demo-app · 763375c6", "demo-app", "CHANGE", { ns: "rollback-demo" });
  const s = ofType(run([dep, ev(20.3, "Readiness probe failed", "demo-app", "WARNING", { ns: "rollback-demo", n: 40 })]), "change");
  assert.equal(s.length, 1); assert.ok(s[0].title.includes("signals after a deployment")); assert.ok(s[0].why[0].includes("40 warnings within 1 h"));
});

test("after a change replaces the card about the same problems even when the list is full", () => {
  const dep = ev(20, "Deployment of demo-app · 1", "demo-app", "CHANGE", { ns: "rollback-demo" });
  const reps = Array.from({ length: 8 }, (_, i) => p(20.2 + i * 5, "Failure rate increase", "demo-app", { ns: "rollback-demo" }));
  const s = run([dep, ...reps], { maxSits: 1 });
  assert.equal(s.filter((x) => !x.extra)[0].type, "change");
});

test("heading to a limit: Davis forecast reaching the limit within 7 days", () => {
  const x = ev(150, "Memory heading to 100% of its limit", "payment", "LIMIT", { ns: "otel-demo", now: 82.5, limit: 100, unit: "% of its limit", eta: TO + 30 * H });
  const s = ofType(run([x]), "limit");
  assert.equal(s.length, 1); assert.equal(s[0].why[0], "Memory at 82.5% of its limit now"); assert.equal(s[0].why[1], "Davis forecasts 100% of its limit in about 30 h");
});

test("kubernetes: OOMKilled and CPU scheduling failures are resource pressure, CrashLoop back-off is below the radar", () => {
  assert.equal(ofType(run([ev(10, "OOMKilled", "payment", "WARNING", { ns: "otel-demo", n: 40 })]), "pressure").length, 1);
  const r = ofType(run([ev(10, "Back-off restarting failed container ad in pod *", "ad", "WARNING", { ns: "otel-demo", n: 30 }), ev(11, "0/5 nodes are available: 5 Insufficient cpu.", "ad", "WARNING", { ns: "otel-demo", n: 12 })]), "radar");
  assert.equal(r.length, 1); assert.ok(r[0].why[0].includes("30 warnings")); // back-off: below the radar
  // "Insufficient cpu" is a capacity problem: resource pressure
  assert.equal(ofType(run([ev(11, "0/5 nodes are available: 5 Insufficient cpu.", "ad", "WARNING", { ns: "otel-demo", n: 12 })]), "pressure").length, 1);
});

test("misconfiguration: Security Posture rules failing, critical first", () => {
  const a = ev(150, "12 failing rules (CIS)", "kube-system", "POSTURE", { ns: "kube-system", rules: 4, objects: 79, crit: 2, top: "Kubernetes must limit Secret access" });
  const b = ev(150, "2 failing rules (CIS)", "otel-demo", "POSTURE", { ns: "otel-demo", rules: 2, objects: 98, crit: 0, top: "Prefer secrets as files" });
  const s = ofType(run([b, a]), "posture");
  assert.equal(s.length, 2); assert.equal(s[0].area, "kube-system");
  assert.equal(s[0].why[0], "4 critical or high rules failing on 79 objects · 2 critical");
});
