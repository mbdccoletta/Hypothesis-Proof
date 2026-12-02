import { executionsClient } from "@dynatrace-sdk/client-automation";
import { queryExecutionClient } from "@dynatrace-sdk/client-query";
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

// Repair step: ruled-out (or inconclusive) hypotheses whose conclusion has no valid evidence go back to the agent.
export default async function ({ execution_id }) {
  const v = (await taskResult(execution_id, "verify_all")).result ?? {};
  const pt = (await taskResult(execution_id, "parse_triage")).result ?? {};
  const plan = Object.fromEntries((pt.hypotheses ?? []).map((h) => [h.id, h]));
  const claims = v.claims ?? [];
  const ev = (c) => c.verification?.criterion_eval?.result;
  const invalid = (c) => !!c.verification?.unknown_metrics || ["QUERY_FAILED", "REJECTED", "NO_EVIDENCE"].includes(c.verification?.state);
  const holds = (c) => !invalid(c) && !(c.checks || []).some((k) => k.result === "FAIL" && !["AGENT_VERDICT_MATCHES_CRITERION", "SPECIFIC_TO_INCIDENT", "DQL_WINDOW_CLOSED", "DQL_ABSOLUTE_WINDOW"].includes(k.rule)) &&
    ((c.verdict === "refuted" && ev(c) === "FAIL") || (c.verdict === "confirmed" && ev(c) === "PASS"));
  const why = (c) => c.verification?.unknown_metrics ? `the metric ${c.verification.unknown_metrics.join(", ")} does not exist in this environment, so the empty result proves nothing`
    : c.verification?.state === "QUERY_FAILED" ? `the query does not run (${String(c.verification.error || "").slice(0, 120)})`
    : ["REJECTED", "NO_EVIDENCE"].includes(c.verification?.state) ? "no executable DQL query was given"
    : ev(c) === "NOT_EVALUABLE" ? `the criterion could not be evaluated (${c.verification?.criterion_eval?.detail || ""})`
    : `your own criterion gave ${ev(c)} while you marked the claim ${c.verdict} (${c.verification?.criterion_eval?.detail || ""})`;
  const retest = [];
  for (const h of v.hypotheses ?? []) {
    if (!["refuted", "inconclusive"].includes(h.status)) continue;
    const mine = claims.filter((c) => c.hypothesis === h.id);
    const against = mine.filter((c) => c.verdict !== "inconclusive" && !(c.verdict === "confirmed" && ["cause", "mechanism"].includes(c.type)));
    const held = against.filter(holds), broken = mine.filter((c) => invalid(c) || (against.includes(c) && !holds(c)));
    const weak = h.status === "refuted" ? (held.length === 0 || broken.some((c) => c.verification?.unknown_metrics)) : broken.some(invalid);
    if (weak && broken.length) retest.push({ id: h.id, title: h.title, category: h.category, test_plan: plan[h.id]?.test_plan ?? "", prev_status: h.status,
      feedback: broken.slice(0, 6).map((c) => `- "${c.title}": ${why(c)}`).join("\n") });
  }
  retest.sort((a, b) => (a.prev_status === "refuted" ? 0 : 1) - (b.prev_status === "refuted" ? 0 : 1));
  // Check repair: evidence for a kept hypothesis that the platform could not check (a defect in how the check was written, not data against it).
  // Only the query and the criterion field may change; verify_final keeps everything else from the original claim.
  // an empty result from a query without an absolute window proves nothing: it only read the default last 2 hours
  const noWindowEmpty = (c) => c.verification?.state === "EMPTY" && (c.checks || []).some((k) => k.rule === "DQL_ABSOLUTE_WINDOW" && k.result === "FAIL");
  const unchecked = (c) => c.verdict === "confirmed" && (noWindowEmpty(c) || invalid(c) || (c.verification?.state === "EXECUTED" && ev(c) === "NOT_EVALUABLE" && !c.verification?.criterion_eval?.code) || (ev(c) === "FAIL" && scopeOff(c)));
  const why2 = (c) => { if (noWindowEmpty(c)) return `the query has no absolute from:"..." to:"...", so it read only the default last 2 hours and returned nothing. Run it again with the claim window (${c.timeframe?.from || "?"} to ${c.timeframe?.to || "?"}) as absolute from:/to:`;
    const so = ev(c) === "FAIL" ? scopeOff(c) : null;
    return so ? `the claim is about ${so.named.join(", ")}, but the query also returned ${so.other.slice(0, 3).join(", ")}${so.other.length > 3 ? ` and ${so.other.length - 3} more` : ""}, so the criterion (${c.verification?.criterion_eval?.detail || ""}) measured other entities too. Filter the query to the entity the claim is about` : why(c); };
  const retested = new Set(retest.slice(0, 3).map((r) => r.id));
  const hs = Object.fromEntries((v.hypotheses ?? []).map((h) => [h.id, h]));
  const TYPE = { cause: 0, mechanism: 1, counterfactual: 2, observation: 3, refutation: 4 };
  const cand = claims.filter((c) => hs[c.hypothesis] && !retested.has(c.hypothesis) && unchecked(c))
    .sort((a, b) => (hs[a.hypothesis].status === "confirmed" ? 0 : 1) - (hs[b.hypothesis].status === "confirmed" ? 0 : 1) || (TYPE[a.type] ?? 5) - (TYPE[b.type] ?? 5)).slice(0, 6);
  // one agent call per run, at most 6 pieces of evidence
  const repair = cand.length ? [{ n: cand.length, keys: cand.map((c) => `${c.hypothesis}/${c._local || c.id}`),
    claims_text: cand.map((c) => [`### ${c.hypothesis} / ${c._local || c.id} · ${c.title}`, `Hypothesis: ${hs[c.hypothesis].title} (you concluded: ${hs[c.hypothesis].status})`,
      `Statement (fixed): ${c.statement || ""}`, `Window (fixed): ${c.timeframe?.from || "?"} to ${c.timeframe?.to || "?"}`,
      `Criterion (fixed except "field"): ${JSON.stringify(c.criterion || {})}`, `Query you ran: ${c.evidence_dql || "none"}`, `Why it could not be checked: ${why2(c)}`].join("\n")).join("\n\n") }] : [];
  const out = { retest: retest.slice(0, 3), count: Math.min(3, retest.length), repair, repair_count: repair.length };
  log("weak", out.retest.map((r) => [r.id, r.prev_status, r.feedback.split("\n").length]), "repair", out.repair.map((r) => r.keys)); return out;
}
