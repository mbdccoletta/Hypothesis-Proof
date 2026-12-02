// @ts-nocheck
/* RCA readiness: what this environment must collect or configure so an investigation of this problem can be proven.
   Read-only checks (DQL + effective settings). A fix is either "auto" (a settings object the user reviews and accepts)
   or "guided" (steps outside the platform). Shared by the app (SDK io) and tools/readiness-fixture.mjs (dtctl io). */

const SVC_SCHEMA = "builtin:anomaly-detection.services";
const K8S_SCHEMA = "builtin:anomaly-detection.kubernetes.workload";
const DET_SCHEMA = "builtin:davis.anomaly-detectors";
const CLOUD = { dynamodb: "DynamoDB", s3: "S3", sqs: "SQS", sns: "SNS", lambda: "Lambda", kinesis: "Kinesis", rds: "RDS", elasticache: "ElastiCache" };
const K8S_ALERTS = {
  highCpuThrottling: { label: "high CPU throttling", value: { enabled: true, configuration: { observationPeriodInMinutes: 15, samplePeriodInMinutes: 10, threshold: 50 } } },
  highMemoryUsage: { label: "memory close to the limit", value: { enabled: true, configuration: { observationPeriodInMinutes: 15, samplePeriodInMinutes: 10, threshold: 90 } } },
  oomKills: { label: "OOM kills", value: { enabled: true, configuration: { observationPeriodInMinutes: 1, samplePeriodInMinutes: 1 } } },
  containerRestarts: { label: "container restarts", value: { enabled: true, configuration: { observationPeriodInMinutes: 5, samplePeriodInMinutes: 3, threshold: 1 } } },
};

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const q = (s) => JSON.stringify(String(s));
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const anyValue = (a) => Array.isArray(a) && a.some((v) => v != null && Number(v) !== 0);

function yamlOf(obj, ind = "") {
  if (Array.isArray(obj)) return obj.map((v) => (typeof v === "object" && v ? `${ind}- ${yamlOf(v, ind + "  ").trimStart()}` : `${ind}- ${JSON.stringify(v)}`)).join("\n");
  if (obj && typeof obj === "object") return Object.entries(obj).map(([k, v]) => (v && typeof v === "object" ? (Object.keys(v).length || Array.isArray(v) ? `${ind}${k}:\n${yamlOf(v, ind + "  ")}` : `${ind}${k}: {}`) : `${ind}${k}: ${JSON.stringify(v)}`)).join("\n");
  return `${ind}${JSON.stringify(obj)}`;
}
export function dtctlCommand(fix) {
  const doc = { schemaId: fix.schemaId, scope: fix.scope, ...(fix.objectId ? { objectId: fix.objectId } : {}), value: fix.value };
  return `cat > rca-fix.yaml <<'EOF'\n${yamlOf(doc)}\nEOF\ndtctl apply -f rca-fix.yaml`;
}

/** Problem context from the Davis problem record. */
export async function problemContext(problemId, io) {
  const rec = (await io.dql(`fetch dt.davis.problems, from:now()-30d
| filter display_id == ${q(problemId)}
| sort timestamp desc | limit 1
| fields display_id, event.name, event.category, event.start, event.end, affected_entity_ids, root_cause_entity_id, k8s.cluster.name, k8s.namespace.name, k8s.workload.name`))[0];
  if (!rec) return null;
  const ids = [...new Set([...arr(rec.affected_entity_ids), ...arr(rec.root_cause_entity_id)])];
  const start = Date.parse(rec["event.start"]), end = rec["event.end"] ? Date.parse(rec["event.end"]) : start + 3600e3;
  return { problem: rec.display_id, name: rec["event.name"], category: rec["event.category"], from: iso(start - 2 * 3600e3), to: iso(Math.min(end + 1800e3, Date.now())),
    services: ids.filter((i) => i.startsWith("SERVICE-")), hosts: ids.filter((i) => i.startsWith("HOST-")),
    clusters: arr(rec["k8s.cluster.name"]), namespaces: arr(rec["k8s.namespace.name"]), workloads: arr(rec["k8s.workload.name"]) };
}

