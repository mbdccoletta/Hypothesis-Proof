// Situations worth an investigation, found in Dynatrace data alone (no AI): the same data always gives the same situations.
// A fixed set of generic types, so that any anomaly or deviation in the period lands in at least one of them:
//   spike      an area went above its Davis seasonal baseline
//   wide       the environment went above its Davis baseline, or 3+ areas had impactful problems in the same window
//   users      problems that reached 1,000+ users
//   hotspot    3+ different problems together in one area
//   recurring  the same problem on the same entity 5+ times over more than a day
//   new        problems first seen in the last 24 h of the period
//   open       problems still open after more than a day
//   critical   Critical or Major problems (Dynatrace severity 1 or 2) the SRE Agent has not answered yet
//   outage     availability problems: something stopped answering
//   slo        an SLO event, with the problems around it
//   spreading  problems in different areas sharing an affected entity in the same window
//   shared     one entity affected by 3+ different problems over the period
//   flapping   the same problem opening and closing 3+ times within 6 h, each time for under 15 min
//   daily      the same problem around the same hour on 3+ days: a job, a batch or a schedule
//   worse      an area with at least twice as many problems in the last third of the period as in the first
//   pressure   3+ resource contention problems in one area over the period
//   slowfix    problems that took 3x longer to close than usual for their category
//   returned   a problem that came back after the SRE Agent answered it
//   radar      Davis warnings that never opened a problem: restarts, memory close to limits, CPU saturation, OOM kills
//   network    network failures outside problems: DNS tests, refused or timed-out connections, TLS and certificate errors
//   security   open critical or high vulnerabilities that are exposed, new in the period, or where problems happen
//   load       Davis "unexpected high load" anomalies that opened no problem
//   synthetic  synthetic monitors failing with no problem open for them
//   gap        ActiveGates offline or on an unsupported version: where the platform stops seeing
//   change     problems that started within an hour after a deployment in the same area (SDLC events)
//   posture    critical or high Security Posture Management rules failing, per cluster and namespace
//   limit      a resource still below its limit that the Davis forecast expects to reach it within 7 days (disk, container memory)
// Each type has a question for the SRE Agent (a context template), the numbers that make it matter, and at most 5 problems to send.

const H = 36e5;
const MAX = 5; // problems sent per situation
const MAX_SITS = 12; // situations shown
const keyOf = (x) => `${x.name}|${x.entity}`;
const floorTo = (t, step) => Math.floor(t / step) * step;
const num = (n) => n.toLocaleString("en-US");
/** Kubernetes and kernel messages in a few words: what happened and to what. */
export const plain = (t) => String(t).replace(/^Memory cgroup out of memory: Killed process \* \(([^)]+)\).*/, "OOM kill · $1")
  .replace(/^\*\/\* nodes are available: .*?Insufficient (\w+).*/, "Pod not scheduled · insufficient $1")
  .replace(/^Back-off restarting failed container (\S+).*/, "Crash loop · $1")
  .replace(/^MountVolume\.SetUp failed for volume "([^"]+)".*/, "Volume mount failed · $1");
const fmtDur = (ms) => { const m = Math.round(ms / 6e4); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };

/** The generic situation types. tpl is the context template (contextTemplates.ts) the SRE Agent gets. */
export const TYPES = {
  wide: { label: "Wide impact", tpl: "dependencies", bonus: 4 },
  spike: { label: "Spike", tpl: "situation", bonus: 3 },
  users: { label: "User impact", tpl: "users", bonus: 2 },
  hotspot: { label: "Hot spot", tpl: "related", bonus: 1 },
  recurring: { label: "Keeps coming back", tpl: "recurring", bonus: 1 },
  new: { label: "New", tpl: "changes", bonus: 1 },
  open: { label: "Still open", tpl: "situation", bonus: 1 },
  critical: { label: "Critical, no answer", tpl: "situation", bonus: 3 },
  outage: { label: "Outage", tpl: "dependencies", bonus: 3 },
  slo: { label: "SLO hit", tpl: "users", bonus: 3 },
  spreading: { label: "Spreading", tpl: "dependencies", bonus: 2 },
  shared: { label: "Shared entity", tpl: "dependencies", bonus: 1 },
  flapping: { label: "Flapping", tpl: "recurring", bonus: 1 },
  daily: { label: "Same time every day", tpl: "changes", bonus: 1 },
  worse: { label: "Getting worse", tpl: "changes", bonus: 2 },
  pressure: { label: "Resource pressure", tpl: "saturation", bonus: 1 },
  slowfix: { label: "Slow to resolve", tpl: "situation", bonus: 1 },
  radar: { label: "Below the radar", tpl: "saturation", bonus: 1 },
  network: { label: "Network", tpl: "dependencies", bonus: 2 },
  security: { label: "Security exposure", tpl: "situation", bonus: 2 },
  load: { label: "Load surge", tpl: "situation", bonus: 1 },
  synthetic: { label: "Synthetic failing", tpl: "situation", bonus: 2 },
  gap: { label: "Monitoring gap", tpl: "situation", bonus: 1 },
  change: { label: "After a change", tpl: "changes", bonus: 3 },
  limit: { label: "Heading to a limit", tpl: "saturation", bonus: 2 },
  posture: { label: "Misconfiguration", tpl: "situation", bonus: 1 },
  returned: { label: "Back after an answer", tpl: "recurring", bonus: 3 },
  slobudget: { label: "Burns SLO budget", tpl: "situation", bonus: 3 },
};
/** Types that last over the period (drawn as a track), the others are moments (shaded on the chart). */
export const ONGOING = new Set(["radar", "security", "synthetic", "gap", "limit", "posture", "recurring", "new", "open", "critical", "shared", "daily", "worse", "pressure", "slowfix", "returned"]);

