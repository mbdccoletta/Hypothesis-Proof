import { mdhm } from "./timefmt.js";
// Smart lenses over the incidents of a period. Each lens picks incidents for one reason and says, per group, why they are in it.
// Pure functions over Dynatrace data (no AI), so the same data always gives the same lens.

const H = 36e5;
const fmtDur = (ms) => { const m = Math.round(ms / 6e4); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
const num = (n) => n.toLocaleString("en-US");
const by = (xs, k) => { const m = new Map(); for (const x of xs) { const key = k(x); if (!m.has(key)) m.set(key, []); m.get(key).push(x); } return m; };
const repKey = (x) => `${x.name}|${x.entity}`;
const span = (x, now) => Math.max(0, (x.end ?? now) - x.t);

/** Biggest blast radius: users, entities and duration together. The top tenth of problems that touched anything at all (5 to 30 groups). */
export function blastRadius(xs, now = Date.now()) {
  const score = (x) => Math.log10(1 + x.users) * 3 + x.ents * 1.5 + Math.log2(1 + Math.min(span(x, now), 48 * H) / H);
  const hit = xs.filter((x) => x.problem && (x.users > 0 || x.ents > 1 || span(x, now) >= H));
  const groups = [...by(hit, repKey).values()].map((g) => {
    const users = Math.max(...g.map((x) => x.users)), ents = Math.max(...g.map((x) => x.ents)), dur = Math.max(...g.map((x) => span(x, now)));
    const parts = [users ? `${num(users)} users` : null, `${ents} entit${ents === 1 ? "y" : "ies"}`, `up to ${fmtDur(dur)}`, g.length > 1 ? `${g.length} occurrences` : null].filter(Boolean);
    return { key: repKey(g[0]), title: g[0].name, where: g[0].entity, why: parts.join(" · "), items: g, weight: Math.max(...g.map(score)) };
  }).sort((a, b) => b.weight - a.weight);
  return groups.slice(0, Math.max(5, Math.min(30, Math.ceil(groups.length / 10))));
}

/** Spreading: areas where the second half of the period touched at least twice as many entities as the first (and at least 3). */
export function spreading(xs, from, to, areaOf) {
  const mid = (from + to) / 2, out = [];
  for (const [area, g] of by(xs.filter((x) => x.t >= from && x.t < to), areaOf)) {
    const ents = (ys) => new Set(ys.flatMap((x) => (x.ids.length ? x.ids : [x.entity])));
    const a = ents(g.filter((x) => x.t < mid)), b = ents(g.filter((x) => x.t >= mid));
    if (b.size >= 3 && b.size >= 2 * a.size && b.size - a.size >= 2) {
      const later = g.filter((x) => x.t >= mid);
      out.push({ key: area, title: area, where: area, why: `${a.size} → ${b.size} entities affected from the first to the second half of the period · ${later.length} problems`, items: later, weight: b.size - a.size });
    }
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/** Recurring: the same problem on the same entity 3 times or more, with the typical gap between occurrences. */
export function recurring(xs) {
  return [...by(xs.filter((x) => x.problem), repKey).values()].filter((g) => g.length >= 3).map((g) => {
    const ts = g.map((x) => x.t).sort((a, b) => a - b), gaps = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b), gap = gaps[Math.floor(gaps.length / 2)];
    return { key: repKey(g[0]), title: g[0].name, where: g[0].entity, why: `${g.length}× · about every ${fmtDur(gap)} · first ${mdhm(ts[0])}`, items: g, weight: g.length };
  }).sort((a, b) => b.weight - a.weight);
}

/** Linked by entity: different problems on the same entity within an hour of each other, the platform's own topology link.
    The same combination on the same entity is one group, with how many times it happened. */
export function linked(xs, windowMs = H) {
  const perEnt = new Map();
  for (const x of xs) x.ids.forEach((id, i) => { if (!perEnt.has(id)) perEnt.set(id, { name: x.names[i] ?? x.entity, xs: [] }); perEnt.get(id).xs.push(x); });
  const groups = new Map();
  for (const [id, { name, xs: g }] of perEnt) {
    const s = [...g].sort((a, b) => a.t - b.t);
    for (let i = 0; i < s.length; i++) {
      const win = s.filter((x) => x.t >= s[i].t && x.t < s[i].t + windowMs), names = [...new Set(win.map((x) => x.name))].sort();
      if (names.length < 2) continue;
      const key = `${id}|${names.join("|")}`, cur = groups.get(key) ?? { key, name, names, items: [], times: 0, spans: [] };
      cur.items.push(...win.filter((x) => !cur.items.includes(x))); cur.times++; cur.spans.push(win[win.length - 1].t - win[0].t); groups.set(key, cur);
      i += win.length - 1;
    }
  }
  return [...groups.values()].map((g) => {
    const lo = Math.min(...g.spans), hi = Math.max(...g.spans), within = lo === hi ? fmtDur(Math.max(hi, 6e4)) : `${fmtDur(Math.max(lo, 6e4))}–${fmtDur(hi)}`;
    return { key: g.key, title: g.names.slice(0, 3).join(" + ") + (g.names.length > 3 ? " …" : ""), where: g.name,
      why: `${g.names.length} different problems together on ${g.name}${g.times > 1 ? `, ${g.times} times` : ""} · within ${within} of each other`, items: g.items, weight: g.names.length * 100 + g.times * 10 + g.items.length };
  }).sort((a, b) => b.weight - a.weight);
}

/** Still open and hurting: open now with users or more than one entity affected. */
export function openImpact(xs, now = Date.now()) {
  return [...by(xs.filter((x) => x.problem && x.open && (x.users > 0 || x.ents > 1)), repKey).values()].map((g) => {
    const users = Math.max(...g.map((x) => x.users)), since = Math.min(...g.map((x) => x.t));
    return { key: repKey(g[0]), title: g[0].name, where: g[0].entity, why: `open for ${fmtDur(now - since)}${users ? ` · ${num(users)} users` : ""} · ${Math.max(...g.map((x) => x.ents))} entities`, items: g, weight: users + Math.max(...g.map((x) => x.ents)) };
  }).sort((a, b) => b.weight - a.weight);
}
