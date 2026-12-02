import { executionsClient } from "@dynatrace-sdk/client-automation";
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { analyzersClient } from "@dynatrace-sdk/client-davis-analyzers";
import { serviceLevelObjectivesClient, serviceLevelObjectivesEvaluationClient } from "@dynatrace-sdk/client-service-level-objectives";
const SCAN_LIMIT_GB = 25;
const MAXSTEP = /maximum number of steps/i;
async function taskResult(execution_id, id) {
  try { const t = await executionsClient.getTaskExecution({ executionId: execution_id, id }); return { state: t.state, result: t.result }; }
  catch (e) { return { state: "MISSING", result: null, error: String(e?.message ?? e) }; }
}
function iterations(r) {
  if (r == null) return [];
  if (Array.isArray(r)) return r;
  for (const k of ["results", "items", "iterations", "loopResults"]) if (Array.isArray(r[k])) return r[k];
  return [r];
}
function textOf(x) { return typeof x === "string" ? x : (x?.text ?? x?.result?.text ?? ""); }
function extractJson(text) {
  if (!text || MAXSTEP.test(text) && !/```json/i.test(text)) return null;
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : (text.match(/\{[\s\S]*\}/) || [null])[0];
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function runDql(query, tf) {
  let res = await queryExecutionClient.queryExecute({ body: { query, requestTimeoutMilliseconds: 60000, maxResultRecords: 500, defaultScanLimitGbytes: SCAN_LIMIT_GB, ...(tf ? { defaultTimeframeStart: tf.from, defaultTimeframeEnd: tf.to } : {}) } });
  let n = 0; while (res.state !== "SUCCEEDED" && res.requestToken && n < 20) { res = await queryExecutionClient.queryPoll({ requestToken: res.requestToken, requestTimeoutMilliseconds: 5000 }); n++; }
  if (res.state !== "SUCCEEDED") throw new Error(`query state ${res.state}`);
  return res.result;
}
const toMs = (v) => (v == null ? NaN : typeof v === "number" ? v : Date.parse(String(v).replace(/(\.\d{3})\d+/, "$1")));
function pointsOf(records, field) {
  const pts = [];
  for (const r of records) { const v = r[field];
    if (Array.isArray(v)) { const s = toMs(r.timeframe?.start), st = r.interval ? Number(r.interval) / 1e6 : NaN; v.forEach((x, i) => { if (x != null && !isNaN(Number(x))) pts.push({ t: s + i * st, v: Number(x) }); }); }
    else if (v != null && !isNaN(Number(v))) pts.push({ t: toMs(r.timestamp ?? r["event.start"] ?? r.timeframe?.start), v: Number(v) }); }
  return pts;
}
const AGG = { max: (a) => Math.max(...a), min: (a) => Math.min(...a), sum: (a) => a.reduce((s, x) => s + x, 0), avg: (a) => a.reduce((s, x) => s + x, 0) / a.length, first: (a) => a[0], last: (a) => a[a.length - 1], count: (a) => a.length };
const OP = { ">": (a, b) => a > b, ">=": (a, b) => a >= b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, "==": (a, b) => a === b };
const inWin = (p, w) => { const f = toMs(w?.from), t = toMs(w?.to); return (isNaN(f) || p.t >= f) && (isNaN(t) || p.t <= t); };
const round = (x) => (Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100);
// a criterion that cannot test what it names: the platform does not decide it either way
function criterionMisfit(c) {
  if (!c) return null;
  if (["exists", "absent"].includes(c.kind) && c.aggregate && c.aggregate !== "count")
    return { code: "CRITERION_KIND", detail: `"${c.kind}" only counts result rows, but the criterion names a value (${c.aggregate || ""}(${c.field || ""}) ${c.operator || ""} ${c.value ?? ""}); a threshold is needed` };
  if (c.kind === "ratio") { const bt = toMs(c.before?.to), af = toMs(c.after?.from);
    if (!c.before?.from || !c.after?.from) return { code: "RATIO_WINDOWS", detail: "ratio without both before and after windows" };
    if (!isNaN(bt) && !isNaN(af) && af < bt) return { code: "RATIO_WINDOWS", detail: "the before and after windows overlap" }; }
  { const v = Number(c.value), op = c.operator;
    if ((c.kind === "ratio" && ((op === ">" && v <= 0) || (op === ">=" && v <= 0))) || (c.kind === "threshold" && c.aggregate === "count" && ((op === ">=" && v <= 0) || (op === ">" && v < 0))))
      return { code: "CANNOT_FAIL", detail: `${c.kind === "ratio" ? "ratio" : "count"} ${op} ${c.value} is always true, so the check cannot fail` }; }
  return null;
}
function evaluate(c, records, claimWin) {
  if (!c || !c.kind) return { result: "NOT_EVALUABLE", detail: "no criterion" };
  { const m = criterionMisfit(c); if (m) return { result: "NOT_EVALUABLE", ...m }; }
  if (c.kind === "exists") { const n = records.length; return { result: n >= (Number(c.value) || 1) ? "PASS" : "FAIL", measured: n, detail: `${n} record(s)` }; }
  if (c.kind === "absent") { const n = records.length; return { result: n === 0 ? "PASS" : "FAIL", measured: n, detail: `${n} record(s)` }; }
  const agg = AGG[c.aggregate], op = OP[c.operator];
  if (!agg || !op) return { result: "NOT_EVALUABLE", detail: `invalid aggregate/operator (${c.aggregate} ${c.operator})` };
  const pts = pointsOf(records, c.field);
  if (!pts.length) return { result: "NOT_EVALUABLE", detail: `field "${c.field}" is not in the result` };
  if (c.kind === "threshold") {
    const timed = pts.filter((p) => !isNaN(p.t)), useWin = claimWin && timed.length === pts.length && pts.some((p) => !inWin(p, claimWin));
    const sel = useWin ? pts.filter((p) => inWin(p, claimWin)) : pts;
    if (!sel.length) return { result: "NOT_EVALUABLE", detail: "no point inside the claim window" };
    const m = agg(sel.map((p) => p.v)), w = useWin ? " in the claim window" : "";
    return { result: op(m, Number(c.value)) ? "PASS" : "FAIL", measured: m, windowed: useWin, detail: `${c.aggregate}(${c.field}) = ${round(m)} ${c.operator} ${c.value}${w}` }; }
  if (c.kind === "ratio") { const b = pts.filter((p) => inWin(p, c.before)).map((p) => p.v), a = pts.filter((p) => inWin(p, c.after)).map((p) => p.v);
    if (!b.length || !a.length) return { result: "NOT_EVALUABLE", detail: `window without points (before ${b.length}, after ${a.length})` };
    const rb = agg(b), ra = agg(a);
    if (rb === 0) return { result: "NOT_EVALUABLE", before: rb, after: ra, detail: `before = 0: ratio undefined (after ${round(ra)}); use threshold or exists` };
    const q = ra / rb;
    return { result: op(q, Number(c.value)) ? "PASS" : "FAIL", measured: q, before: rb, after: ra, detail: `${c.aggregate} after ${round(ra)} / before ${round(rb)} = ${round(q)}× ${c.operator} ${c.value}` }; }
  return { result: "NOT_EVALUABLE", detail: `unknown kind: ${c.kind}` };
}
function coverage(dql, tf) {
  const ts = [...String(dql).matchAll(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)/g)].map((m) => toMs(m[1].endsWith("Z") ? m[1] : m[1] + "Z"));
  const f = toMs(tf?.from), t = toMs(tf?.to); if (ts.length < 2 || isNaN(f) || isNaN(t) || t <= f) return null;
  return Math.max(0, Math.min(Math.max(...ts), t) - Math.max(Math.min(...ts), f)) / (t - f);
}
const stripComments = (q) => String(q).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").trim();
// the claim names entity ids, but the query result also covers other entities: the criterion measured the wrong scope
const ENT_ID = /\b[A-Z][A-Z0-9_]*-[0-9A-F]{16}\b/g;
function scopeOff(c) {
  const named = new Set(`${c.title || ""} ${c.statement || ""} ${c.observed?.text || ""}`.match(ENT_ID) || []);
  const seen = c.verification?.entities || []; if (!named.size || !seen.length) return null;
  const other = seen.filter((x) => !named.has(x)); return other.length ? { named: [...named], other } : null;
}
// verify_final re-checks every claim; a claim it already checked in verify_all, unchanged and with a fixed window that had
// already closed, gives the same records, so its check is reused instead of scanning the same data again
const claimKey = (c) => JSON.stringify([String(c.evidence_dql || "").trim(), c.criterion ?? null, c.timeframe ?? null, c.verdict ?? null, c.type ?? null, c.effect_onset ?? null, c.cause_time ?? null]);
const fixedWindow = (q) => /from\s*:\s*"[^"]+"/.test(q) && /to\s*:\s*"[^"]+"/.test(q) && !/now\s*\(/i.test(q);
function priorChecks(verified) {
  const m = new Map();
  for (const v of verified || []) { const q = String(v.evidence_dql || "");
    // a check that hit the scan limit read only part of the data, and another run can read a different part: run it again
    const capped = Number(v.verification.scanned_bytes ?? 0) >= SCAN_LIMIT_GB * 1e9;
    if (!v.verification || capped || !fixedWindow(q) || (v.checks || []).some((k) => k.rule === "DQL_WINDOW_CLOSED" && k.result === "FAIL")) continue;
    m.set(claimKey(v), v); }
  return m;
}
async function verifyOrReuse(c, prior) {
  const old = prior?.get(claimKey(c));
  if (!old) return verifyClaim(c);
  return { ...c, verification: old.verification, checks: old.checks, reused_from: "verify_all" };
}
async function verifyClaim(c) {
  const q = (c.evidence_dql || "").trim(); const checks = []; let v;
  if (!q || q.toLowerCase() === "none") v = { state: "NO_EVIDENCE" };
  else if (!/^(fetch|timeseries|smartscapeNodes|smartscapeEdges|data|describe|metrics)\b/i.test(stripComments(q))) v = { state: "REJECTED" };
  else { try { let r, normalized = null;
      try { r = await runDql(q); }
      catch (e) { if (!/SINGLE_QUOTES/.test(String(e?.message ?? e))) throw e; r = await runDql(q.replace(/'([^'\\\n]*)'/g, '"$1"')); normalized = "single quotes replaced with double quotes by the platform"; }
      const rec = r?.records ?? [];
      v = { state: rec.length ? "EXECUTED" : "EMPTY", rows: rec.length, sample: rec.slice(0, 5), scanned_bytes: r?.metadata?.grail?.scannedBytes ?? null, sha256: (await sha256(JSON.stringify(rec))).slice(0, 12), executed_at: new Date().toISOString(), criterion_eval: evaluate(c.criterion, rec, c.timeframe), ...(normalized ? { normalized } : {}) };
      { const ent = new Set(); for (const r of rec) for (const [k, x] of Object.entries(r || {})) if (/^dt\.entity\./.test(k) && typeof x === "string") ent.add(x); if (ent.size) v.entities = [...ent].slice(0, 30); }
      if (/Dynatrace Intelligence/i.test(JSON.stringify(rec))) checks.push({ rule: "AI_OUTPUT_IN_EVIDENCE", result: "FAIL" });
      if (!rec.length && /^timeseries\b/i.test(stripComments(q))) {
        const keys = [...new Set([...stripComments(q).matchAll(/\b(?:avg|sum|min|max|count|percentile|median|countDistinct)\(\s*([a-z][\w.\-]*\.[\w.\-]+)/gi)].map((m) => m[1]))];
        const missing = []; for (const k of keys) { try { const m = await runDql(`metrics | filter metric.key == "${k}" | limit 1`); if (!(m?.records ?? []).length) missing.push(k); } catch { /* sem checagem */ } }
        if (missing.length) { v.unknown_metrics = missing; checks.push({ rule: "METRIC_EXISTS", result: "FAIL", detail: missing.join(", ") }); }
      }
    } catch (e) { v = { state: "QUERY_FAILED", error: String(e?.message ?? e).slice(0, 300) }; } }
  if (q && !/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.test(q) && !["NO_EVIDENCE", "REJECTED"].includes(v.state)) checks.push({ rule: "DQL_ABSOLUTE_WINDOW", result: "FAIL", detail: "query without absolute from:/to:" });
  { const tsq = [...String(q).matchAll(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)/g)].map((m) => toMs(m[1].endsWith("Z") ? m[1] : m[1] + "Z")).filter((x) => !isNaN(x));
    if (tsq.length && Math.max(...tsq) > Date.now() - 120000) checks.push({ rule: "DQL_WINDOW_CLOSED", result: "FAIL", detail: "the query window had not ended when the platform verified it" }); }
  // negative control: the same query 24 h earlier must not meet the same criterion
  if (v.state === "EXECUTED" && c.verdict === "confirmed" && c.type !== "refutation" && ["exists", "threshold"].includes(c.criterion?.kind) && v.criterion_eval?.result === "PASS") {
    const shift = (x) => new Date(toMs(x) - 86400000).toISOString();
    const qc = stripComments(q).replace(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)/g, (m) => shift(m.endsWith("Z") ? m : m + "Z"));
    if (qc !== stripComments(q)) { try { const rc = await runDql(qc); const tw = c.timeframe ? { from: shift(c.timeframe.from), to: shift(c.timeframe.to) } : null;
        const e = evaluate(c.criterion, rc?.records ?? [], tw); v.control = { shift: "-24h", result: e.result, detail: e.detail };
        if (["PASS", "FAIL"].includes(e.result)) checks.push({ rule: "SPECIFIC_TO_INCIDENT", result: e.result === "PASS" ? "FAIL" : "PASS", detail: `same query 24 h earlier: ${e.detail}` });
      } catch { /* control unavailable */ } } }
  const cov = coverage(q, c.timeframe); if (cov != null) checks.push({ rule: "DQL_WINDOW_COVERS_CLAIM", result: cov >= 0.5 ? "PASS" : "FAIL", detail: `${Math.round(cov * 100)}%` });
  const ct = toMs(c.cause_time), eo = toMs(c.effect_onset); if (!isNaN(ct) && !isNaN(eo)) checks.push({ rule: "CAUSE_BEFORE_EFFECT", result: ct <= eo + 120000 ? "PASS" : "FAIL", detail: `cause ${c.cause_time} · effect ${c.effect_onset}${ct > eo && ct <= eo + 120000 ? " · up to 2 min apart, within the data resolution" : ""}` });
  if (c.verdict && v.criterion_eval && ["PASS", "FAIL"].includes(v.criterion_eval.result)) { const exp = c.verdict === "confirmed" ? "PASS" : c.verdict === "refuted" ? "FAIL" : null;
    if (exp) checks.push({ rule: "AGENT_VERDICT_MATCHES_CRITERION", result: v.criterion_eval.result === exp ? "PASS" : "FAIL", detail: `agent: ${c.verdict} · criterion: ${v.criterion_eval.result}` }); }
  return { ...c, verification: v, checks };
}
// ---------- Davis deterministic facts: anomaly onsets from the analyzer output (pure; tested offline) ----------
const DIMS_SKIP = new Set(["timeframe", "interval"]);
function seriesOf(rec) { const k = Object.keys(rec).find((x) => !DIMS_SKIP.has(x) && Array.isArray(rec[x])); return k ? { key: k, values: rec[k], dims: Object.fromEntries(Object.entries(rec).filter(([x, v]) => !DIMS_SKIP.has(x) && !Array.isArray(v))) } : null; }
function median(a) { const v = a.filter((x) => x != null && !isNaN(Number(x))).map(Number).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; }
function labelOf(meta, rec) { const s = seriesOf(rec); return meta.label + (s && Object.values(s.dims).length ? ` · ${Object.values(s.dims).join(" · ")}` : ""); }
/** The analyzer returns only series that raised an alert. Every other series the query returns is a NO ANOMALY fact. */
function quietFacts(meta, records, alerted) {
  const out = [];
  for (const rec of records ?? []) { const s = seriesOf(rec); if (!s || !s.values.some((v) => v != null)) continue; const label = labelOf(meta, rec);
    if (!alerted.has(label)) out.push({ kind: "no_anomaly", category: meta.category, signal: label, entity: meta.entity, onset: null, analyzer: meta.analyzer, query: meta.query }); }
  return out;
}
/** One fact per analyzed series: ANOMALY with onset, or NO ANOMALY in the window. */
function factsFromAnalyzer(meta, result, winFrom, winTo) {
  const out = [];
  for (const o of result?.output ?? []) {
    const rec = o.analyzedTimeSeriesQuery?.expression?.records?.[0]; if (!rec) continue;
    const s = seriesOf(rec); if (!s) continue;
    const t0 = toMs(rec.timeframe?.start), step = rec.interval ? Number(rec.interval) / 1e6 : 60000;
    const alerts = (o.raisedAlerts ?? []).map((a) => ({ from: toMs(a.timeframe?.startTime), to: toMs(a.timeframe?.endTime) })).filter((a) => a.from >= toMs(winFrom) && a.from <= toMs(winTo)).sort((a, b) => a.from - b.from);
    const label = labelOf(meta, rec);
    if (!alerts.length) { out.push({ kind: "no_anomaly", category: meta.category, signal: label, entity: meta.entity, onset: null, analyzer: meta.analyzer, query: meta.query }); continue; }
    const on = alerts[0].from, idx = Math.max(0, Math.round((on - t0) / step));
    const before = median(s.values.slice(Math.max(0, idx - 60), idx)), peak = Math.max(...s.values.slice(idx).filter((x) => x != null).map(Number));
    out.push({ kind: "anomaly", category: meta.category, signal: label, entity: meta.entity, onset: new Date(on).toISOString(), end: isNaN(alerts[0].to) ? null : new Date(alerts[0].to).toISOString(),
      before, peak: isFinite(peak) ? peak : null, ratio: before ? Math.round((peak / before) * 10) / 10 : null, analyzer: meta.analyzer, condition: meta.condition, query: meta.query });
  }
  return out;
}
const SOURCE_LABEL = { davis_ad: "DAVIS ANOMALY DETECTION", user_detector: "USER ANOMALY DETECTOR", davis_alert: "DAVIS ALERT", custom_alert: "CUSTOM ALERT", deploy: "CI/CD EVENT", k8s_event: "KUBERNETES EVENT", ingested: "INGESTED EVENT", slo: "SLO", change: "CHANGE" };
function factsText(facts) {
  const hhmm = (x) => (x ? x.slice(11, 16) : "");
  const n = (x) => (x == null ? "?" : Math.abs(x) >= 100 ? Math.round(x).toLocaleString("en-US") : String(Math.round(x * 100) / 100));
  return facts.map((f) => {
    const src = SOURCE_LABEL[f.source || (f.kind === "change" ? "change" : "davis_ad")] || "SIGNAL";
    if (f.kind === "anomaly") return `${f.id} · ${src} · ${f.category} · ${f.signal} · anomaly from ${hhmm(f.onset)} UTC · baseline ${n(f.before)} → peak ${n(f.peak)}${f.ratio ? ` (${f.ratio}×)` : ""}`;
    if (f.kind === "no_anomaly") return `${f.id} · ${src} · ${f.category} · ${f.signal} · no anomaly in the problem window`;
    if (f.kind === "slo_na") return `${f.id} · SLO · ${f.signal}`;
    if (f.kind === "slo_eval") return `${f.id} · SLO · ${f.signal} · ${n(f.during)}% (${f.status}${f.error_budget != null ? `, error budget ${n(f.error_budget)}` : ""}) during the problem vs ${f.before != null ? `${n(f.before)}% (${f.before_status})` : "not evaluable"} the day before${f.target ? ` · target ${n(f.target)}%` : ""}`;
    if (f.kind === "slo") return `${f.id} · SLO · ${f.signal} · ${n(f.during)}% during the problem vs ${n(f.before)}% the day before · target ${n(f.target)}%`;
    return `${f.id} · ${src} · ${f.category} · ${f.signal} · from ${hhmm(f.onset)} UTC${f.count > 1 ? ` · ${f.count} events` : ""}${f.detail ? ` · ${f.detail}` : ""}`;
  }).join("\n");
}
function log(tag, obj) { const s = JSON.stringify(obj); for (let i = 0; i < s.length; i += 3000) console.log(`##${tag}##${String(i / 3000).padStart(3, "0")}##` + s.slice(i, i + 3000)); }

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
