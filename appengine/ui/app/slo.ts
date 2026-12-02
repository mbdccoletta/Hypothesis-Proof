import { serviceLevelObjectivesClient, serviceLevelObjectivesEvaluationClient } from "@dynatrace-sdk/client-service-level-objectives";
import type { FilterSegment } from "@dynatrace-sdk/client-query";
import { dql } from "./data";

/**
 * SLOs, as the platform evaluates them, and how much of each one every area costs, and why.
 *
 * The SLO value, status and error budget come from the SLO service itself. The per-area split runs the SLO's own
 * indicator, unchanged, over the same absolute timeframe and segments; it is shown only when the mean of its
 * per-service values equals the platform's value, so every split adds up to the number the SLO app shows.
 * When the indicator combines named parts (rt_sli, failure_sli, pods_sli…), each lost point is charged to the
 * first part that missed, in the SLO's own order, so the causes add up to the loss too.
 */
export type SloCause = { key: string; label: string; cost: number };
export type SloArea = { area: string; services: number; worst: { name: string; sli: number }; cost: number; causes: SloCause[] };
export type SloView = {
  id: string; name: string; target: number; warning: number | null; from: string; to: string; span: string;
  value: number | null; budget: number | null; status: "SUCCESS" | "WARNING" | "FAILURE" | "ERROR"; message?: string;
  /** The last 24 hours, evaluated by the platform the same way, when the SLO's own timeframe is longer. */
  recent: { value: number; status: SloView["status"] } | null;
  /** Points of the SLO each area costs: (100 − its services' SLI) / services with a value. Highest first. Empty when the split does not reconcile. */
  areas: SloArea[]; causes: SloCause[]; services: number; listed: number; reconciled: boolean;
  /** Each service's mean SLI over the timeframe, when the split reconciles. */
  svc: { id: string; name: string; area: string; sli: number }[];
  /** How the customer's SLO measures, read from its own indicator's results (facts, nothing invented). */
  review: SloReview | null;
};
export type SloReview = {
  /** The platform value equals the plain mean of the services: each service weighs the same, whatever its traffic. */
  equalWeight: boolean;
  /** Services the indicator lists but gives no value: they do not count. */
  excluded: number; listed: number;
  /** Every interval scored either 0 or 100: one miss loses the whole interval. */
  allOrNothing: boolean; slot: string | null;
  /** Parts of the indicator that never missed in the timeframe. */
  neverMissed: string[];
};

const UNIT: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
/** "now-7d", "-30d", "now" or an ISO time, as ms. */
const at = (v: string | undefined, now: number) => { const s = (v ?? "now").trim(); if (s === "now") return now;
  const m = /^(?:now)?\s*-\s*(\d+)\s*([smhdw])$/.exec(s); if (m) return now - Number(m[1]) * UNIT[m[2]]; const t = Date.parse(s); return Number.isFinite(t) ? t : now; };
const spanOf = (from: number, to: number) => { const h = (to - from) / 36e5; return h >= 24 && h % 24 === 0 ? `${h / 24} days` : `${Math.round(h)} hours`; };

async function evaluate(id: string, from: string, to: string, segments: FilterSegment[]) {
  let r: any = await serviceLevelObjectivesEvaluationClient.startSloEvaluation({ body: { id, customTimeframe: { timeframeFrom: from, timeframeTo: to }, requestTimeoutMilliseconds: 20000,
    ...(segments.length ? { filterSegments: segments as any } : {}) } });
  for (let i = 0; r?.evaluationToken && !r.evaluationResults?.length && i < 30; i++)
    r = await serviceLevelObjectivesEvaluationClient.pollSloEvaluation({ evaluationToken: r.evaluationToken, requestTimeoutMilliseconds: 5000 });
  return (r?.evaluationResults ?? [])[0] ?? null;
}

/** Words for the parts the Dynatrace service templates use; any other part keeps its own name. */
const PART: Record<string, string> = { failure_sli: "Failed requests", rt_sli: "Slow responses", pods_sli: "No running pod while serving requests", availability_sli: "Unavailable" };
/** The named parts the indicator combines, read from its last `fieldsRemove`, and the indicator without that line. */
function partsOf(indicator: string): { body: string; parts: string[] } {
  const m = /\|\s*fieldsRemove\s+([\w\s,.]+?)\s*$/.exec(indicator.trim());
  const parts = m ? m[1].split(",").map((x) => x.trim()).filter(Boolean) : [];
  return parts.length && parts.every((p) => /_sli$/.test(p) && new RegExp(`\\b${p}\\b`).test(indicator.slice(0, m!.index))) ? { body: indicator.trim().slice(0, m!.index), parts } : { body: indicator, parts: [] };
}

