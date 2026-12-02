import { test } from "node:test";
import assert from "node:assert/strict";
import { blastRadius, spreading, recurring, linked, openImpact } from "../../appengine/ui/app/lenses.js";

const H = 36e5, T0 = Date.UTC(2026, 10, 20);
let n = 0;
const P = (o) => ({ id: `P-${++n}`, cat: "ERROR", name: "Failure rate increase", t: T0, end: T0 + H / 2, open: false, ns: null, entity: "svc", problem: true, users: 0, ents: 1, sev: null, impact: [], ids: ["SERVICE-1"], names: ["svc"], ...o });

test("blast radius ranks users, entities and duration together", () => {
  const big = P({ name: "Checkout down", users: 1600, ents: 3, ids: ["A", "B", "C"], end: T0 + 5 * H });
  const small = P({ name: "Tiny", users: 1 });
  const r = blastRadius([small, big, P({ name: "Zero", end: T0 + 60000 })], T0 + 10 * H);
  assert.equal(r[0].title, "Checkout down"); assert.match(r[0].why, /1,600 users · 3 entities · up to 5 h/);
  assert.ok(!r.some((g) => g.title === "Zero"));
});
test("spreading needs the second half to at least double and reach 3 entities", () => {
  const xs = [P({ t: T0, ids: ["A"] }), P({ t: T0 + 4 * H, ids: ["A", "B"] }), P({ t: T0 + 5 * H, ids: ["C", "D"] })];
  const r = spreading(xs, T0, T0 + 6 * H, (x) => "ns1");
  assert.equal(r.length, 1); assert.match(r[0].why, /1 → 4 entities/);
  assert.equal(spreading([P({ t: T0, ids: ["A", "B"] }), P({ t: T0 + 4 * H, ids: ["A", "B", "C"] })], T0, T0 + 6 * H, () => "x").length, 0);
});
test("recurring groups the same problem on the same entity, 3 times or more", () => {
  const xs = [0, 2, 4, 6].map((h) => P({ t: T0 + h * H })).concat([P({ name: "Other" })]);
  const r = recurring(xs); assert.equal(r.length, 1); assert.match(r[0].why, /^4× · about every 2 h/);
});
test("linked finds different problems on one entity within an hour", () => {
  const xs = [P({ name: "Error rate", t: T0 }), P({ name: "Slowdown", t: T0 + 20 * 6e4 }), P({ name: "Error rate", t: T0 + 5 * H })];
  const r = linked(xs); assert.equal(r.length, 1); assert.match(r[0].why, /2 different problems together on svc · within 20 min/); assert.equal(r[0].title, "Error rate + Slowdown");
});
test("open impact keeps open problems that hurt users or several entities", () => {
  const r = openImpact([P({ open: true, users: 10 }), P({ open: true, name: "quiet" }), P({ users: 99 })], T0 + 2 * H);
  assert.equal(r.length, 1); assert.match(r[0].why, /open for 2 h · 10 users/);
});
