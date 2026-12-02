// Faceted filtering: each option counts the problems it would leave, given every other filter already set.
// One pass per filter, so counts never contradict each other.
export const USER_STEPS = [0, 1, 100, 1000, 10000];
export const ENT_STEPS = [0, 2, 3, 5, 10];

export function facets(xs, f, areaOf) {
  const ok = (x, skip) =>
    (skip === "cat" || !f.off.size || !f.off.has(x.cat)) &&
    (skip === "area" || !f.only.size || f.only.has(areaOf(x))) &&
    (skip === "users" || x.users >= f.minUsers) &&
    (skip === "ents" || x.ents >= f.minEnts) &&
    (skip === "impact" || !f.impacts.length || x.impact.some((i) => f.impacts.includes(i))) &&
    (skip === "sev" || !f.sevs.length || f.sevs.includes(x.sev ?? 0));
  const pool = (skip) => xs.filter((x) => ok(x, skip));
  const tally = (ys, key) => { const m = new Map(); for (const y of ys) for (const k of [].concat(key(y))) m.set(k, (m.get(k) ?? 0) + 1); return m; };
  const areaPool = pool("area"), probs = areaPool.filter((x) => x.problem !== false);
  // every area that has a problem or a signal is offered; its number counts problems, the same unit as the category list
  const areaCounts = [...new Set(areaPool.map(areaOf))].map((a) => [a, probs.filter((x) => areaOf(x) === a).length]).sort((a, b) => b[1] - a[1]);
  const up = pool("users"), ep = pool("ents");
  return {
    selected: pool(null),
    cat: tally(pool("cat"), (x) => x.cat),
    area: areaCounts.map(([a, n]) => ({ area: a, n, share: probs.length ? n / probs.length : 0 })),
    users: new Map(USER_STEPS.map((s) => [s, up.filter((x) => x.users >= s).length])),
    ents: new Map(ENT_STEPS.map((s) => [s, ep.filter((x) => x.ents >= s).length])),
    impact: tally(pool("impact"), (x) => x.impact),
    sev: tally(pool("sev"), (x) => x.sev ?? 0),
  };
}
