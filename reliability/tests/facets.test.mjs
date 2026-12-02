import { test } from "node:test";
import assert from "node:assert/strict";
import { facets } from "../../appengine/ui/app/facets.js";

const X = (o) => ({ cat: "ERROR", users: 0, ents: 1, impact: ["Services"], sev: null, area: "a", ...o });
const xs = [X({ area: "a", users: 200 }), X({ area: "a" }), X({ area: "b", cat: "SLOWDOWN", users: 5, ents: 3 }), X({ area: "b", impact: ["Application"] })];
const base = { off: new Set(), only: new Set(), minUsers: 0, minEnts: 0, impacts: [], sevs: [] };

test("each facet counts with the other filters, not its own", () => {
  const f = facets(xs, { ...base, only: new Set(["a"]) }, (x) => x.area);
  assert.equal(f.selected.length, 2);
  assert.deepEqual(f.area.map((a) => [a.area, a.n]), [["a", 2], ["b", 2]]); // area ignores its own selection
  assert.equal(f.cat.get("ERROR"), 2); assert.equal(f.cat.get("SLOWDOWN"), undefined);
  assert.equal(f.users.get(100), 1);
});
test("thresholds count what would remain", () => {
  const f = facets(xs, { ...base, minUsers: 1 }, (x) => x.area);
  assert.equal(f.selected.length, 2); assert.equal(f.users.get(0), 4); assert.equal(f.ents.get(3), 1); assert.equal(f.impact.get("Application") ?? 0, 0);
});