/** The SLO's indicator as written, one row per service: its mean SLI, the loss charged to each part, its name and Kubernetes namespace. */
function splitQuery(indicator: string) {
  const { body, parts } = partsOf(indicator);
  const ok = (p: string) => `coalesce(${p}[], 100) >= 100`, miss = (p: string) => `coalesce(${p}[], 100) < 100`;
  const misses = parts.map((p, i) => `m${i} = arraySum(iCollectArray(if(${miss(p)}, 1, else: 0)))`);
  const losses = parts.map((p, i) => `l${i} = arraySum(iCollectArray(if(${[...parts.slice(0, i).map(ok), miss(p)].join(" and ")}, 100 - sli[], else: 0))) / arraySize(arrayRemoveNulls(sli))`);
  return { parts, query: `${body}
| fieldsAdd s = arrayAvg(sli), mid = arraySum(iCollectArray(if(sli[] > 0 and sli[] < 100, 1, else: 0)))${losses.length ? `, ${[...losses, ...misses].join(", ")}` : ""}
| lookup [
  timeseries n = sum(dt.service.request.count), by: { dt.entity.service, k8s.namespace.name }
  | filter isNotNull(k8s.namespace.name)
  | fields dt.entity.service, ns = k8s.namespace.name
], sourceField: dt.entity.service, lookupField: dt.entity.service, fields: { ns }
| fieldsAdd name = entityName(dt.entity.service)
| fields id = dt.entity.service, name, ns, s, mid, interval${parts.map((_, i) => `, l${i}, m${i}`).join("")}` };
}

const addCauses = (into: Map<string, SloCause>, list: SloCause[]) => { for (const c of list) { const x = into.get(c.key) ?? { ...c, cost: 0 }; x.cost += c.cost; into.set(c.key, x); } };
const sorted = (m: Map<string, SloCause>) => [...m.values()].filter((c) => c.cost > 1e-9).sort((a, b) => b.cost - a.cost);

async function viewOf(slo: any, now: number, segments: FilterSegment[]): Promise<SloView> {
  const c = slo.criteria?.[0] ?? {}, f = at(c.timeframeFrom, now), t = at(c.timeframeTo, now);
  const from = new Date(f).toISOString(), to = new Date(t).toISOString(), day = new Date(t - 864e5).toISOString();
  const base: SloView = { id: slo.id, name: slo.name, target: Number(c.target), warning: c.warning != null ? Number(c.warning) : null, from, to, span: spanOf(f, t),
    value: null, budget: null, status: "ERROR", recent: null, areas: [], causes: [], services: 0, listed: 0, reconciled: false, svc: [], review: null };
  const split = /dt\.entity\.service/.test(slo.customSli?.indicator ?? "") ? splitQuery(slo.customSli.indicator) : null;
  const [ev, last, rows] = await Promise.all([
    evaluate(slo.id, from, to, segments).catch((e) => ({ status: "ERROR", message: String(e?.message ?? e) })),
    t - f > 864e5 ? evaluate(slo.id, day, to, segments).catch(() => null) : Promise.resolve(null),
    split ? dql(split.query, 5000, { from, to }, segments).catch(() => null) : Promise.resolve(null)]);
  const v: SloView = { ...base, status: ev?.status ?? "ERROR", message: ev?.message, value: ev?.value ?? null, budget: ev?.errorBudget ?? null,
    recent: last?.value != null ? { value: last.value, status: last.status } : null };
  if (!rows || !split || v.value == null) return v;
  const val = rows.filter((r) => r.s != null && Number.isFinite(Number(r.s)));
  const n = val.length; if (!n) return { ...v, listed: rows.length };
  const svc = val.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id), area: String(r.ns ?? r.name ?? r.id), sli: Number(r.s),
    loss: split.parts.map((p, i) => ({ key: p, label: PART[p] ?? p.replace(/_sli$/, "").replace(/_/g, " "), cost: Number(r[`l${i}`] ?? 0) / n })) }));
  const mean = svc.reduce((a, x) => a + x.sli, 0) / n;
  // the split must add up to the platform's number; otherwise no area is charged
  if (Math.abs(mean - v.value) > 0.005) return { ...v, services: n, listed: rows.length };
  const m = new Map<string, SloArea & { cm: Map<string, SloCause> }>(), all = new Map<string, SloCause>();
  for (const x of svc) {
    const a = m.get(x.area) ?? { area: x.area, services: 0, worst: { name: x.name, sli: x.sli }, cost: 0, causes: [], cm: new Map() };
    const lost = (100 - x.sli) / n, named = x.loss.reduce((s, l) => s + l.cost, 0);
    const causes = [...x.loss, ...(lost - named > 1e-9 ? [{ key: "other", label: "Other", cost: lost - named }] : [])];
    a.services++; a.cost += lost; if (x.sli < a.worst.sli) a.worst = { name: x.name, sli: x.sli };
    addCauses(a.cm, causes); addCauses(all, causes); m.set(x.area, a);
  }
  const areas = [...m.values()].map(({ cm, ...a }) => ({ ...a, causes: sorted(cm) })).filter((a) => a.cost > 0).sort((a, b) => b.cost - a.cost);
  const ns = Number(val[0]?.interval ?? 0) / 1e6, unit = (v: number, w: string) => (v === 1 ? w : `${v} ${w}s`), slot = ns >= 864e5 ? unit(ns / 864e5, "day") : ns >= 36e5 ? unit(ns / 36e5, "hour") : ns >= 6e4 ? unit(ns / 6e4, "minute") : null;
  const review: SloReview = { equalWeight: true, excluded: rows.length - n, listed: rows.length, allOrNothing: val.every((r) => Number(r.mid ?? 1) === 0), slot,
    neverMissed: split.parts.filter((_, i) => !val.some((r) => Number(r[`m${i}`] ?? 0) > 0)).map((p) => PART[p] ?? p.replace(/_sli$/, "").replace(/_/g, " ")) };
  return { ...v, services: n, listed: rows.length, reconciled: true, svc: svc.map(({ loss: _l, ...x }) => x), areas, causes: split.parts.length ? sorted(all) : [], review };
}