/** Dependencies seen in the agent's own queries (db.system, server.address) — used when traces are not linked to the service. */
function depsFromRun(run) {
  const out = new Set();
  for (const c of run?.claims ?? []) {
    const d = c.evidence_dql || "";
    for (const m of d.matchAll(/db\.system\s*==\s*"([^"]+)"/g)) out.add(m[1].toLowerCase());
    for (const m of d.matchAll(/server\.address[^"]*"([^"]*amazonaws\.com)"/g)) out.add(m[1].split(".")[0].toLowerCase());
    for (const m of JSON.stringify(c.verification?.sample ?? []).matchAll(/"db\.system":"([^"]+)"/g)) out.add(m[1].toLowerCase());
  }
  return [...out];
}

export async function checkReadiness(run, io) {
  const ctx = await problemContext(run.problem, io);
  if (!ctx) return { problem: run.problem, items: [], error: "Problem record not found in the last 30 days" };
  const items = [];
  const push = (it) => items.push(it);
  const W = `from:${q(ctx.from)}, to:${q(ctx.to)}`;
  const names = {};
  if (ctx.services.length) for (const r of await io.dql(`timeseries n=sum(dt.service.request.count), by:{dt.entity.service}, filter: in(dt.entity.service, {${ctx.services.map(q).join(",")}}), ${W} | fieldsAdd name=entityName(dt.entity.service) | fields dt.entity.service, name, n`)) names[r["dt.entity.service"]] = { name: r.name, n: r.n };

  // 1 · service golden signals + load spike detection
  for (const s of ctx.services) {
    const label = names[s]?.name || s;
    const has = anyValue(names[s]?.n);
    push({ id: `svc-signals-${s}`, area: "Service", title: `Request, failure and response time metrics for ${label}`, status: has ? "ok" : "missing",
      detail: has ? "Present in the problem window." : "No request data for this service in the problem window.",
      why: "Every hypothesis about this service starts from its golden signals.",
      fix: has ? null : { kind: "guided", steps: ["Check that OneAgent or OpenTelemetry instrumentation reports this service.", "Confirm the service is not excluded by a monitoring rule."] } });
    const eff = await io.effective(SVC_SCHEMA, s);
    const spikes = eff?.loadSpikes;
    if (eff) {
      const on = !!spikes?.enabled;
      const value = { ...eff, loadSpikes: { enabled: true, loadSpikePercent: 200, minutesAbnormalState: 2 } };
      const existing = await io.findObject(SVC_SCHEMA, s);
      push({ id: `svc-loadspike-${s}`, area: "Service", title: `Load spike detection for ${label}`, status: on ? "ok" : "fixable",
        detail: on ? `Enabled (${spikes.loadSpikePercent}% above baseline for ${spikes.minutesAbnormalState} min).` : "Disabled: Davis raises no event when traffic jumps, so a load spike leaves no timestamped evidence.",
        why: "Makes \"load spike\" provable and orders it against slow dependencies (cause vs effect).",
        fix: on ? null : { kind: "auto", schemaId: SVC_SCHEMA, scope: s, objectId: existing?.objectId ?? null, value,
          summary: `Enable service load spikes for ${label}: alert when load exceeds the learned baseline by 200% for 2 min.`,
          diff: [{ field: "loadSpikes.enabled", from: String(!!spikes?.enabled), to: "true" }, { field: "loadSpikes.loadSpikePercent", from: String(spikes?.loadSpikePercent ?? "—"), to: "200" }, { field: "loadSpikes.minutesAbnormalState", from: String(spikes?.minutesAbnormalState ?? "—"), to: "2" }],
          note: `${existing ? "Updates the existing" : "Creates a"} service-level setting. Dynatrace learns the load baseline over one week; past problems get no new events.` } });
    }
  }

  // 2 · dependencies: traces + cloud service metrics + a latency detector per dependency
  let deps = [];
  for (const s of ctx.services) {
    const rows = await io.dql(`fetch spans, ${W} | filter dt.entity.service == ${q(s)} and span.kind == "client" | fieldsAdd dep = lower(coalesce(db.system, rpc.service, server.address)) | filter isNotNull(dep) and not(contains(dep, "opentelemetry")) and not(contains(dep, "otlp")) and dep != "localhost" | summarize n=count(), by:{dep} | sort n desc | limit 5`);
    deps.push(...rows.map((r) => ({ service: s, dep: r.dep, n: r.n, from: "traces" })));
    if (!rows.length) push({ id: `svc-traces-${s}`, area: "Dependencies", title: `Outgoing calls traced for ${names[s]?.name || s}`, status: "partial",
      detail: "No client spans are linked to this service id, so its dependencies cannot be measured per call.",
      why: "Needed to tell a slow dependency from load on the service itself.",
      fix: { kind: "guided", steps: ["Make sure the service's traces carry the same service entity (OneAgent, or OpenTelemetry with the Dynatrace resource attributes).", "Instrument the database or cloud SDK client so client spans carry db.system / server.address."] } });
  }
  for (const d of depsFromRun(run)) if (!deps.some((x) => x.dep === d)) deps.push({ service: ctx.services[0], dep: d, from: "agent queries" });
  const cloudDeps = [...new Set(deps.map((d) => Object.keys(CLOUD).find((k) => d.dep.includes(k))).filter(Boolean))];
  for (const k of cloudDeps) {
    const rows = await io.dql(`metrics | filter contains(lower(metric.key), ${q(k)}) | fields metric.key | dedup metric.key | limit 3`);
    push({ id: `cloud-${k}`, area: "Dependencies", title: `${CLOUD[k]} metrics from the cloud provider`, status: rows.length ? "ok" : "missing",
      detail: rows.length ? `Found: ${rows.map((r) => r["metric.key"]).join(", ")}.` : `The service calls ${CLOUD[k]}, but no ${CLOUD[k]} metrics reach this environment (throttling, consumed capacity, server-side latency).`,
      why: `Decides whether ${CLOUD[k]} was the cause or just slowed down under load.`,
      fix: rows.length ? null : { kind: "guided", steps: [`In Settings → Cloud and virtualization → AWS, open the connection for this account.`, `Add ${CLOUD[k]} to the monitored services (needs read access to CloudWatch in AWS).`, "Wait one collection cycle, then run this check again."] } });
  }
  const dets = await io.listDetectors();
  for (const d of deps.filter((x) => x.from === "traces").slice(0, 3)) {
    const covered = dets.some((x) => x.query.includes(d.service) && x.query.toLowerCase().includes(d.dep));
    const label = names[d.service]?.name || d.service;
    const query = `fetch spans | filter dt.entity.service == ${q(d.service)} and span.kind == "client" | fieldsAdd dep = lower(coalesce(db.system, rpc.service, server.address)) | filter dep == ${q(d.dep)} | makeTimeseries p90 = percentile(duration, 90), interval:1m`;
    const title = `Reasoning Canvas · slow dependency ${d.dep} on ${label}`;
    push({ id: `dep-detector-${d.service}-${d.dep}`, area: "Dependencies", title: `Latency detection for ${d.dep} called by ${label}`, status: covered ? "ok" : "fixable",
      detail: covered ? "A custom detector already watches this dependency." : "No detector watches this dependency's latency, so its slowdowns have no start time of their own.",
      why: "Gives the dependency its own onset, to compare with the load and with the symptoms.",
      fix: covered ? null : { kind: "auto", schemaId: DET_SCHEMA, scope: "environment", objectId: null,
        value: { enabled: true, title, description: `p90 latency of ${d.dep} calls from ${label} above its learned baseline.`, source: "Reasoning Canvas",
          analyzer: { name: "dt.statistics.ui.anomaly_detection.AutoAdaptiveAnomalyDetectionAnalyzer", input: [
            { key: "query", value: query }, { key: "alertCondition", value: "ABOVE" }, { key: "alertOnMissingData", value: "false" }, { key: "numberOfSignalFluctuations", value: "1" },
            { key: "violatingSamples", value: "3" }, { key: "slidingWindow", value: "5" }, { key: "dealertingSamples", value: "5" }] },
          executionSettings: { actor: io.actor || "{CURRENT_USER}" },
          eventTemplate: { properties: [{ key: "dt.source_entity", value: d.service }, { key: "event.type", value: "PERFORMANCE_EVENT" }, { key: "event.name", value: title }, { key: "event.description", value: `{alert_condition} the learned baseline for ${d.dep} latency` }] } },
        summary: `Create an auto-adaptive detector on the p90 latency of ${d.dep} calls from ${label}.`, diff: [{ field: "new detector", from: "—", to: title }],
        note: "Creates one custom anomaly detector. It raises a Davis event when the p90 stays above the learned baseline for 3 of 5 minutes." } });
  }

  // 3 · Kubernetes: container metrics, limits, workload alerts, change events
  for (const ns of ctx.namespaces) {
    const wl = ctx.workloads.length ? ` and in(k8s.workload.name, {${ctx.workloads.map(q).join(",")}})` : "";
    const one = async (agg, key) => { const r = (await io.dql(`timeseries v=${agg}(${key}), filter: k8s.namespace.name == ${q(ns)}${wl}, ${W}`))[0]; return anyValue(r?.v); };
    const exists = async (key) => (await io.dql(`metrics | filter metric.key == ${q(key)} | limit 1`)).length > 0;
    const got = { ws: await one("max", "dt.kubernetes.container.memory_working_set"), thr: await one("sum", "dt.kubernetes.container.cpu_throttled") || (await exists("dt.kubernetes.container.cpu_throttled")),
      lim: await one("max", "dt.kubernetes.container.limits_memory"), cpul: await one("max", "dt.kubernetes.container.limits_cpu"),
      oom: await exists("dt.kubernetes.container.oom_kills"), rs: await exists("dt.kubernetes.container.restarts") };
    const miss = Object.entries({ "memory working set": got.ws, "CPU throttling": got.thr, "OOM kills": got.oom, restarts: got.rs }).filter(([, v]) => !v).map(([k]) => k);
    push({ id: `k8s-metrics-${ns}`, area: "Kubernetes", title: `Container metrics in ${ns}`, status: miss.length ? "missing" : "ok",
      detail: miss.length ? `Missing: ${miss.join(", ")}.` : "Memory and CPU throttling are collected; OOM kills and restarts are collected when they happen.",
      why: "Proves resource causes (limits, throttling, OOM) instead of guessing them.",
      fix: miss.length ? { kind: "guided", steps: ["Check that the Dynatrace Operator monitors this cluster with metrics enabled.", "Confirm the namespace is not excluded in the Kubernetes monitoring settings."] } : null });
    const noLim = [!got.lim && "memory", !got.cpul && "CPU"].filter(Boolean);
    push({ id: `k8s-limits-${ns}`, area: "Kubernetes", title: `Resource limits set on the workloads in ${ns}`, status: noLim.length ? "partial" : "ok",
      detail: noLim.length ? `No ${noLim.join(" or ")} limit reported: "close to the limit" cannot be measured.` : "Memory and CPU limits are reported.",
      why: "Without limits, saturation and OOM cannot be tied to configuration.",
      fix: noLim.length ? { kind: "guided", steps: ["Set resources.limits for memory and CPU in the workload spec (owned by the application team, not by Dynatrace)."] } : null });
    const ch = (await io.dql(`fetch events, from:now()-7d | filter k8s.namespace.name == ${q(ns)} and (event.name == "Deployment spec change" or event.kind == "SDLC_EVENT") | summarize spec=countIf(event.name == "Deployment spec change"), sdlc=countIf(event.kind == "SDLC_EVENT")`))[0] || {};
    ch.spec = Number(ch.spec || 0); ch.sdlc = Number(ch.sdlc || 0);
    push({ id: `changes-${ns}`, area: "Changes", title: `Change events for ${ns} (deployments, config, who made them)`, status: ch.sdlc ? "ok" : ch.spec ? "partial" : "missing",
      detail: `${ch.spec ?? 0} spec-change events and ${ch.sdlc ?? 0} deployment events with pipeline context in the last 7 days.`,
      why: "Changes are the most common root cause; the author and pipeline answer \"who changed it and why\".",
      fix: ch.sdlc ? null : { kind: "guided", steps: ["Send deployment events from your CI/CD pipeline to Dynatrace (SDLC events) with version, author and pipeline.", "Send feature-flag changes as events too (OpenFeature / flag service)."] } });
  }
  for (const cl of ctx.clusters) {
    const id = (await io.dql(`fetch dt.entity.kubernetes_cluster | filter entity.name == ${q(cl)} | fields id | limit 1`))[0]?.id;
    if (!id) continue;
    const eff = await io.effective(K8S_SCHEMA, id);
    if (!eff) continue;
    const off = Object.keys(K8S_ALERTS).filter((k) => !eff[k]?.enabled);
    const value = { ...eff }; off.forEach((k) => { value[k] = K8S_ALERTS[k].value; });
    const existing = off.length ? await io.findObject(K8S_SCHEMA, id) : null;
    push({ id: `k8s-alerts-${id}`, area: "Kubernetes", title: `Workload alerts on cluster ${cl}`, status: off.length ? "fixable" : "ok",
      detail: off.length ? `Off: ${off.map((k) => K8S_ALERTS[k].label).join(", ")}.` : "Throttling, memory, OOM and restart alerts are on.",
      why: "Each alert is a timestamped event the investigation can cite as proof.",
      fix: off.length ? { kind: "auto", schemaId: K8S_SCHEMA, scope: id, objectId: existing?.objectId ?? null, value,
        summary: `Turn on ${off.map((k) => K8S_ALERTS[k].label).join(", ")} for workloads in ${cl}.`,
        diff: off.map((k) => ({ field: `${k}.enabled`, from: "false", to: "true" })), note: `${existing ? "Updates the existing" : "Creates a"} cluster-level setting. Thresholds use the platform defaults.` } : null });
  }

  // 4 · hosts (disk, process)
  if (ctx.hosts.length && /disk/i.test(ctx.name || "")) push({ id: "host-disk-dirs", area: "Host", title: "Disk usage per directory", status: "missing",
    detail: "The platform sees the disk is full but not which directory grew.", why: "Without it the cause of a full disk cannot be proven, only guessed.",
    fix: { kind: "guided", steps: ["Ship a periodic `du` summary of the largest directories as logs, or install a filesystem extension.", "Then the investigation can measure which directory grew and when."] } });

  // 5 · what the agent looked for and did not exist
  const unknown = [...new Set((run.claims ?? []).flatMap((c) => c.verification?.unknown_metrics ?? []))];
  for (const m of unknown) {
    const stem = m.split(".").pop().replace(/_(time|seconds|ms|total|count|percent|rate)$/, "");
    const alt = (await io.dql(`metrics | filter contains(metric.key, ${q(stem)}) | fields metric.key | dedup metric.key | limit 5`)).map((r) => r["metric.key"]);
    push({ id: `agent-metric-${m}`, area: "Agent queries", title: `The agent queried ${m}, which does not exist here`, status: "info",
      detail: alt.length ? `Existing metrics with a similar name: ${alt.join(", ")}.` : "No metric with a similar name exists in this environment.",
      why: "An empty result from a metric that does not exist proves nothing; the hypothesis it was used against stays open.", fix: null });
  }
  const order = { fixable: 0, missing: 1, partial: 2, info: 3, ok: 4 };
  items.sort((a, b) => order[a.status] - order[b.status]);
  return { problem: ctx.problem, context: ctx, items, checkedAt: new Date().toISOString() };
}
