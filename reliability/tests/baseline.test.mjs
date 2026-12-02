import { test } from "node:test";
import assert from "node:assert/strict";
import { WEEK, bucketFor, bandAt, classify, countBy, profile, runs, floorTo } from "../../appengine/ui/app/baseline.js";

const H3 = 3 * 36e5, T = floorTo(Date.UTC(2026, 10, 25, 12), WEEK) + 5 * H3;
const weeksOf = (...ts) => new Set(ts.map((t) => floorTo(t, WEEK)));

test("bucket sizes divide a week", () => { for (const d of [1, 3, 7, 20, 60]) assert.equal(WEEK % bucketFor(d * 864e5), 0); });
test("band from the same slot of earlier weeks", () => {
  const c = countBy([T - WEEK, T - WEEK, T - 2 * WEEK, T - 3 * WEEK, T - 3 * WEEK, T - 3 * WEEK], H3);
  assert.deepEqual(bandAt(c, T, weeksOf(T - WEEK, T - 2 * WEEK, T - 3 * WEEK)), { expected: 2, low: 1, high: 3, refs: 3 });
});
test("a quiet observed week counts as 0, an unobserved week is no reference", () => {
  const c = countBy([T - WEEK, T - WEEK], H3);
  assert.equal(bandAt(c, T, weeksOf(T - WEEK)), null);
  assert.deepEqual(bandAt(c, T, weeksOf(T - WEEK, T - 2 * WEEK)), { expected: 1, low: 0, high: 2, refs: 2 });
});
test("classify needs a real gap", () => {
  const b = { expected: 2, low: 1, high: 3, refs: 4 };
  assert.equal(classify(4, b), "within");
  assert.equal(classify(5, b), "above");
  assert.equal(classify(0, b), "within");
  assert.equal(classify(0, { expected: 6, low: 4, high: 8, refs: 4 }), "below");
  assert.equal(classify(9, null), "none");
});
test("chronic volume is not a deviation, a burst is", () => {
  const weeks = weeksOf(T - WEEK, T - 2 * WEEK, T - 3 * WEEK, T - 4 * WEEK, T);
  const ref = [1, 2, 3, 4].flatMap((k) => Array(16).fill(T - k * WEEK));
  assert.equal(profile(Array(16).fill(T), ref, T, T + H3, H3, weeks)[0].state, "within");
  assert.equal(profile(Array(30).fill(T), ref, T, T + H3, H3, weeks)[0].state, "above");
});
test("consecutive windows merge into one run", () => {
  const p = (t, s, a) => ({ t, actual: a, band: { expected: 1, low: 0, high: 2, refs: 4 }, state: s });
  const r = runs([p(0, "above", 9), p(H3, "above", 7), p(2 * H3, "within", 1), p(3 * H3, "above", 5)], H3);
  assert.equal(r.length, 2); assert.equal(r[0].from, 0); assert.equal(r[0].to, 2 * H3); assert.equal(r[0].actual, 16);
});
