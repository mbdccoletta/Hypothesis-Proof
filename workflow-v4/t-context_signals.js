//LIB
import { analyzersClient } from "@dynatrace-sdk/client-davis-analyzers";
import { serviceLevelObjectivesClient, serviceLevelObjectivesEvaluationClient } from "@dynatrace-sdk/client-service-level-objectives";
// Context signals for the SRE Agent, from the platform, no generative AI: Davis anomaly detection run on demand,
// user-defined anomaly detectors, Davis alerts, Kubernetes events, SLOs of the affected services and recorded changes.
// They are context, not a verdict. Never fails the workflow: on error it says so in facts_text.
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
          return [...found.filter((f) => f.kind === "anomaly"), ...quietFacts(j, recs, new Set(found.filter((f) => f.kind === "anomaly").map((f) => f.signal)))].map((f) => ({ ...f, source: "davis_ad" }));
        }
        catch (e) { errors.push(`${j.label}: ${String(e?.body?.error?.message ?? e?.message ?? e).slice(0, 120)}`); return []; }
      }));
      part.forEach((x) => facts.push(...x));
    }
    // Davis events in the window: user-defined anomaly detectors, Davis alerts, Kubernetes events, ingested events (AI output excluded)
    try {
      const scopeIds = [...ids, ...services];
      const scope = [scopeIds.length ? `in(dt.source_entity, {${scopeIds.map(q).join(",")}})` : null, ns ? `k8s.namespace.name == ${q(ns)}` : null, `dt.settings.schema_id == "builtin:davis.anomaly-detectors"`].filter(Boolean).join(" or ");
      const ev = await runDql(`fetch dt.davis.events, from:${q(winFrom)}, to:${q(to)}
| filter event.kind == "DAVIS_EVENT" and event.type != "PROBLEM_UPDATE" and not(matchesPhrase(event.name, "Dynatrace Intelligence"))
| filter ${scope}
| filter not(matchesPhrase(event.name, "already present on machine")) and not(startsWith(event.name, "Created container")) and not(startsWith(event.name, "Started container")) and not(startsWith(event.name, "Pulling image")) and not(startsWith(event.name, "Successfully pulled")) and not(startsWith(event.name, "Successfully assigned"))
${wls.length ? `| filter isNull(k8s.workload.name) or in(k8s.workload.name, {${wls.map(q).join(",")}})` : ""}
| summarize {first = min(event.start), n = count(), detector = takeFirst(dt.settings.object_summary), schema = takeFirst(dt.settings.schema_id), provider = takeFirst(event.provider), category = takeFirst(event.category), status = takeLast(event.status), scoped = countIf(${scopeIds.length ? `in(dt.source_entity, {${scopeIds.map(q).join(",")}})` : "false"}${ns ? ` or k8s.namespace.name == ${q(ns)}` : ""})}, by:{event.name, event.type}
| sort first asc | limit 60`);
      const pStart = start - 1800e3;
      for (const r of ev?.records ?? []) {
        const provider = String(r.provider || ""), user = r.schema === "builtin:davis.anomaly-detectors";
        // environment-wide user detectors only when they started around the problem
        if (user && !Number(r.scoped) && !(toMs(r.first) >= pStart && toMs(r.first) <= end)) continue;
        const source = user ? "user_detector" : /KUBERNETES_(EVENT|INFERRED)/.test(provider) ? "k8s_event" : provider === "EVENTS_REST_API_INGEST" ? "ingested" : provider === "METRIC_EVENTS" ? "custom_alert" : "davis_alert";
        facts.push({ kind: "event", source, category: String(r.category || r["event.type"] || "").toLowerCase(), signal: user && r.detector ? `${r.detector}: ${r["event.name"]}` : String(r["event.name"]),
          onset: new Date(toMs(r.first)).toISOString(), count: Number(r.n), detail: r.status === "ACTIVE" ? "still active" : "", analyzer: provider });
      }
    } catch (e) { errors.push(`Davis events: ${String(e?.message ?? e).slice(0, 120)}`); }
    // SLOs whose indicator is per service: evaluated during the problem and at the same time the day before
    try {
      if (services.length) {
        const list = (await serviceLevelObjectivesClient.getSlos({ pageSize: 100 })).slos ?? [];
        const pFrom = new Date(start).toISOString(), pTo = new Date(Math.min(end, Date.now())).toISOString();
        const dayBefore = { from: new Date(start - 86400e3).toISOString(), to: new Date(Math.min(end, Date.now()) - 86400e3).toISOString() };
        for (const slo of list.filter((x) => (x.customSli?.indicator ?? "").includes("dt.entity.service")).slice(0, 5)) {
          const sli = async (tf) => { const r = await runDql(`${slo.customSli.indicator}\n| filter in(dt.entity.service, {${services.map(q).join(",")}})`, tf);
            const out = {}; for (const x of r?.records ?? []) { const v = (Array.isArray(x.sli) ? x.sli : [x.sli]).filter((y) => y != null).map(Number); if (v.length) out[x["dt.entity.service"]] = v.reduce((a, b) => a + b, 0) / v.length; } return out; };
          const during = await sli({ from: pFrom, to: pTo }), before = await sli(dayBefore);
          const target = Number(slo.criteria?.[0]?.target);
          if (!Object.keys(during).length) facts.push({ kind: "slo_na", source: "slo", category: "slo", signal: `"${slo.name}" has no value for the affected services`, onset: null, analyzer: "SLO indicator" });
          for (const s of Object.keys(during)) facts.push({ kind: "slo", source: "slo", category: "slo", signal: `"${slo.name}" on ${names[s] || s}`, onset: pFrom, during: during[s], before: before[s] ?? null, target: isNaN(target) ? null : target, analyzer: "SLO indicator" });
        }
      }
    } catch (e) { errors.push(`SLOs: ${String(e?.message ?? e).slice(0, 120)}`); }
    // every other SLO (templates included), evaluated by the platform during the problem and the day before; kept only when it changed
    try {
      const list = (await serviceLevelObjectivesClient.getSlos({ pageSize: 100 })).slos ?? [];
      const others = list.filter((x) => !(services.length && (x.customSli?.indicator ?? "").includes("dt.entity.service"))).slice(0, 10);
      const evalSlo = async (id, a, b) => { let r = await serviceLevelObjectivesEvaluationClient.startSloEvaluation({ body: { id, customTimeframe: { timeframeFrom: a, timeframeTo: b }, requestTimeoutMilliseconds: 10000 } });
        let n = 0; while (!r.evaluationResults && r.evaluationToken && n < 10) { r = await serviceLevelObjectivesEvaluationClient.pollSloEvaluation({ evaluationToken: r.evaluationToken, requestTimeoutMilliseconds: 5000 }); n++; }
        return (r.evaluationResults ?? [])[0] ?? null; };
      const pFrom = new Date(start).toISOString(), pTo = new Date(Math.min(end, Date.now())).toISOString();
      for (const slo of others) {
        const d = await evalSlo(slo.id, pFrom, pTo), b = await evalSlo(slo.id, new Date(start - 86400e3).toISOString(), new Date(Math.min(end, Date.now()) - 86400e3).toISOString());
        if (!d || d.status === "ERROR" || d.value == null) continue;
        const changed = !b || b.status !== d.status || (b.value != null && Math.abs(b.value - d.value) >= 5);
        if (!changed) continue;
        facts.push({ kind: "slo_eval", source: "slo", category: "slo", signal: `"${slo.name}"`, onset: pFrom, during: d.value, status: d.status, error_budget: d.errorBudget ?? null, before: b?.value ?? null, before_status: b?.status ?? null, target: Number(slo.criteria?.[0]?.target) || null, analyzer: "SLO evaluation" });
      }
    } catch (e) { errors.push(`SLO evaluation: ${String(e?.message ?? e).slice(0, 120)}`); }
    // changes the platform recorded (not AI): deployment spec changes and pipeline events
    if (ns || services.length) {
      const scope = [ns ? `k8s.namespace.name == ${q(ns)}` : null, ids.length ? `in(dt.source_entity, {${ids.map(q).join(",")}})` : null].filter(Boolean).join(" or ");
      const ev = await runDql(`fetch events, from:${q(winFrom)}, to:${q(to)} | filter (${scope}) and (event.name == "Deployment spec change" or event.type == "CUSTOM_DEPLOYMENT" or event.type == "CUSTOM_CONFIGURATION") | summarize {first = min(coalesce(event.start, timestamp)), n = count()}, by:{event.name, k8s.workload.name}`);
      for (const r of ev?.records ?? []) facts.push({ kind: "change", source: "change", category: "config", signal: `${r["event.name"]}${r["k8s.workload.name"] ? ` on ${r["k8s.workload.name"]}` : ""}`, entity: ns || services[0], onset: new Date(toMs(r.first)).toISOString(), count: Number(r.n), analyzer: "platform events" });
    }
    // CI/CD deployments and pipelines with no topology link: matched by the name of the affected service, workload or namespace
    try {
      const toks = new Set();
      for (const v of [...Object.values(names), ...wls, ns]) { if (!v) continue; const w = String(v).toLowerCase().split(/\s+/)[0]; if (w.length >= 4) toks.add(w); const h = w.split(/[-_.]/)[0]; if (h.length >= 5) toks.add(h); }
      if (toks.size) {
        const keyExpr = `lower(concat(coalesce(toString(service), ""), " ", coalesce(toString(vcs.repository.name), ""), " ", coalesce(toString(cicd.pipeline.name), ""), " ", coalesce(toString(ext.repo), ""), " ", coalesce(toString(deployment.name), "")))`;
        const sd = await runDql(`fetch events, from:${q(new Date(start - 2 * 3600e3).toISOString())}, to:${q(new Date(Math.min(end, Date.now())).toISOString())}
| filter event.kind == "SDLC_EVENT" and in(event.category, {"deployment", "pipeline"})
| fieldsAdd k = ${keyExpr}
| filter ${[...toks].slice(0, 8).map((t) => `contains(k, ${q(t)})`).join(" or ")}
| summarize {first = min(coalesce(event.start, timestamp)), n = count(), status = takeLast(event.status), env = takeFirst(environment)}, by:{event.provider, event.category, name = coalesce(service, vcs.repository.name, cicd.pipeline.name, deployment.name)}
| sort first asc | limit 15`);
        for (const r of sd?.records ?? []) facts.push({ kind: "change", source: "deploy", category: String(r["event.category"] || "deployment"), signal: `${r["event.provider"]} ${r["event.category"]}: ${r.name}${r.env ? ` (${r.env})` : ""}`,
          onset: new Date(toMs(r.first)).toISOString(), count: Number(r.n), detail: "possibly related: matched by name, not by topology", analyzer: "SDLC events" });
      }
    } catch (e) { errors.push(`CI/CD events: ${String(e?.message ?? e).slice(0, 120)}`); }
    // drop change events already listed as Kubernetes events with the same name
    // keep the most useful 25: Davis anomaly detection, Davis alerts, user detectors, changes, then Kubernetes events by volume, then SLOs
    const PRI = { davis_ad: 0, davis_alert: 1, custom_alert: 1, user_detector: 1, change: 2, deploy: 2, ingested: 3, k8s_event: 4, slo: 5 };
    const keep = [...facts].sort((a, b) => (PRI[a.source] ?? 6) - (PRI[b.source] ?? 6) || (b.count || 0) - (a.count || 0)).slice(0, 25);
    facts.length = 0; facts.push(...keep);
    facts.sort((a, b) => (a.kind.startsWith("slo")) - (b.kind.startsWith("slo")) || (a.onset ? toMs(a.onset) : Infinity) - (b.onset ? toMs(b.onset) : Infinity));
    facts.forEach((f, i) => { f.id = `F${i + 1}`; });
    const text = facts.length ? factsText(facts) : "No context signals were found for this problem.";
    log("context", { facts: facts.length, bySource: facts.reduce((m, f) => ((m[f.source] = (m[f.source] || 0) + 1), m), {}), errors });
    return { facts, errors, window: { from, to }, facts_text: text + (errors.length ? `\nNot analyzed: ${errors.join("; ")}` : "") };
  } catch (e) {
    const msg = String(e?.message ?? e).slice(0, 200);
    return { facts: [], errors: [msg], facts_text: `Context signals unavailable: ${msg}` };
  }
}
