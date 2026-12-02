import { analyzersClient } from "@dynatrace-sdk/client-davis-analyzers";
import { NO_IMPACT_FILTER, type ImpactFilter } from "./incidents";

/** Davis seasonal baseline (the model custom anomaly detectors use) on problem counts. The usual range and every violation come from Davis;
    the app only builds the series query and draws the result. */
export const ANALYZER = "dt.statistics.anomaly_detection.SeasonalBaselineAnomalyDetectionAnalyzer";
export const DAVIS_DEFAULT_TOLERANCE = 4;

export type DSeries = { dims: Record<string, string>; start: number; step: number; values: (number | null)[]; lower: (number | null)[] | null; upper: (number | null)[] | null; alerts: { from: number; to: number; violations: number }[] };
export type DResult = { series: DSeries[]; notes: string[] };

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** Problem counts per window, optionally split by category and area. The area follows the app's rule: namespace (in namespace mode), then root cause, then first affected entity. */
export function problemSeriesQuery(o: { bucketHours: number; mode: "namespace" | "entity"; split: boolean; cats?: string[]; areas?: string[]; entityIds?: string[]; impact?: ImpactFilter }) {
  const f = o.impact ?? NO_IMPACT_FILTER;
  const area = o.mode === "namespace" ? `coalesce(arrayFirst(ns), ns, rc, arrayFirst(af), af, "Environment-wide")` : `coalesce(rc, arrayFirst(af), af, "Environment-wide")`;
  return `fetch dt.davis.problems
| filter not(dt.davis.is_duplicate)
| summarize {s = min(event.start), cat = takeLast(event.category), ns = takeLast(k8s.namespace.name), rc = takeLast(root_cause_entity_name), af = takeLast(affected_entity_names), users = takeMax(dt.davis.affected_users_count), ids = takeLast(affected_entity_ids), sev = min(toLong(event.severity)), imp = takeLast(dt.davis.impact_level)}, by:{display_id}
| fieldsAdd area = toString(${area})${f.minUsers ? `\n| filter coalesce(users, 0) >= ${f.minUsers}` : ""}${f.minEnts ? `\n| filter coalesce(arraySize(ids), 0) >= ${f.minEnts}` : ""}${f.sevs.length ? `\n| filter in(coalesce(sev, 0), {${f.sevs.join(", ")}})` : ""}${f.impacts.length ? `\n| fieldsAdd impS = toString(imp)\n| filter ${f.impacts.map((i) => `contains(impS, ${q(`"${i}"`)})`).join(" or ")}` : ""}${o.cats?.length ? `\n| filter in(cat, {${o.cats.map(q).join(", ")}})` : ""}${o.areas?.length ? `\n| filter in(area, {${o.areas.map(q).join(", ")}})` : ""}${o.entityIds ? `\n| filter iAny(in(ids[], {${(o.entityIds.length ? o.entityIds : ["none"]).map(q).join(", ")}}))` : ""}
| makeTimeseries n = count(default: 0)${o.split ? ", by:{cat, area}" : ""}, interval: ${o.bucketHours}h, time: toTimestamp(s)`;
}

const ns = (v: unknown) => Number(v) / 1e6; // the analyzer reports the interval in nanoseconds
const cache = new Map<string, { at: number; p: Promise<DResult> }>();
export function seasonalBaseline(query: string, from: number, to: number, tolerance: number): Promise<DResult> {
  const k = JSON.stringify([query, Math.floor(from / 6e4), Math.floor(to / 6e4), tolerance]), hit = cache.get(k);
  if (hit && Date.now() - hit.at <= 300000) return hit.p;
  const p = (async () => {
    const body: any = {
      timeSeriesData: { expression: query, timeframe: { startTime: new Date(from).toISOString(), endTime: new Date(to).toISOString() } },
      extendedOutput: true, tolerance, alertCondition: "OUTSIDE", violatingSamples: 1, slidingWindow: 1, dealertingSamples: 1,
      generalParameters: { resolveDimensionalQueryData: true },
    };
    const started = await analyzersClient.executeAnalyzer({ analyzerName: ANALYZER, body, timeoutSeconds: 60 });
    let res: any = started.result;
    while (res?.executionStatus === "RUNNING" && started.requestToken) {
      await new Promise((r) => setTimeout(r, 1000));
      res = (await analyzersClient.pollAnalyzerExecution({ analyzerName: ANALYZER, requestToken: started.requestToken })).result ?? res;
    }
    if (!res || res.resultStatus === "FAILED") throw new Error((res?.logs ?? []).map((l: any) => l.message).join(" · ") || "Davis analyzer failed");
    const series: DSeries[] = [];
    for (const o of res.output ?? []) {
      if (o.analysisStatus !== "OK") continue;
      const rec = o.analyzedTimeSeriesQuery?.expression?.records?.[0]; if (!rec) continue;
      const dims: Record<string, string> = {}; for (const [k2, v] of Object.entries(rec)) if (!["timeframe", "interval", "n"].includes(k2)) dims[k2] = String(v);
      const b = (side: string) => (o.anomalyDetectorBounds?.records ?? []).find((r: any) => r["dt.davis.anomaly_detection"] === side)?.n ?? null;
      series.push({ dims, start: Date.parse(rec.timeframe.start), step: ns(rec.interval), values: rec.n ?? [], lower: b("lower"), upper: b("upper"),
        alerts: (o.raisedAlerts ?? []).map((a: any) => ({ from: Date.parse(a.timeframe.startTime), to: Date.parse(a.timeframe.endTime), violations: Number(a.numberOfViolations ?? 0) })) });
    }
    return { series, notes: [...new Set((res.logs ?? []).filter((l: any) => l.level !== "INFO" || /enough|distinct|insufficient/i.test(String(l.message))).map((l: any) => String(l.message)))] as string[] };
  })();
  p.catch(() => cache.delete(k)); cache.set(k, { at: Date.now(), p });
  if (cache.size > 20) cache.delete(cache.keys().next().value as string);
  return p;
}

/** Where a value sits against the Davis bounds of its window. */
export const stateOf = (v: number, lo: number | null | undefined, hi: number | null | undefined) =>
  hi == null ? "none" : v > hi ? "above" : lo != null && lo > 0 && v < lo ? "below" : "within";
