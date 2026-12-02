// @ts-nocheck
/* Problem ranking: one deterministic rule, shown to the user as is. No AI is involved in ranking or in the engine suggestion. */
export const CATEGORY_WEIGHT = { AVAILABILITY: 5, ERROR: 3, SLOWDOWN: 2, RESOURCE_CONTENTION: 2, CUSTOM_ALERT: 1 };
const log10 = (x) => Math.log10(1 + Math.max(0, x || 0));

/** rows: one per problem (display_id, name, category, status, start, end, users, affected[], rootCause, rootCauseName). */
/** Dynatrace's own impact level of a problem (dt.davis.impact_level), most user-facing first. A problem can carry several; the top one counts. */
export const IMPACT_ORDER = ["Application", "Synthetic", "Services", "Infrastructure", "Environment"];
export const topImpact = (list) => IMPACT_ORDER.find((l) => (list || []).includes(l)) || "Not set";

/** Dynatrace's problem severity (event.category), most critical first, with the names the Problems app shows. */
export const SEVERITY_ORDER = ["AVAILABILITY", "ERROR", "SLOWDOWN", "RESOURCE_CONTENTION", "CUSTOM_ALERT", "MONITORING_UNAVAILABLE", "INFO"];
export const SEVERITY_NAME = { AVAILABILITY: "Availability", ERROR: "Error", SLOWDOWN: "Slowdown", RESOURCE_CONTENTION: "Resource contention", CUSTOM_ALERT: "Custom alert", MONITORING_UNAVAILABLE: "Monitoring unavailable", INFO: "Info" };
const sevIx = (c) => { const i = SEVERITY_ORDER.indexOf(c); return i < 0 ? SEVERITY_ORDER.length : i; };
/** Dynatrace problem severity (event.severity, ITIL scale): 1 Critical … 5 Informational. Empty when the event source did not set it. */
export const SEV_NAME = { 1: "Critical", 2: "Major", 3: "Minor", 4: "Warning", 5: "Informational" };
/** Critical and Major: the two highest Dynatrace severities. */
export const isCritical = (level) => level === "Critical" || level === "Major";

export function rankProblems(rows, now = Date.now(), opts = {}) {
  // grouped: repeats of the same problem on the same entities become one row; single: one row per problem, as the Dynatrace Problems app lists them
  const sig = opts.single ? (r) => r.id : (r) => `${r.name}|${[...(r.affected || [])].sort().join(",")}`;
  const groups = new Map();
  for (const r of rows) { const k = sig(r); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  const out = [];
  for (const [k, list] of groups) {
    list.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    const latest = list[0];
    const active = list.some((r) => r.status === "ACTIVE");
    const dur = list.reduce((s, r) => s + Math.max(0, ((r.end ? Date.parse(r.end) : now) - Date.parse(r.start)) / 60000), 0);
    const users = Math.max(0, ...list.map((r) => Number(r.users) || 0));
    const ents = Math.max(1, (latest.affected || []).length);
    const w = CATEGORY_WEIGHT[latest.category] ?? 1;
    const parts = { category: w, users: 1 + log10(users), entities: 1 + 0.5 * Math.log2(ents), duration: 1 + log10(dur) / 2, recurrence: 1 + Math.log10(list.length) / 2, open: active ? 1.5 : 1 };
    const score = Object.values(parts).reduce((a, b) => a * b, 1);
    out.push({ key: k, latest, occurrences: list, count: list.length, active, durationMin: Math.round(dur), users, entities: ents, score, parts, engine: suggestEngine(latest, ents) });
  }
  // level = Dynatrace severity of the latest occurrence (the problem whose ID is shown), then category, then impact level; the score only breaks ties
  const ix = (l) => { const i = IMPACT_ORDER.indexOf(l); return i < 0 ? IMPACT_ORDER.length : i; };
  out.forEach((g) => { const c = g.occurrences.map((r) => r.category).sort((a, b) => sevIx(a) - sevIx(b))[0] || "";
    g.sevNum = g.latest.sev != null && isFinite(g.latest.sev) ? g.latest.sev : null; // the problem shown (latest occurrence), as Dynatrace rates it
    g.level = SEV_NAME[g.sevNum] || "Not set";
    g.severity = c; g.category = SEVERITY_NAME[c] || (c ? c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase()) : "Unknown");
    g.impact = topImpact(g.occurrences.flatMap((r) => r.impact || [])); });
  out.sort((a, b) => (a.sevNum ?? 9) - (b.sevNum ?? 9) || sevIx(a.severity) - sevIx(b.severity) || ix(a.impact) - ix(b.impact) || b.score - a.score);
  out.forEach((g, i) => { g.rank = i + 1; });
  return out;
}

/** Assist (public API here) explains from the problem record; it cannot query data. So it fits only when Davis already pinpointed the cause. */
export function suggestEngine(p, ents) {
  if (p.rootCause && ents <= 3) return { engine: "Assist", reason: `Davis already found the root cause entity (${p.rootCauseName || p.rootCause}); Assist can explain it from the problem record.` };
  if (p.rootCause) return { engine: "SRE Agent", reason: `Davis found a root cause entity, but ${ents} entities are affected; the chain between them needs an investigation that queries data.` };
  return { engine: "SRE Agent", reason: "Davis did not pinpoint a root cause; this needs an investigation that queries data and tests hypotheses." };
}

export function explainScore(g) {
  const f = (x) => x.toFixed(2);
  return `${f(g.parts.category)} category × ${f(g.parts.users)} users × ${f(g.parts.entities)} entities × ${f(g.parts.duration)} duration × ${f(g.parts.recurrence)} recurrence × ${f(g.parts.open)} open = ${g.score.toFixed(1)}`;
}