const cache = new Map<string, { at: number; p: Promise<SloView[]> }>();
/** Every SLO the user can read, evaluated now within the page's segments; cached for 5 minutes. */
export function loadSlos(segments: FilterSegment[] = [], force = false): Promise<SloView[]> {
  const k = JSON.stringify(segments), hit = cache.get(k);
  if (!force && hit && Date.now() - hit.at < 300e3) return hit.p;
  const now = Math.floor(Date.now() / 6e4) * 6e4;
  const p = serviceLevelObjectivesClient.getSlos({ pageSize: 50 } as any)
    .then((r: any) => Promise.all((r?.slos ?? []).map((s: any) => viewOf(s, now, segments))))
    .then((vs) => vs.sort((a, b) => Number(b.reconciled) - Number(a.reconciled) || (Date.parse(a.to) - Date.parse(a.from)) - (Date.parse(b.to) - Date.parse(b.from))));
  cache.set(k, { at: Date.now(), p }); p.catch(() => cache.delete(k));
  return p;
}

/** The SLO the user picked on the Overview; investigations show the same one. */
const PICK = "pc.slo";
export const pickedSlo = () => { try { return localStorage.getItem(PICK) ?? ""; } catch { return ""; } };
export const pickSlo = (id: string) => { try { localStorage.setItem(PICK, id); } catch { /* private mode */ } };
export const chosen = (slos: SloView[], id = pickedSlo()) => slos.find((x) => x.id === id) ?? slos.find((x) => x.reconciled) ?? slos[0] ?? null;

/** Platform wording for the status. */
export const SLO_WORD: Record<SloView["status"], "Healthy" | "Warning" | "Critical" | "Not evaluated"> = { SUCCESS: "Healthy", WARNING: "Warning", FAILURE: "Critical", ERROR: "Not evaluated" };
/** Percentages floored, never rounded up. */
export const pct = (x: number, d = 2) => (Math.floor(x * 10 ** d + 1e-9) / 10 ** d).toFixed(d);
export const causeText = (cs: SloCause[]) => cs.map((c) => `${c.label} ${pct(c.cost)} pt`).join(" · ");

export type SloImpact = { slo: SloView; cost: number; services: { name: string; sli: number }[]; without: number };
/** What the services these problems affected cost of the SLO picked on the Overview: the same split as there. */
export async function sloImpact(problemIds: string[]): Promise<SloImpact | null> {
  const slo = chosen((await loadSlos()).filter((x) => x.reconciled)); if (!slo || !problemIds.length) return null;
  const ids = problemIds.map((x) => `"${x.replace(/[^A-Za-z0-9-]/g, "")}"`).join(", ");
  const rows = await dql(`fetch dt.davis.problems, from:now()-60d
| filter in(display_id, array(${ids}))
| expand e = affected_entity_ids
| filter startsWith(toString(e), "SERVICE-")
| summarize n = count(), by:{ e }`, 1000);
  const hit = new Set(rows.map((r) => String(r.e))), svc = slo.svc.filter((x) => hit.has(x.id));
  if (!svc.length) return null;
  const cost = svc.reduce((a, x) => a + (100 - x.sli) / slo.services, 0);
  return { slo, cost, services: svc.sort((a, b) => a.sli - b.sli).map((x) => ({ name: x.name, sli: x.sli })), without: Math.min(100, (slo.value ?? 0) + cost) };
}