/** The problems of a set, one per name and entity, highest impact first; each sent as its latest occurrence. */
export function unitsOf(xs) {
  const m = new Map();
  for (const x of xs) if (x.problem) { const k = keyOf(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m].map(([key, ys]) => { const s = [...ys].sort((a, b) => b.t - a.t);
    return { key, name: s[0].name, entity: s[0].entity, latest: s[0], xs: s, users: Math.max(0, ...s.map((y) => y.users)), ents: Math.max(0, ...s.map((y) => y.ents)), open: s.some((y) => y.open) }; })
    .sort((a, b) => b.users - a.users || b.ents - a.ents || b.xs.length - a.xs.length || b.latest.t - a.latest.t);
}

/** Merge window starts into runs, at most one empty window apart. */
function runsOf(ks, bucket) {
  const runs = [];
  for (const k of [...ks].sort((a, b) => a - b)) { const r = runs[runs.length - 1]; if (r && k - r.to <= bucket) r.to = k + bucket; else runs.push({ from: k, to: k + bucket }); }
  return runs;
}

/** The numbers every situation shows, and the impact part of its score. */
function measure(items, from, to) {
  const us = unitsOf(items), users = Math.max(0, ...us.map((u) => u.users)), ents = new Set(items.flatMap((x) => (x.ids?.length ? x.ids : [x.entity]))).size;
  const open = us.filter((u) => u.open).length, sat = items.filter((x) => x.cat === "RESOURCE_CONTENTION").length > items.length / 2;
  const impact = Math.log10(1 + users) * 3 + Math.log2(1 + ents) * 2 + Math.min(us.length, 8) * 0.5 + (open ? 2 : 0);
  return { us, users, ents, open, sat, impact, from, to };
}
const facts = (m, extra = []) => [m.users ? `${m.us.length > 1 ? "up to " : ""}${num(m.users)} users${m.us.length > 1 ? " in one problem" : ""}` : null, `${m.ents} entit${m.ents === 1 ? "y" : "ies"}`, `${m.us.length} different problem${m.us.length === 1 ? "" : "s"}`, ...extra, m.open ? `${m.open} still open` : null].filter(Boolean);

/**
 * @param xs incidents of the period (problems and signals)
 * @param o { from, to, bucket, areaOf, devWins: [{ area, from, to }] areas above their Davis baseline,
 *            totalDev: [{ from, to }] the whole environment above its Davis baseline, max }
 */
export function situations(xs, o) {
  const { olderOpen = [], from, to, bucket, areaOf, devWins = [], totalDev = [], answered = new Set(), answers = [], hourOf = (t) => new Date(t).getUTCHours(), max = MAX, maxSits = MAX_SITS } = o;
  const ps = xs.filter((x) => x.problem && x.t >= from && x.t < to);
  // thresholds from this environment's own problems, not fixed numbers: a busy environment needs more to stand out, a quiet one less
  const pct = (vs, q) => { const v = vs.filter((n) => n > 0).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) * q)] : 0; };
  const BIG_USERS = Math.max(500, pct(ps.map((x) => x.users), 0.95)); // the top 5% of user impact here, never under 500
  const HOT_USERS = Math.max(50, Math.round(BIG_USERS / 10)), HOT_ENTS = Math.max(3, pct(ps.map((x) => x.ents), 0.75));
  const isHot = (x) => x.users >= HOT_USERS || x.ents >= HOT_ENTS;
  const out = [];
  const add = (type, id, area, title, m, why, extraScore = 0, units) => {
    if (!m.us.length) return;
    const u = units ?? m.us;
    out.push({ id: `${type}|${id}`, type, label: TYPES[type].label, tpl: m.sat && (type === "spike" || type === "hotspot") ? "saturation" : TYPES[type].tpl,
      area, title, from: m.from, to: m.to, why, items: m.us.flatMap((x) => x.xs), units: u.slice(0, max), more: Math.max(0, u.length - max),
      users: m.users, ents: m.ents, open: m.open, score: m.impact + TYPES[type].bonus + extraScore });
  };
  const byArea = new Map();
  for (const x of ps) { const a = areaOf(x); if (!byArea.has(a)) byArea.set(a, []); byArea.get(a).push(x); }
  const spikeAreas = () => new Set(devWins.map((d) => d.area));
  const inRun = (ys, r) => ys.filter((x) => x.t >= r.from && x.t < r.to);
  const winsOf = (d) => { const w = []; for (let k = floorTo(d.from, bucket); k < d.to; k += bucket) w.push(k); return w; };

  // spike: an area above its own Davis baseline
  for (const [area, ys] of byArea) {
    for (const r of runsOf(new Set(devWins.filter((d) => d.area === area).flatMap(winsOf)), bucket)) {
      const m = measure(inRun(ys, r), r.from, r.to); add("spike", `${area}|${r.from}`, area, area, m, facts(m, ["above its Davis baseline"]));
    }
  }

  // wide impact: the environment above its baseline, or 3+ areas with impactful problems in the same window
  const hotAreas = new Map();
  for (const x of ps) if (isHot(x)) { const k = floorTo(x.t, bucket); if (!hotAreas.has(k)) hotAreas.set(k, new Set()); hotAreas.get(k).add(areaOf(x)); }
  const wideKs = new Set([...hotAreas].filter(([, s]) => s.size >= 3).map(([k]) => k));
  for (const d of totalDev) for (const k of winsOf(d)) wideKs.add(k);
  for (const r of runsOf(wideKs, bucket)) {
    const items = inRun(ps, r), hot = items.filter(isHot), areas = new Set((hot.length ? hot : items).map(areaOf)), m = measure(hot.length ? hot : items, r.from, r.to);
    const davis = totalDev.some((d) => d.from < r.to && d.to > r.from);
    add("wide", r.from, "", `${areas.size} area${areas.size === 1 ? "" : "s"} at once`, m, facts(m, [davis ? "environment above its Davis baseline" : `${areas.size} areas with impact`]));
  }

  // user impact: 1,000+ users, grouped when close in time
  const big = ps.filter((x) => x.users >= BIG_USERS);
  for (const r of runsOf(new Set(big.map((x) => floorTo(x.t, bucket))), bucket)) {
    const items = inRun(big, r), m = measure(items, r.from, r.to), areas = [...new Set(items.map(areaOf))];
    add("users", r.from, areas.length === 1 ? areas[0] : "", areas.length === 1 ? areas[0] : `${areas.length} areas`, m, facts(m));
  }

  // hot spot: 3+ different problems together in one area, without a Davis deviation there
  for (const [area, ys] of byArea) {
    const per = new Map(); for (const x of ys) { const k = floorTo(x.t, bucket); if (!per.has(k)) per.set(k, new Set()); per.get(k).add(keyOf(x)); }
    const ks = [...per].filter(([k, s]) => s.size >= 3 && !devWins.some((d) => d.area === area && d.from < k + bucket && d.to > k)).map(([k]) => k);
    for (const r of runsOf(new Set(ks), bucket)) { const m = measure(inRun(ys, r), r.from, r.to); add("hotspot", `${area}|${r.from}`, area, area, m, facts(m)); }
  }

  const RECUR_MIN = Math.max(5, Math.min(20, pct(unitsOf(ps).map((u) => u.xs.length), 0.9))); // "keeps coming back" means more than most problems here
  // keeps coming back: one problem on one entity 5+ times over more than a day; the SRE Agent compares its latest occurrences
  for (const u of unitsOf(ps)) {
    const ts = u.xs.map((x) => x.t).sort((a, b) => a - b);
    if (ts.length < RECUR_MIN || ts[ts.length - 1] - ts[0] < 24 * H) continue;
    const gaps = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b), gap = gaps[Math.floor(gaps.length / 2)];
    const m = { ...measure(u.xs, floorTo(ts[0], bucket), floorTo(ts[ts.length - 1], bucket) + bucket), users: u.users, ents: u.ents };
    const occ = u.xs.map((x) => ({ ...u, key: `${u.key}|${x.id}`, latest: x, xs: [x] }));
    add("recurring", u.key, areaOf(u.latest), `${u.name} · ${u.entity}`, m,
      [`${ts.length} times`, `about every ${fmtDur(gap)}`, u.users ? `up to ${num(u.users)} users` : null, u.open ? "open now" : null].filter(Boolean), Math.log2(ts.length), occ);
  }

  // new: problems first seen in the last 24 h of the period (not earlier in it)
  const recent = to - 24 * H;
  if (recent > from) {
    const fresh = unitsOf(ps).filter((u) => u.xs.every((x) => x.t >= recent));
    if (fresh.length) { const m = measure(fresh.flatMap((u) => u.xs), recent, to);
      add("new", recent, "", `${fresh.length} problem${fresh.length === 1 ? "" : "s"} first seen in the last 24 h`, m, facts(m, ["not seen earlier in the period"])); }
  }

  // still open: open for more than a day
  // problems that started before the period and are still open count too: they are the oldest open ones
  const stale = unitsOf([...ps, ...olderOpen]).filter((u) => u.xs.some((x) => x.open && to - x.t > 24 * H));
  if (stale.length) { const first = Math.min(...stale.flatMap((u) => u.xs.filter((x) => x.open).map((x) => x.t)));
    const m = measure(stale.flatMap((u) => u.xs), floorTo(first, bucket), to);
    add("open", first, "", `${stale.length} problem${stale.length === 1 ? "" : "s"} open for more than a day`, m, facts(m, [`oldest open for ${fmtDur(to - first)}`])); }

  // critical, no answer: Dynatrace severity Critical or Major, no SRE Agent answer for any occurrence
  const crit = unitsOf(ps.filter((x) => x.sev != null && x.sev >= 1 && x.sev <= 2)).filter((u) => !u.xs.some((x) => answered.has(x.id)))
    .sort((a, b) => Number(b.open) - Number(a.open) || (a.latest.sev ?? 9) - (b.latest.sev ?? 9) || b.latest.t - a.latest.t);
  if (crit.length) { const first = Math.min(...crit.map((u) => u.latest.t)), m = measure(crit.flatMap((u) => u.xs), floorTo(first, bucket), to);
    add("critical", first, "", `${crit.length} critical or major problem${crit.length === 1 ? "" : "s"} without an answer`, m, facts(m, [`${crit.filter((u) => u.latest.sev === 1).length} critical`]), 0, crit); }

  const median = (vs) => { const v = [...vs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const dur = (x) => (x.end ?? to) - x.t;

  // outage: availability problems, grouped when close in time
  const av = ps.filter((x) => x.cat === "AVAILABILITY");
  for (const r of runsOf(new Set(av.map((x) => floorTo(x.t, bucket))), bucket)) {
    const items = inRun(av, r), m = measure(items, r.from, r.to), areas = [...new Set(items.map(areaOf))];
    add("outage", r.from, areas.length === 1 ? areas[0] : "", areas.length === 1 ? areas[0] : `${areas.length} areas`, m, facts(m, ["availability"]));
  }

  // SLO hit: SLO events in the period, sent as the problems in the same area around them (all problems around them when the area has none)
  const slos = xs.filter((x) => x.cat === "SLO" && x.t >= from && x.t < to);
  for (const r of runsOf(new Set(slos.map((x) => floorTo(x.t, bucket))), bucket)) {
    const ev = inRun(slos, r), areas = new Set(ev.map(areaOf)), near = ps.filter((x) => x.t >= r.from - bucket && x.t < r.to + bucket);
    const mine = near.filter((x) => areas.has(areaOf(x))), m = measure(mine.length ? mine : near, r.from, r.to);
    const names = [...new Set(ev.map((x) => x.name))];
    add("slo", r.from, areas.size === 1 ? [...areas][0] : "", names.length === 1 ? names[0] : plural(names.length, "SLO"), m, [`${plural(ev.length, "SLO event")}: ${names.slice(0, 2).join(", ")}${names.length > 2 ? "…" : ""}`, ...facts(m)]);
  }

  // spreading: problems in different areas sharing an affected entity in the same window
  const spreadKs = new Set();
  const perWin = new Map(); for (const x of ps) { const k = floorTo(x.t, bucket); if (!perWin.has(k)) perWin.set(k, []); perWin.get(k).push(x); }
  for (const [k, ys] of perWin) { const m = new Map(); for (const x of ys) for (const id of x.ids ?? []) { if (!m.has(id)) m.set(id, new Set()); m.get(id).add(areaOf(x)); }
    if ([...m.values()].some((a) => a.size >= 2)) spreadKs.add(k); }
  for (const r of runsOf(spreadKs, bucket)) {
    const ys = inRun(ps, r), m0 = new Map(); for (const x of ys) for (const id of x.ids ?? []) { if (!m0.has(id)) m0.set(id, new Set()); m0.get(id).add(areaOf(x)); }
    const ids = new Set([...m0].filter(([, a]) => a.size >= 2).map(([id]) => id)), items = ys.filter((x) => (x.ids ?? []).some((id) => ids.has(id)));
    const areas = new Set(items.map(areaOf)), m = measure(items, r.from, r.to);
    add("spreading", r.from, "", `${areas.size} areas through ${plural(ids.size, "shared entity").replace("entitys", "entities")}`, m, facts(m, [`${areas.size} areas`]));
  }

  // shared entity: one entity affected by 3+ different problems over the period
  const byId = new Map();
  for (const u of unitsOf(ps)) for (const id of new Set(u.xs.flatMap((x) => x.ids ?? []))) { if (!byId.has(id)) byId.set(id, []); byId.get(id).push(u); }
  for (const [id, us] of [...byId].filter(([, us]) => us.length >= 3).sort((a, b) => b[1].length - a[1].length).slice(0, 3)) {
    const x0 = us[0].latest, cnt = new Map();
    for (const u of us) { const x = u.latest, i = (x.ids ?? []).indexOf(id); if (i >= 0 && x.names?.length === x.ids?.length) cnt.set(x.names[i], (cnt.get(x.names[i]) ?? 0) + 1); }
    const name = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] ?? id;
    const items = us.flatMap((u) => u.xs), m = measure(items, floorTo(Math.min(...items.map((x) => x.t)), bucket), to);
    add("shared", id, areaOf(x0), name, m, facts(m, [`${us.length} different problems on it`]), 0, us);
  }

  // flapping: the same problem opening and closing 3+ times within 6 h, each time for under 15 min
  for (const u of unitsOf(ps)) {
    const short = u.xs.filter((x) => x.end != null && x.end - x.t < 15 * 6e4).sort((a, b) => a.t - b.t);
    let best = null;
    for (let i = 0; i < short.length; i++) { let j = i; while (j + 1 < short.length && short[j + 1].t - short[i].t <= 6 * H) j++; if (j - i + 1 >= 3 && (!best || j - i > best[1] - best[0])) best = [i, j]; }
    if (!best) continue;
    const ys = short.slice(best[0], best[1] + 1), a = ys[0].t, b = ys[ys.length - 1].t, m = measure(ys, floorTo(a, bucket), floorTo(b, bucket) + bucket);
    add("flapping", u.key, areaOf(u.latest), `${u.name} · ${u.entity}`, m, [`${ys.length} times in ${fmtDur(Math.max(b - a, 6e4))}`, "each closed in under 15 min", ...facts(m).slice(0, 1)], Math.log2(ys.length),
      ys.map((x) => ({ ...u, key: `${u.key}|${x.id}`, latest: x, xs: [x] })).reverse());
  }

  // same time every day: the same problem around the same hour on 3+ days (and most of its occurrences)
  for (const u of unitsOf(ps)) {
    const days = new Map(); for (const x of u.xs) { const d = Math.floor(x.t / (24 * H)); if (!days.has(d)) days.set(d, []); days.get(d).push(hourOf(x.t)); }
    if (days.size < 3) continue;
    let best = null;
    for (let h = 0; h < 24; h++) { const near = (hh) => Math.min(Math.abs(hh - h), 24 - Math.abs(hh - h)) <= 1;
      const n = [...days.values()].filter((hs) => hs.some(near)).length; if (n >= 3 && (!best || n > best.n)) best = { h, n, xs: u.xs.filter((x) => near(hourOf(x.t))) }; }
    if (!best || best.xs.length < u.xs.length * 0.6) continue;
    const m = measure(best.xs, floorTo(Math.min(...best.xs.map((x) => x.t)), bucket), to);
    add("daily", u.key, areaOf(u.latest), `${u.name} · ${u.entity}`, m, [`${best.n} days around ${String(median(best.xs.map((x) => hourOf(x.t)))).padStart(2, "0")}:00`, "likely a job, a batch or a schedule", ...facts(m).slice(0, 1)], Math.log2(best.n),
      best.xs.sort((a, b) => b.t - a.t).map((x) => ({ ...u, key: `${u.key}|${x.id}`, latest: x, xs: [x] })));
  }

  // getting worse: an area with twice as many problems in the last third of the period as in the first
  const third = (to - from) / 3;
  for (const [area, ys] of byArea) {
    const a = ys.filter((x) => x.t < from + third).length, late = ys.filter((x) => x.t >= to - third);
    if (ys.length < 6 || late.length < 4 || late.length < 2 * Math.max(1, a)) continue;
    const m = measure(late, floorTo(to - third, bucket), to);
    add("worse", area, area, area, m, [`${late.length} problems in the last ${fmtDur(third)}, ${a} in the first`, ...facts(m)], Math.log2(late.length / Math.max(1, a)));
  }

  // resource pressure: 3+ resource contention problems in one area over the period
  for (const [area, ys] of byArea) {
    const rc = ys.filter((x) => x.cat === "RESOURCE_CONTENTION");
    if (rc.length < 3 || spikeAreas().has(area)) continue;
    const m = measure(rc, floorTo(Math.min(...rc.map((x) => x.t)), bucket), to);
    add("pressure", area, area, area, m, [`${rc.length} resource contention problems`, ...facts(m)]);
  }

  // slow to resolve: problems that took 3x longer than usual for their category, and over an hour
  const medByCat = new Map(); for (const c of new Set(ps.map((x) => x.cat))) medByCat.set(c, median(ps.filter((x) => x.cat === c).map(dur)));
  const slow = unitsOf(ps.filter((x) => dur(x) >= Math.max(H, 3 * (medByCat.get(x.cat) ?? 0))));
  if (slow.length) { const xs2 = slow.flatMap((u) => u.xs), m = measure(xs2, floorTo(Math.min(...xs2.map((x) => x.t)), bucket), to), longest = Math.max(...xs2.map(dur));
    add("slowfix", from, "", `${plural(slow.length, "problem")} slow to resolve`, m, [`the longest took ${fmtDur(longest)}`, `usual ${fmtDur(median(ps.map(dur)))}`, ...facts(m)], 0,
      [...slow].sort((a, b) => Math.max(...b.xs.map(dur)) - Math.max(...a.xs.map(dur)))); }

  // back after an answer: a problem that occurred again after the SRE Agent answered it
  if (answers.length) {
    const back = [];
    for (const u of unitsOf(ps)) { const ids = new Set(u.xs.map((x) => x.id)), at = Math.min(...answers.filter((a) => a.ids.some((id) => ids.has(id))).map((a) => a.at));
      if (!Number.isFinite(at)) continue; const after = u.xs.filter((x) => x.t > at); if (after.length) back.push({ ...u, latest: after[0], xs: after }); }
    if (back.length) { const xs2 = back.flatMap((u) => u.xs), n = xs2.length, m = measure(xs2, floorTo(Math.min(...xs2.map((x) => x.t)), bucket), to);
      add("returned", from, "", `${plural(back.length, "answered problem")} came back`, m, [`${plural(n, "occurrence")} after the answer`, ...facts(m)], 0, back); }
  }

  // anomalies outside problems: one unit per signal name on an entity, so they can be sent and shown like problems
  const evs = xs.filter((x) => !x.problem && x.t >= from && x.t < to);
  const evUnits = (ys) => { const m = new Map(); for (const x of ys) { const k = `ev|${x.name}|${x.entity}`; if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
    return [...m].map(([key, zs]) => { const s2 = [...zs].sort((a, b) => b.t - a.t); return { key, name: s2[0].name, entity: s2[0].entity, latest: s2[0], xs: s2, users: 0, ents: 1, open: s2.some((y) => y.open), n: s2.reduce((a, y) => a + (y.n ?? 1), 0) }; })
      .sort((a, b) => b.n - a.n); };
  const evMeasure = (ys, extra = 0) => { const us = evUnits(ys), n = ys.reduce((a, y) => a + (y.n ?? 1), 0), ents = new Set(ys.flatMap((x) => (x.ids?.length ? x.ids : [x.entity]))).size, open = us.filter((u) => u.open).length;
    const t0 = Math.min(...ys.map((x) => x.t)), t1 = Math.max(...ys.map((x) => x.end ?? x.t));
    return { us, users: 0, ents, open, sat: false, impact: Math.log10(1 + n) * 2 + Math.log2(1 + ents) * 2 + Math.min(us.length, 8) * 0.5 + (open ? 2 : 0) + extra, from: floorTo(t0, bucket), to: Math.min(to, floorTo(t1, bucket) + bucket), n }; };
  const byAreaOf = (ys) => { const m = new Map(); for (const x of ys) { const a = areaOf(x); if (!m.has(a)) m.set(a, []); m.get(a).push(x); } return m; };
  const top = (ys, k = 2) => evUnits(ys).slice(0, k).map((u) => { const n0 = plain(u.name); return `${n0.length > 48 ? `${n0.slice(0, 46)}…` : n0} ${num(u.n)}×`; });
  const problemAreas = new Set(ps.map(areaOf));
  const RES = /memory|cpu|oom|out-of-memory|throttl|saturation|disk|limit/i;

  // resource pressure also counts the Davis resource warnings that never opened a problem
  for (const [area, ys] of byAreaOf(evs.filter((x) => x.cat === "WARNING" && RES.test(x.name)))) {
    const n = ys.reduce((a, y) => a + (y.n ?? 1), 0), rc = ps.filter((x) => x.cat === "RESOURCE_CONTENTION" && areaOf(x) === area);
    if (n + rc.length < 3 || out.some((o) => o.type === "pressure" && o.area === area)) continue;
    const m = evMeasure(ys, rc.length);
    add("pressure", `${area}|ev`, area, area, m, [`${num(n)} resource warnings without a problem`, ...top(ys), rc.length ? `${rc.length} resource problems` : null].filter(Boolean), 0, m.us);
  }

  // below the radar: other Davis warnings, repeated, that never opened a problem (restarts count only in bursts)
  const radar = [];
  for (const [area, ys] of byAreaOf(evs.filter((x) => x.cat === "WARNING" && !RES.test(x.name)))) {
    const restarts = ys.filter((x) => /restart/i.test(x.name)).reduce((a, y) => a + (y.n ?? 1), 0), other = ys.filter((x) => !/restart/i.test(x.name)).reduce((a, y) => a + (y.n ?? 1), 0);
    if (restarts < 20 && other < 3 && !ys.some((x) => x.orphan)) continue; // a Davis error or slowdown left outside a problem always counts
    radar.push({ area, ys, m: evMeasure(ys, problemAreas.has(area) ? 1 : 0) });
  }
  for (const r of radar.sort((a, b) => b.m.impact - a.m.impact).slice(0, 5))
    add("radar", r.area, r.area, r.area, r.m, [`${num(r.m.n)} warnings without a problem`, ...top(r.ys)], 0, r.m.us);

  // network: failures outside problems, per area
  const net = [];
  for (const [area, ys] of byAreaOf(evs.filter((x) => x.cat === "NETWORK"))) { const m = evMeasure(ys, problemAreas.has(area) ? 2 : 0); if (m.n >= 3 || ys.some((x) => /dns/i.test(x.name))) net.push({ area, ys, m }); }
  for (const r of net.sort((a, b) => b.m.impact - a.m.impact).slice(0, 5))
    add("network", r.area, r.area, r.area, r.m, [`${num(r.m.n)} network failures`, ...top(r.ys)], 0, r.m.us);

  // security exposure: open critical or high vulnerabilities that are exposed or exploitable, new in the period, or where problems happen
  const sec = [];
  for (const [area, ys] of byAreaOf(evs.filter((x) => x.cat === "SECURITY"))) {
    const crit = ys.filter((x) => x.sev === 1), exposed = ys.filter((x) => x.exposed), fresh = ys.filter((x) => x.fresh), hurt = problemAreas.has(area);
    if (!exposed.length && !fresh.length && !(hurt && crit.length)) continue;
    const us = [...new Map(ys.map((x) => [x.id, x])).values()].sort((a, b) => Number(!!b.exposed) - Number(!!a.exposed) || Number(!!b.fresh) - Number(!!a.fresh) || (b.score ?? 0) - (a.score ?? 0))
      .map((x) => ({ key: `sec|${x.id}|${area}`, name: x.name, entity: x.entity, latest: x, xs: [x], users: 0, ents: 1, open: true, n: 1 }));
    const m = { ...evMeasure(ys, Math.log2(1 + crit.length) * 2 + (exposed.length ? 3 : 0) + (fresh.length ? 2 : 0) + (hurt ? 2 : 0)), us, from, to };
    sec.push({ area, m, why: [`${crit.length} critical, ${ys.length - crit.length} high`, exposed.length ? `${exposed.length} exposed or exploitable` : null, fresh.length ? `${fresh.length} new in the period` : null, hurt ? "problems in the same area" : null].filter(Boolean) });
  }
  for (const r of sec.sort((a, b) => b.m.impact - a.m.impact).slice(0, 5)) add("security", r.area, r.area, r.area, r.m, r.why, 0, r.m.us);

  // load surge: Davis saw unexpected high load and opened no problem
  for (const [area, ys] of byAreaOf(evs.filter((x) => x.cat === "LOAD"))) { const m = evMeasure(ys, problemAreas.has(area) ? 2 : 0);
    add("load", area, area, area, m, [`${num(m.n)} unexpected high load event${m.n === 1 ? "" : "s"} without a problem`, ...top(ys)], 0, m.us); }

  // synthetic monitors failing with no problem open for them
  for (const x of evs.filter((y) => y.cat === "SYNTHETIC" && (y.n ?? 1) >= 3).sort((a, b) => (b.n ?? 1) - (a.n ?? 1)).slice(0, 5)) {
    const m = { ...evMeasure([x], 2), from: floorTo(x.t, bucket), to: Math.min(to, floorTo(x.end ?? x.t, bucket) + bucket) };
    add("synthetic", `syn|${x.entity}`, x.entity, x.entity, m, [`${num(x.n ?? 1)} failed runs from ${x.ents} location${x.ents === 1 ? "" : "s"}`, x.name.replace(/^Synthetic monitor failing · /, "")], 0, m.us); }

  // monitoring gaps: ActiveGates offline or unsupported (blind spots, not problems)
  const gaps = xs.filter((x) => x.cat === "GAP");
  if (gaps.length) { const m = { ...evMeasure(gaps), from, to };
    add("gap", "gap", "", `${gaps.length} ActiveGate${gaps.length === 1 ? "" : "s"} offline or unsupported`, m, [...new Set(gaps.map((g) => g.name))].slice(0, 2), 0, m.us); }

  // misconfiguration: Security Posture Management rules failing (critical ones first, then where problems happen)
  for (const x of xs.filter((y) => y.cat === "POSTURE").sort((a, b) => (b.crit ?? 0) - (a.crit ?? 0) || (b.rules ?? 0) - (a.rules ?? 0)).slice(0, 5)) {
    const m = { ...evMeasure([x], Math.log2(1 + (x.crit ?? 0)) + (problemAreas.has(x.ns || x.entity) ? 2 : 0)), from, to };
    add("posture", `spm|${x.entity}`, x.ns || x.entity, x.entity, m, [`${x.rules} critical or high rule${x.rules === 1 ? "" : "s"} failing on ${x.objects} object${x.objects === 1 ? "" : "s"}${x.crit ? ` · ${x.crit} critical` : ""}`, x.top ? `e.g. ${x.top}` : null].filter(Boolean), 0, m.us); }

  // heading to a limit: Davis forecasts the resource reaches its limit within 7 days
  for (const x of xs.filter((y) => y.cat === "LIMIT").sort((a, b) => (a.eta ?? 0) - (b.eta ?? 0)).slice(0, 5)) {
    const hrs = Math.max(1, Math.round(((x.eta ?? to) - to) / H)), m = { ...evMeasure([x], 3 + Math.max(0, 7 - hrs / 24)), from, to };
    add("limit", `lim|${x.entity}`, x.ns || x.entity, x.entity, m, [`${x.name.replace(/ heading to.*/, "")} at ${x.now}${x.unit} now`, `Davis forecasts ${x.limit}${x.unit} in about ${hrs < 48 ? `${hrs} h` : `${Math.round(hrs / 24)} days`}`], 0, m.us); }

  // after a change: problems that started within an hour after a deployment in the same area
  const deps = xs.filter((x) => x.cat === "CHANGE" && x.t < to);
  if (deps.length) { const byDep = new Map();
    const sigs = evs.filter((x) => ["WARNING", "NETWORK", "LOAD", "SYNTHETIC"].includes(x.cat));
    for (const p of [...ps, ...sigs]) { const near = deps.filter((d) => p.t >= d.t && p.t - d.t <= H && ((d.ns && (p.ns === d.ns || areaOf(p) === d.ns)) || (d.entity && (p.entity === d.entity || (p.names ?? []).includes(d.entity)))));
      if (!near.length) continue; const d = near.sort((a, b) => b.t - a.t)[0], k = `${d.ns}|${d.entity}`;
      if (!byDep.has(k)) byDep.set(k, { d, ps: [] }); byDep.get(k).ps.push(p); }
    for (const { d, ps: all } of [...byDep.values()].sort((a, b) => b.ps.filter((x) => x.problem).length - a.ps.filter((x) => x.problem).length || b.ps.length - a.ps.length).slice(0, 5)) {
      const probs = all.filter((x) => x.problem), hit = probs.length ? probs : all, nDep = deps.filter((x) => x.ns === d.ns && x.entity === d.entity).reduce((a, x) => a + (x.n ?? 1), 0);
      const t0 = Math.min(...hit.map((x) => x.t)), t1 = Math.min(to, floorTo(Math.max(...hit.map((x) => x.t)), bucket) + bucket);
      if (probs.length) { const m = measure(hit, floorTo(Math.min(d.t, t0), bucket), t1);
        add("change", `chg|${d.ns}|${d.entity}`, d.ns || areaOf(hit[0]), `${d.entity || d.ns} · problems after a deployment`, m, [`${m.us.length} problem${m.us.length === 1 ? "" : "s"}${hit.length > m.us.length ? ` (${num(hit.length)} occurrences)` : ""} started within 1 h after ${d.name}`, `${num(nDep)} deployment${nDep === 1 ? "" : "s"} in the period`, ...facts(m)]); }
      else { const m = { ...evMeasure(hit, 2), from: floorTo(Math.min(d.t, t0), bucket), to: t1 }, n = hit.reduce((a, y) => a + (y.n ?? 1), 0);
        add("change", `chg|${d.ns}|${d.entity}`, d.ns || areaOf(hit[0]), `${d.entity || d.ns} · signals after a deployment`, m, [`${num(n)} warning${n === 1 ? "" : "s"} within 1 h after ${d.name}, no problem opened`, `${num(nDep)} deployment${nDep === 1 ? "" : "s"} in the period`, ...top(hit)], 0, m.us); } } }

  // the best one of each type first, so every kind of deviation shows; then the next best, at most 2 per area
  out.sort((a, b) => b.score - a.score);
  const picked = [], seenType = new Set(), perArea = new Map();
  // one situation per set of problems: a second card about the same problems (same entity, or mostly the same problems) adds nothing
  const keysOf = (s) => new Set(s.units.map((u) => `${u.name}·${u.entity}`)); // the problem and its entity, not one occurrence
  const ANT = new Set(["worse", "pressure", "daily", "spreading", "flapping", "radar", "security", "load", "synthetic", "gap", "limit", "posture"]); // they warn before it gets worse: they win over a plain card
  const dupOf = (s) => picked.find((p) => { const A = keysOf(s), B = keysOf(p); if (!A.size || !B.size) return false;
    const n = [...A].filter((k) => B.has(k)).length / Math.max(A.size, B.size); return n >= 0.8; });
  const DAVIS = new Set(["spike", "wide", "slo"]); // measured by Davis against the seasonal baseline: the strongest signal wins a duplicate
  const rank = (t) => (t === "change" ? 3 : DAVIS.has(t) ? 2 : ANT.has(t) ? 1 : 0); // a deployment right before explains the cause: it wins a duplicate
  const take = (s) => { const d = dupOf(s); if (d) { if (rank(s.type) > rank(d.type)) { picked[picked.indexOf(d)] = s; seenType.add(s.type); } return; } picked.push(s); seenType.add(s.type); if (s.area) perArea.set(s.area, (perArea.get(s.area) ?? 0) + 1); };
  for (const s of out) if (!seenType.has(s.type) && picked.length < maxSits) take(s);
  for (const s of out) if (picked.length < maxSits && !picked.includes(s) && (!s.area || (perArea.get(s.area) ?? 0) < 2)) take(s);
  // nothing is hidden: the rest (not a duplicate of one shown) comes after, marked extra, for "More situations"
  // a stronger type about the same problems takes the shown card's place (e.g. After a change over Keeps coming back)
  for (const x of out) { if (picked.includes(x)) continue; const d = dupOf(x); if (d && rank(x.type) > rank(d.type)) picked[picked.indexOf(d)] = x; }
  const same = (x, r) => { const A = keysOf(x), B = keysOf(r); return [...A].filter((k) => B.has(k)).length / Math.max(A.size, B.size, 1) >= 0.8; };
  const rest = []; for (const x of out) { if (picked.includes(x) || dupOf(x)) continue;
    const r = rest.find((y) => same(x, y)); if (!r) rest.push(x); else if (rank(x.type) > rank(r.type)) rest[rest.indexOf(r)] = x; }
  return [...picked.sort((a, b) => b.score - a.score), ...rest].map((s, i) => ({ ...s, n: i + 1, extra: i >= picked.length }));
}
