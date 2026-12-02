import { executionsClient } from "@dynatrace-sdk/client-automation";
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
import { documentsClient } from "@dynatrace-sdk/client-document";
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

export default async function ({ execution_id }) {
  const v = (await taskResult(execution_id, "verify_final")).result ?? {};
  const adj1 = await taskResult(execution_id, "adjudicate"), adj2 = await taskResult(execution_id, "adjudicate2");
  const usedFallback = adj1.state !== "SUCCESS" && adj2.state === "SUCCESS";
  const adjText = textOf((usedFallback ? adj2 : adj1).result);
  const gp = (await taskResult(execution_id, "get_problem")).result?.records?.[0] ?? {};
  const df = (await taskResult(execution_id, "context_signals")).result ?? {};
  const task_states = {}; for (const t of ["triage", "test_h", "test_h2", "test_h3"]) task_states[t] = (await taskResult(execution_id, t)).state;
  task_states.adjudicate = usedFallback ? "SUCCESS" : adj1.state;
  const j = extractJson(adjText) || {};
  const narrative = adjText.slice(0, adjText.search(/```json/i) > 0 ? adjText.search(/```json/i) : adjText.length).trim();
  const claims = v.claims ?? []; const steps = [...(v.steps ?? [])];
  // remediation: each action's verification query is run over the problem window (it should FAIL: the check would have caught the problem) and now (current state)
  const stripTf = (q) => String(q || "").replace(/,?\s*\b(from|to)\s*:\s*[^,\s|]+/g, "");
  const pWin = { from: gp["event.start"], to: gp["event.end"] ?? new Date().toISOString() };
  const remediation = [];
  const remTask = await taskResult(execution_id, "remediate"); const rj = remTask.state === "SUCCESS" ? (extractJson(textOf(remTask.result)) || {}) : {};
  task_states.remediate = remTask.state;
  for (const r of (Array.isArray(rj.remediation) ? rj.remediation : []).slice(0, 3)) {
    const a = { action: String(r?.action || "").slice(0, 240), kind: r?.kind === "permanent" ? "permanent" : "immediate", risk: String(r?.risk || "").slice(0, 160),
      evidence: (Array.isArray(r?.evidence) ? r.evidence : []).map(String).slice(0, 8), verify: r?.verify && typeof r.verify === "object" ? { dql: String(r.verify.dql || ""), criterion: r.verify.criterion || null } : null };
    if (a.verify?.dql && a.verify.criterion) {
      try { const res = await runDql(stripTf(a.verify.dql), pWin); a.verify.during = { ...evaluate(a.verify.criterion, res.records ?? []), rows: (res.records ?? []).length }; }
      catch (e) { a.verify.during = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
      try { const res = await runDql(a.verify.dql); a.verify.at_analysis = { ...evaluate(a.verify.criterion, res.records ?? []), rows: (res.records ?? []).length, at: new Date().toISOString() }; }
      catch (e) { a.verify.at_analysis = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
    }
    // when the agent's check does not show the fix (does not run, or does not fail on the problem data), build one from the claim the action rests on:
    // same query (it ran and passed during the problem), last 30 minutes, inverted criterion
    if (a.verify?.during?.result !== "FAIL") {
      const NEG = { ">": "<=", ">=": "<", "<": ">=", "<=": ">" };
      const inv = (cr) => cr?.kind === "exists" ? { kind: "absent" } : cr?.kind === "absent" ? { kind: "exists", value: 1 } : cr?.kind === "threshold" && NEG[cr.operator] ? { ...cr, operator: NEG[cr.operator] } : null;
      const base = a.evidence.map((id) => claims.find((c) => c.id === id)).find((c) => c && ["cause", "mechanism", "observation"].includes(c.type) && c.verification?.criterion_eval?.result === "PASS" && c.evidence_dql && inv(c.criterion));
      if (base) {
        const d = { dql: stripTf(base.evidence_dql), relative_minutes: 30, criterion: inv(base.criterion), derived_from: base.id, agent_check: a.verify };
        try { const res = await runDql(d.dql, pWin); d.during = { ...evaluate(d.criterion, res.records ?? []), rows: (res.records ?? []).length }; } catch (e) { d.during = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
        try { const now = Date.now(); const res = await runDql(d.dql, { from: new Date(now - 1800e3).toISOString(), to: new Date(now).toISOString() }); d.at_analysis = { ...evaluate(d.criterion, res.records ?? []), rows: (res.records ?? []).length, at: new Date(now).toISOString() }; } catch (e) { d.at_analysis = { result: "ERROR", detail: String(e?.message ?? e).slice(0, 200) }; }
        if (d.during.result === "FAIL") a.verify = d;
      }
    }
    remediation.push(a);
  }
  steps.push({ n: steps.length + 1, hypothesis: j.selected_root_cause?.hypothesis || "", action: "Adjudication: root cause chosen with the platform verification in hand", outcome: j.selected_root_cause?.why || (MAXSTEP.test(adjText) ? "the agent hit the step limit" : ""), claim_ids: [] });
  const count = (f) => claims.filter(f).length;
  // severity: Dynatrace's own value (from the problem record) and the SRE Agent's reassessment after the analysis, with the claims it cites
  const SEVN = { 1: "Critical", 2: "Major", 3: "Minor", 4: "Warning", 5: "Informational" };
  const num = (x) => { const n = Number(x); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };
  const dtSev = num(gp.dt_severity), js = j.severity && typeof j.severity === "object" ? j.severity : null;
  let severity = { dynatrace: dtSev, dynatrace_name: dtSev ? SEVN[dtSev] : null, assessed: null, assessed_name: null, change: "none", why: null, claim_ids: [], supported_by: [] };
  if (js) { const a = num(js.assessed); const ids = (Array.isArray(js.claim_ids) ? js.claim_ids : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const pass = ids.filter((id) => { const c = claims.find((x) => x.id === id); return (c?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS"); });
    severity = { ...severity, assessed: a, assessed_name: a ? SEVN[a] : null, change: a == null ? "none" : dtSev == null ? "set" : a < dtSev ? "raise" : a > dtSev ? "lower" : "keep",
      why: js.why ? String(js.why).slice(0, 400) : null, claim_ids: ids, supported_by: pass }; }
  // joint investigation: the problems it covers and whether they are related, per problem with its role and the SRE Agent's severity
  const problems = (Array.isArray(gp.problems) ? gp.problems : [gp.display_id]).map(String).filter((x) => x && x !== "null");
  let relationship = null; // set for joint investigations; a situation analysis fills it from its chain below
  if (gp.subject_kind === "joint" && j.relationship && typeof j.relationship === "object") { const R = j.relationship;
    const ids = (Array.isArray(R.claim_ids) ? R.claim_ids : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const pass = ids.filter((id) => (claims.find((x) => x.id === id)?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS"));
    const per = {}; for (const pid of problems) { const e = R.problems?.[pid]; if (!e) continue; const sv = num(e.severity);
      per[pid] = { hypothesis: e.hypothesis ? String(e.hypothesis) : null, role: e.role ? String(e.role).slice(0, 80) : null, severity: sv, severity_name: sv ? SEVN[sv] : null, why: e.why ? String(e.why).slice(0, 300) : null }; }
    const v = String(R.verdict || "").toLowerCase();
    relationship = { verdict: ["related", "partly related", "unrelated"].includes(v) ? v : null, why: R.why ? String(R.why).slice(0, 400) : null, claim_ids: ids, supported_by: pass, problems: per }; }
  // situation analysis: origins, effects and independent problems of one application, the chain between them and what to do first
  let situation = null;
  if (gp.subject_kind === "joint" && gp.subject_mode === "situation" && j.situation && typeof j.situation === "object") { const S = j.situation;
    const okIds = (xs) => (Array.isArray(xs) ? xs : []).map(String).filter((id) => claims.some((c) => c.id === id));
    const passes = (id) => (claims.find((x) => x.id === id)?.checks ?? []).some((k) => k.rule === "AGENT_VERDICT_MATCHES_CRITERION" && k.result === "PASS");
    const per = {}; for (const pid of problems) { const e = S.problems?.[pid]; if (!e) continue; const sv = num(e.severity);
      per[pid] = { role: e.role ? String(e.role).slice(0, 80) : null, hypothesis: e.hypothesis ? String(e.hypothesis) : null, severity: sv, severity_name: sv ? SEVN[sv] : null, why: e.why ? String(e.why).slice(0, 300) : null }; }
    const chain = (Array.isArray(S.chain) ? S.chain : []).filter((c) => problems.includes(String(c?.from)) && problems.includes(String(c?.to)) && c.from !== c.to).slice(0, 12)
      .map((c) => { const ids = okIds(c.claim_ids); return { from: String(c.from), to: String(c.to), how: c.how ? String(c.how).slice(0, 240) : null, claim_ids: ids, supported_by: ids.filter(passes) }; });
    const actions = (Array.isArray(S.actions) ? S.actions : []).slice(0, 8).map((a, i) => ({ order: Number(a?.order) || i + 1, action: String(a?.action ?? "").slice(0, 300), problems: (Array.isArray(a?.problems) ? a.problems : []).map(String).filter((x) => problems.includes(x)) })).filter((a) => a.action);
    const ids = okIds(S.claim_ids);
    situation = { summary: S.summary ? String(S.summary).slice(0, 700) : null, impact: S.impact ? String(S.impact).slice(0, 300) : null, problems: per, chain, actions,
      open_questions: (Array.isArray(S.open_questions) ? S.open_questions : []).slice(0, 5).map((x) => String(x).slice(0, 240)), claim_ids: ids, supported_by: ids.filter(passes) };
    // the relationship view shared with joint investigations: related when a supported chain link exists
    if (!relationship) relationship = { verdict: chain.some((c) => c.supported_by.length) ? (Object.values(per).some((e) => /independent/i.test(e.role || "")) ? "partly related" : "related") : "unrelated",
      why: situation.summary, claim_ids: ids, supported_by: situation.supported_by, problems: Object.fromEntries(Object.entries(per).map(([k, e]) => [k, { hypothesis: e.hypothesis, role: e.role, severity: e.severity, severity_name: e.severity_name, why: e.why }])) };
  }
  const out = { schema: "proofchain/v4", pipeline: "Context signals → triage → test per hypothesis → verification → repair → adjudication → fix check", execution_id, created_at: new Date().toISOString(),
    status: Object.entries(task_states).some(([k, v]) => k !== "remediate" && v === "ERROR") ? "INCOMPLETE" : "VERIFIED", task_states, subject: { kind: gp.subject_kind || "problem", mode: gp.subject_mode || null, focus: gp.subject_focus || null, question: gp.subject_question || null, problems, category: gp.subject_category || null, event_id: gp.subject_kind === "event" ? gp["event.id"] : null }, adjudication_fallback: usedFallback, context_signals: df.facts ?? [], context_signals_errors: df.errors ?? [], problem: gp.display_id, problem_name: gp["event.name"], triage_fallback: v.triage_fallback,
    verdict: j.verdict ?? null, root_cause: j.root_cause ?? null, confidence: j.confidence ?? null,
    selected_root_cause: j.selected_root_cause ?? null, severity, relationship, situation, remediation, mechanism_hypotheses: j.mechanism_hypotheses ?? [],
    symptom_claim_ids: claims.filter((c) => c.hypothesis === "SYMPTOM").map((c) => c.id), symptoms_onset: v.symptoms_onset,
    hypotheses: v.hypotheses ?? [], steps, narrative: narrative || adjText,
    summary: { claims: claims.length, executed: count((c) => c.verification?.state === "EXECUTED"), criterion_pass: count((c) => c.verification?.criterion_eval?.result === "PASS"),
      criterion_fail: count((c) => c.verification?.criterion_eval?.result === "FAIL"), not_evaluable: count((c) => c.verification?.criterion_eval?.result === "NOT_EVALUABLE"),
      check_failures: claims.reduce((s, c) => s + (c.checks || []).filter((k) => k.result === "FAIL").length, 0) },
    claims };
  try { const d = await documentsClient.createDocument({ body: { name: `Proof Chain v4 · ${out.problem} · ${out.created_at}`, type: "proofchain-run", isPrivate: true, content: new Blob([JSON.stringify(out)], { type: "application/json" }) } }); out.document_id = d.id; }
  catch (e) { out.document_error = String(e?.message ?? e).slice(0, 200); }
  log("proofchain", out); return { document_id: out.document_id, problem: out.problem, selected: out.selected_root_cause?.hypothesis, claims: claims.length };
}
