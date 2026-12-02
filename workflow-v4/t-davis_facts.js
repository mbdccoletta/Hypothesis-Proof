//LIB
import { analyzersClient } from "@dynatrace-sdk/client-davis-analyzers";
// Deterministic facts for the investigation: when each signal of the problem started to deviate (Davis anomaly detection)
// and which changes the platform recorded. No generative AI. Never fails the workflow: on error it says so in facts_text.
const AD = "dt.statistics.anomaly_detection.AutoAdaptiveAnomalyDetectionAnalyzer";
const ST = "dt.statistics.anomaly_detection.StaticThresholdAnomalyDetectionAnalyzer";
async function analyze(name, query, from, to, extra) {
  const body = { timeSeriesData: { expression: query }, generalParameters: { timeframe: { startTime: from, endTime: to } }, ...(extra || {}) };
  let r = await analyzersClient.executeAnalyzer({ analyzerName: name, body, timeoutSeconds: 60 });
  let n = 0; while (r.requestToken && r.result?.executionStatus !== "COMPLETED" && n < 20) { r = await analyzersClient.pollAnalyzerExecution({ analyzerName: name, requestToken: r.requestToken, timeoutSeconds: 30 }); n++; }
  return r.result;
}
const q = (s) => JSON.stringify(String(s));
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
export default async function ({ execution_id }) {
  const errors = [];
  try {
    const p = (await taskResult(execution_id, "get_problem")).result?.records?.[0] ?? {};
    const start = toMs(p["event.start"]), end = p["event.end"] ? toMs(p["event.end"]) : start + 3600e3;
    const from = new Date(start - 2 * 3600e3).toISOString(), to = new Date(Math.min(end + 1800e3, Date.now())).toISOString();
    const winFrom = new Date(start - 3600e3).toISOString(), winTo = to;
    const W = `from:${q(from)}, to:${q(to)}, interval:1m`;
    const ids = [...new Set([...arr(p.affected_entity_ids), ...arr(p.root_cause_entity_id)])];
    const services = ids.filter((i) => String(i).startsWith("SERVICE-")).slice(0, 3);
    const ns = arr(p["k8s.namespace.name"])[0], wls = arr(p["k8s.workload.name"]);
    const jobs = [];
    const names = {};
    if (services.length) { const r = await runDql(`timeseries n=sum(dt.service.request.count), by:{dt.entity.service}, filter: in(dt.entity.service, {${services.map(q).join(",")}}), from:${q(from)}, to:${q(to)} | fieldsAdd name=entityName(dt.entity.service) | fields dt.entity.service, name`); for (const x of r?.records ?? []) names[x["dt.entity.service"]] = x.name; }
    for (const s of services) {
      const nm = names[s] || s;
      jobs.push({ label: `Requests to ${nm}`, category: "load", entity: s, analyzer: AD, condition: "ABOVE", query: `timeseries v=sum(dt.service.request.count), filter: dt.entity.service==${q(s)}, ${W}` });
      jobs.push({ label: `Failures on ${nm}`, category: "symptom", entity: s, analyzer: AD, condition: "ABOVE", query: `timeseries v=sum(dt.service.request.failure_count), filter: dt.entity.service==${q(s)}, ${W}` });
      jobs.push({ label: `p90 response time of ${nm}`, category: "symptom", entity: s, analyzer: AD, condition: "ABOVE", query: `timeseries v=percentile(dt.service.request.response_time, 90), filter: dt.entity.service==${q(s)}, ${W}` });
      // dependencies: client spans of the service (by entity id, or by the first word of its name when traces are not linked)
      let filt = `dt.entity.service == ${q(s)}`;
      const probe = await runDql(`fetch spans, from:${q(from)}, to:${q(to)} | filter ${filt} and span.kind == "client" | limit 1`);
      if (!(probe?.records ?? []).length && nm) filt = `contains(dt.service.name, ${q(String(nm).split(/[\s\-_.]/)[0].toLowerCase())})`;
      jobs.push({ label: `Dependency p90 latency from ${nm}`, category: "dependency", entity: s, analyzer: AD, condition: "ABOVE",
        query: `fetch spans, from:${q(from)}, to:${q(to)} | filter ${filt} and span.kind == "client" | fieldsAdd dep = lower(coalesce(db.system, rpc.service, server.address)) | filter isNotNull(dep) and not(contains(dep, "opentelemetry")) and dep != "localhost" | makeTimeseries v = percentile(duration, 90), by:{dep}, interval:1m | sort arrayMax(v) desc | limit 4` });
    }
    if (ns) {
      const wf = wls.length ? ` and in(k8s.workload.name, {${wls.map(q).join(",")}})` : "";
      jobs.push({ label: `CPU throttling in ${ns}`, category: "resource", entity: ns, analyzer: AD, condition: "ABOVE", query: `timeseries v=sum(dt.kubernetes.container.cpu_throttled), by:{k8s.workload.name}, filter: k8s.namespace.name == ${q(ns)}${wf}, ${W}` });
      jobs.push({ label: `Memory as % of limit in ${ns}`, category: "resource", entity: ns, analyzer: ST, condition: "ABOVE ≥90%", extra: { threshold: 90, alertCondition: "ABOVE" },
        query: `timeseries {ws=max(dt.kubernetes.container.memory_working_set), lim=max(dt.kubernetes.container.limits_memory)}, by:{k8s.workload.name}, filter: k8s.namespace.name == ${q(ns)}${wf}, ${W} | fieldsAdd v = 100 * ws[] / lim[] | fields timeframe, interval, k8s.workload.name, v` });
      jobs.push({ label: `Container restarts in ${ns}`, category: "crash", entity: ns, analyzer: ST, condition: "ABOVE >0", extra: { threshold: 0, alertCondition: "ABOVE" }, query: `timeseries v=sum(dt.kubernetes.container.restarts, default:0), by:{k8s.workload.name}, filter: k8s.namespace.name == ${q(ns)}${wf}, ${W}` });
    }
    const facts = [];
    for (let i = 0; i < jobs.length; i += 3) {
      const part = await Promise.all(jobs.slice(i, i + 3).map(async (j) => {
        try {
          const found = factsFromAnalyzer(j, await analyze(j.analyzer, j.query, from, to, j.extra), winFrom, winTo);
          const recs = (await runDql(j.query))?.records ?? [];
          return [...found.filter((f) => f.kind === "anomaly"), ...quietFacts(j, recs, new Set(found.filter((f) => f.kind === "anomaly").map((f) => f.signal)))];
        }
        catch (e) { errors.push(`${j.label}: ${String(e?.body?.error?.message ?? e?.message ?? e).slice(0, 120)}`); return []; }
      }));
      part.forEach((x) => facts.push(...x));
    }
    // changes the platform recorded (not AI): deployment spec changes and pipeline events
    if (ns || services.length) {
      const scope = ns ? `k8s.namespace.name == ${q(ns)}` : `in(dt.entity.service, {${services.map(q).join(",")}})`;
      const ev = await runDql(`fetch events, from:${q(winFrom)}, to:${q(to)} | filter ${scope} and (event.name == "Deployment spec change" or event.kind == "SDLC_EVENT" or event.type == "CUSTOM_CONFIGURATION") | summarize {first = min(coalesce(event.start, timestamp)), n = count()}, by:{event.name, k8s.workload.name}`);
      for (const r of ev?.records ?? []) facts.push({ kind: "change", category: "config", signal: `${r["event.name"]}${r["k8s.workload.name"] ? ` on ${r["k8s.workload.name"]}` : ""}`, entity: ns || services[0], onset: new Date(toMs(r.first)).toISOString(), count: Number(r.n), analyzer: "platform events" });
    }
    facts.sort((a, b) => (a.onset ? toMs(a.onset) : Infinity) - (b.onset ? toMs(b.onset) : Infinity));
    facts.forEach((f, i) => { f.id = `F${i + 1}`; });
    const text = facts.length ? factsText(facts) : "No signals could be analyzed for this problem.";
    log("davis", { facts: facts.length, errors });
    return { facts, errors, window: { from, to }, facts_text: text + (errors.length ? `\nNot analyzed: ${errors.join("; ")}` : "") };
  } catch (e) {
    const msg = String(e?.message ?? e).slice(0, 200);
    return { facts: [], errors: [msg], facts_text: `Davis facts unavailable: ${msg}` };
  }
}
