import { analyzersClient } from "@dynatrace-sdk/client-davis-analyzers";
import type { Incident } from "./incidents";

/**
 * Heading to a limit: the Davis forecast (the same analyzer Notebooks and Dashboards use) on the resources that have one.
 * Only what is still below its limit and that Davis forecasts to reach it within 7 days; what already sits at the limit
 * is covered by the Davis "close to limits" warnings. The app only builds the queries and reads Davis' answer.
 */
const ANALYZER = "dt.statistics.GenericForecastAnalyzer";
const HORIZON = 168; // hours (7 days at 1 h)
type Spec = { key: string; what: string; limit: number; unit: string; query: string; name: (r: any) => { ns: string | null; entity: string } };
// series with most of their recent history present: Davis needs it, and a host that stopped reporting is not heading anywhere
const FRESH = "arraySize(arrayRemoveNulls(v)) >= 0.8 * arraySize(v)";
const SPECS: Spec[] = [
  { key: "disk", what: "Disk", limit: 95, unit: "% used",
    query: `timeseries v = avg(dt.host.disk.used.percent), by:{dt.entity.host, dt.entity.disk}, from:now()-14d, interval:1h
| filter ${FRESH} and arrayLast(v) >= 60 and arrayLast(v) < 95
| fieldsAdd host = entityName(dt.entity.host), disk = entityName(dt.entity.disk, type:"dt.entity.disk")
| sort arrayLast(v) desc | limit 15`,
    name: (r) => ({ ns: null, entity: `${r.host ?? r["dt.entity.host"]}${r.disk ? ` ${r.disk}` : ""}` }) },
  { key: "memory", what: "Memory", limit: 100, unit: "% of its limit",
    query: `timeseries {ws = avg(dt.kubernetes.container.memory_working_set), lim = avg(dt.kubernetes.container.limits_memory)}, by:{k8s.namespace.name, k8s.workload.name, k8s.container.name}, from:now()-14d, interval:1h
| filter arrayLast(lim) > 0
| fieldsAdd v = 100 * ws[] / lim[]
| fieldsRemove ws, lim
| filter ${FRESH} and arrayLast(v) >= 60 and arrayLast(v) < 100
| sort arrayLast(v) desc | limit 15`,
    name: (r) => ({ ns: r["k8s.namespace.name"] ? String(r["k8s.namespace.name"]) : null, entity: String(r["k8s.workload.name"] ?? r["k8s.container.name"] ?? "workload") }) },
];

async function forecast(query: string): Promise<any[]> {
  const started = await analyzersClient.executeAnalyzer({ analyzerName: ANALYZER, body: { timeSeriesData: { expression: query }, forecastHorizon: HORIZON } as any, timeoutSeconds: 60 });
  let res: any = started.result;
  while (res?.executionStatus === "RUNNING" && started.requestToken) {
    await new Promise((r) => setTimeout(r, 1000));
    res = (await analyzersClient.pollAnalyzerExecution({ analyzerName: ANALYZER, requestToken: started.requestToken })).result ?? res;
  }
  return res?.output ?? [];
}

let cache: { at: number; p: Promise<Incident[]> } | null = null;
/** Resources Davis forecasts to reach their limit within 7 days, as incidents of category LIMIT (t = when it is forecast to cross). */
export function headingToLimits(): Promise<Incident[]> {
  if (cache && Date.now() - cache.at < 30 * 6e4) return cache.p;
  const p = (async () => {
    const out: Incident[] = [];
    for (const s of SPECS) {
      let res: any[] = []; try { res = await forecast(s.query); } catch { continue; }
      for (const o of res) {
        if (o.analysisStatus !== "OK") continue;
        const rec = o.analyzedTimeSeriesQuery?.expression?.records?.[0] ?? {}, v: (number | null)[] = rec.v ?? [];
        const fr = o.timeSeriesDataWithPredictions?.records?.[0] ?? {}, pt: (number | null)[] = fr["dt.davis.forecast:point"] ?? [];
        const now = [...v].reverse().find((x) => x != null) ?? null, at = pt.findIndex((x) => x != null && x >= s.limit);
        if (now == null || now >= s.limit || at < 0) continue;
        const start = Date.parse(fr.timeframe?.start ?? ""), step = Number(fr.interval ?? 3.6e12) / 1e6, t = (isNaN(start) ? Date.now() : start) + at * step;
        const { ns, entity } = s.name(rec);
        out.push({ id: `lim|${s.key}|${entity}`, cat: "LIMIT" as any, name: `${s.what} heading to ${s.limit}${s.unit.startsWith("%") ? "" : " "}${s.unit}`, t: Date.now(), open: true,
          ns, entity, problem: false, users: 0, ents: 1, sev: null, impact: [], end: t, ids: [], names: [entity], n: 1,
          now: Math.round(now * 10) / 10, limit: s.limit, eta: t, unit: s.unit } as any);
      }
    }
    return out;
  })();
  cache = { at: Date.now(), p }; p.catch(() => { cache = null; });
  return p;
}
