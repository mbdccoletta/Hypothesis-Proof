import { dql } from "./data";
import { dqlTime, scopeKey, type Scope } from "./scope";
import { WEEK, floorTo } from "./baseline.js";

/** Incidents for the behavior view: Davis problems by category, plus SLO events. Read from Dynatrace data only; nothing here is AI. */
export type Cat = "ERROR" | "SLOWDOWN" | "AVAILABILITY" | "RESOURCE_CONTENTION" | "CUSTOM_ALERT" | "SLO" | "OTHER" | "WARNING" | "NETWORK" | "SECURITY" | "LOAD" | "GAP" | "SYNTHETIC" | "CHANGE" | "LIMIT" | "POSTURE";
export const CATS: { id: Cat; label: string }[] = [
  { id: "ERROR", label: "Error" }, { id: "SLOWDOWN", label: "Slowdown" }, { id: "AVAILABILITY", label: "Availability" },
  { id: "RESOURCE_CONTENTION", label: "Resource contention" }, { id: "CUSTOM_ALERT", label: "Custom alert" }, { id: "SLO", label: "SLO" }, { id: "OTHER", label: "Other" },
];
export const catLabel = (c: Cat) => CATS.find((x) => x.id === c)?.label ?? c;
export type Incident = { id: string; cat: Cat; name: string; t: number; open: boolean; ns: string | null; entity: string; problem: boolean; users: number; ents: number; sev: number | null; impact: string[]; end: number | null; ids: string[]; names: string[] ; n?: number; score?: number; exposed?: boolean; fresh?: boolean; orphan?: boolean; now?: number; limit?: number; eta?: number; unit?: string; rules?: number; objects?: number; crit?: number; top?: string };
export type AreaMode = "namespace" | "entity";
export const areaOf = (x: Incident, mode: AreaMode) => (mode === "namespace" && x.ns ? x.ns : x.entity);
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const asCat = (c: string): Cat => (CATS.some((x) => x.id === c) ? (c as Cat) : "OTHER");

/** Start of the period in ms, for "now()-7d" style and absolute times. */
export function periodStart(scope: Scope): number {
  const m = /^now\(\)\s*-\s*(\d+)\s*([mhdw])/.exec(scope.from.trim());
  if (m) return Date.now() - Number(m[1]) * ({ m: 6e4, h: 36e5, d: 864e5, w: 6048e5 } as Record<string, number>)[m[2]];
  const t = Date.parse(scope.from); return isNaN(t) ? Date.now() - WEEK : t;
}
export function periodEnd(scope: Scope): number { const t = Date.parse(scope.to); return /^now/.test(scope.to.trim()) || isNaN(t) ? Date.now() : t; }

export type History = { incidents: Incident[]; from: number; to: number; weeks: Set<number> };
const cache = new Map<string, { at: number; p: Promise<History> }>();
/** The period, one row per problem (duplicates left out) and per SLO event: counts, filters and what a deviation sends to the SRE Agent. */
export function loadHistory(scope: Scope, force = false): Promise<History> {
  const k = scopeKey(scope), hit = cache.get(k);
  if (!force && hit && Date.now() - hit.at <= 300000) return hit.p;
  const from = periodStart(scope), to = periodEnd(scope), hFrom = new Date(from).toISOString();
  const tf = `from:"${hFrom}", to:${dqlTime(scope.to)}`;
  const p = (async () => {
    const secFrom = new Date(Math.max(from, to - 6 * 36e5)).toISOString(); // vulnerabilities: their current state, from the last state reports
    // one read of the Davis events for three sources (SLO events, anomalies outside problems, alerts outside problems):
    // the rows and aggregates are the same as three separate queries (checked side by side), at a third of the scan
    const ev = dql(`fetch dt.davis.events, ${tf}
| filter event.kind == "DAVIS_EVENT"
| fieldsAdd nm = lower(event.name)
| fieldsAdd isSlo = startsWith(toString(event.type), "SLO") or contains(lower(toString(dt.settings.schema_id)), ".slo")
| fieldsAdd probe = contains(nm, "probe failed")
| fieldsAdd kfail = in(event.group_label, {"OOMKilled", "OOMKilling", "BackOff", "FailedScheduling", "FailedMount", "NodeNotReady", "Drain", "Evicted", "ImagePullBackOff", "ErrImagePull", "FailedCreatePodSandBox", "NodeHasDiskPressure", "NodeHasMemoryPressure"})
| fieldsAdd chg = event.group_label == "Workload spec change"
| fieldsAdd net = not(probe) and (contains(nm, "dns test") or contains(nm, "dns resolution") or contains(nm, "no such host") or contains(nm, "dial tcp") or contains(nm, "connection refused") or contains(nm, "network is unreachable") or contains(nm, "i/o timeout") or contains(nm, "packet loss") or contains(nm, "retransmi") or contains(nm, "tls handshake") or contains(nm, "certificate"))
| fieldsAdd isAnom = (isNull(dt.davis.is_problem_related) or dt.davis.is_problem_related == false)
    and not(startsWith(nm, "pulling image") or startsWith(nm, "successfully pulled") or startsWith(nm, "container image") or startsWith(nm, "created container") or startsWith(nm, "started container") or startsWith(nm, "stopping container") or contains(nm, "dynatrace intelligence"))
    and (event.category == "WARNING" or net or probe or kfail or chg)
| fieldsAdd isLoose = in(event.type, {"APPLICATION_UNEXPECTED_HIGH_LOAD", "SERVICE_UNEXPECTED_HIGH_LOAD"}) or in(event.category, {"ERROR", "SLOWDOWN", "AVAILABILITY", "RESOURCE_CONTENTION", "CUSTOM_ALERT"})
| filter isSlo or isAnom or isLoose
| lookup [fetch dt.davis.problems, ${tf} | expand eid = dt.davis.event_ids | dedup eid | fields eid], sourceField:event.id, lookupField:eid, prefix:"p."
| fieldsAdd kinds = arrayRemoveNulls(array(if(isSlo, "slo"), if(isAnom, "anom"), if(isLoose and isNull(p.eid), "loose")))
| expand kind = kinds
| filter isNotNull(kind)
| summarize {n = count(), id = takeLast(event.id), name0 = takeLast(event.name), start = min(event.start), end = max(event.end), status = takeLast(event.status), active = countIf(event.status == "ACTIVE"), ns = takeLast(k8s.namespace.name), src0 = takeLast(dt.source_entity), cat = takeLast(event.category), type = takeLast(event.type),
    entA = takeLast(coalesce(dt.source_entity.name, k8s.workload.name, k8s.node.name, k8s.cluster.name, toString(dt.source_entity))), entL = takeLast(coalesce(dt.source_entity.name, toString(dt.source_entity)))},
  by:{kind,
    eid = if(kind == "slo", event.id),
    name = if(kind == "anom", replacePattern(replacePattern(replacePattern(event.name, "IPADDR (':' INT)?", "*"), "'(combined from similar events): '", ""), "INT", "*"), else: if(kind == "loose", event.name)),
    src = if(kind == "anom", coalesce(k8s.workload.name, toString(dt.source_entity)), else: if(kind == "loose", toString(dt.source_entity))),
    net = if(kind == "anom", net), chg = if(kind == "anom", chg),
    h = if(kind == "anom", bin(event.start, 6h), else: if(kind == "loose", bin(event.start, 6h)))}
| limit 17000`, 17000, undefined, scope.segments).catch(() => [] as any[]);
    const part = (k: string, max: number) => ev.then((rs) => rs.filter((r) => r.kind === k).slice(0, max));
    const slosP = part("slo", 5000).then((rs) => rs.map((r) => ({ "event.id": r.eid, name: r.name0, start: r.start, status: r.status, ns: r.ns, src: r.src0 })));
    const anomsP = part("anom", 10000).then((rs) => rs.map((r) => ({ n: r.n, id: r.id, start: r.start, end: r.end, ns: r.ns, ent: r.entA, active: r.active, name: r.name, src: r.src, net: r.net, h: r.h, chg: r.chg })));
    const looseP = part("loose", 2000).then((rs) => rs.map((r) => ({ n: r.n, id: r.id, start: r.start, end: r.end, active: r.active, ns: r.ns, cat: r.cat, type: r.type, ent: r.entL, name: r.name, src: r.src, h: r.h })));
    const [probs, slos, anoms, vulns, loose, gaps, synth, deploys, posture] = await Promise.all([
      dql(`fetch dt.davis.problems, ${tf}
| filter not(dt.davis.is_duplicate)
| summarize {name = takeLast(event.name), cat = takeLast(event.category), start = min(event.start), end = max(event.end), status = takeLast(event.status), ns = takeLast(k8s.namespace.name), rc = takeLast(root_cause_entity_name), af = takeLast(affected_entity_names), users = takeMax(dt.davis.affected_users_count), ids = takeLast(affected_entity_ids), sev = min(toLong(event.severity)), imp = takeLast(dt.davis.impact_level)}, by:{display_id}
| fields display_id, name, cat, start, end, status, ns, rc, af, users, ents = arraySize(ids), ids, sev, imp
| limit 30000`, 30000, undefined, scope.segments),
      slosP,
      anomsP,
      // security: open critical and high vulnerabilities (not muted), one row per vulnerability and affected entity
      dql(`fetch security.events, from:"${secFrom}", to:${dqlTime(scope.to)}
| filter event.type == "VULNERABILITY_STATE_REPORT_EVENT" and event.level == "ENTITY" and vulnerability.resolution.status == "OPEN" and vulnerability.mute.status == "NOT_MUTED" and in(vulnerability.davis_assessment.level, {"CRITICAL", "HIGH"})
| summarize {title = takeLast(vulnerability.title), lvl = takeLast(vulnerability.davis_assessment.level), score = max(vulnerability.davis_assessment.score), first = takeLast(vulnerability.parent.first_seen), exposure = takeLast(vulnerability.davis_assessment.exposure_status), exploit = takeLast(vulnerability.davis_assessment.exploit_status), ent = takeLast(affected_entity.name), ns = takeLast(k8s.namespace.name)}, by:{vid = vulnerability.display_id, eid = affected_entity.id}
| limit 5000`, 5000, undefined, scope.segments).catch(() => []),
      looseP,
      // monitoring gaps: ActiveGates offline or on an unsupported version, where the platform stops seeing
      dql(`fetch events, ${tf}
| filter event.kind == "FLEET_EVENT" and in(event.type, {"ACTIVEGATE_OFFLINE", "ACTIVEGATE_ONLINE", "ACTIVEGATE_UNSUPPORTED_VERSION"})
| summarize {n = count(), last = takeLast(event.type), unsup = countIf(event.type == "ACTIVEGATE_UNSUPPORTED_VERSION"), cur = takeLast(activegate.version.current), at = max(timestamp), first = min(timestamp), cause = takeLast(event.cause)}, by:{ag = coalesce(dt.smartscape.activegate, dt.smartscape.synthetic_engine, dt.active_gate.id)}
| limit 500`, 500).catch(() => []),
      // synthetic monitors failing without a problem
      dql(`fetch events, ${tf}
| filter event.kind == "SYNTHETIC_EVENT" and in(event.type, {"browser_monitor_execution", "http_monitor_execution"}) and isNotNull(result.status.category) and result.status.category != "SUCCESS"
| summarize {n = count(), start = min(timestamp), end = max(timestamp), locs = countDistinct(dt.entity.synthetic_location), msg = takeLast(result.status.message)}, by:{mon = coalesce(dt.entity.synthetic_test, dt.entity.http_check)}
| fieldsAdd name = coalesce(entityName(mon, type:"dt.entity.synthetic_test"), entityName(mon, type:"dt.entity.http_check"), toString(mon))
| lookup [fetch dt.davis.problems, ${tf} | expand aid = affected_entity_ids | dedup aid | fields aid, pid = display_id], sourceField:mon, lookupField:aid, prefix:"p."
| filter isNull(p.pid)
| limit 500`, 500).catch(() => []),
      // deployments finished in the period (SDLC events), to see problems that start right after a change
      dql(`fetch events, ${tf}
| filter event.kind == "SDLC_EVENT" and event.category == "deployment" and (event.status == "success" or event.status == "finished")
| summarize {n = count(), at = max(timestamp), version = takeLast(release.version)}, by:{product = coalesce(product, k8s.namespace.name), service = coalesce(service, service.name), env = coalesce(environment, deployment.environment), m = bin(timestamp, 10m)}
| limit 3000`, 3000).catch(() => []),
      // Security Posture Management: critical and high rules failing in the latest scans, per cluster and namespace
      dql(`fetch security.events, from:"${secFrom}", to:${dqlTime(scope.to)}
| filter event.type == "COMPLIANCE_FINDING" and compliance.result.status.level == "FAILED" and in(compliance.rule.severity.level, {"CRITICAL", "HIGH"})
| summarize {rules = countDistinct(compliance.rule.id), objects = countDistinct(object.id), crit = countDistinct(if(compliance.rule.severity.level == "CRITICAL", compliance.rule.id)), top = takeFirst(compliance.rule.title), std = takeFirst(compliance.standard.short_name), at = max(timestamp)}, by:{cluster = k8s.cluster.name, ns = k8s.namespace.name}
| limit 500`, 500).catch(() => []),
    ]);
    // a process group name like "server.js (frontend) frontend-*" names its service in parentheses: that is its area
    const svcOf = (e: string) => /\(([^)]+)\)/.exec(e)?.[1] ?? e;
    const incidents: Incident[] = [
      ...probs.map((r): Incident => ({ id: String(r.display_id), cat: asCat(String(r.cat ?? "")), name: String(r.name ?? ""), t: Date.parse(String(r.start)), open: String(r.status) === "ACTIVE",
        ns: first(r.ns) ? String(first(r.ns)) : null, entity: String(r.rc || first(r.af) || "Environment-wide"), problem: true,
        users: Number(r.users ?? 0) || 0, ents: Number(r.ents ?? 0) || 0, sev: r.sev == null ? null : Number(r.sev), impact: (Array.isArray(r.imp) ? r.imp : r.imp ? [r.imp] : []).map(String),
        end: r.end ? Date.parse(String(r.end)) : null, ids: (Array.isArray(r.ids) ? r.ids : []).map(String), names: (Array.isArray(r.af) ? r.af : r.af ? [r.af] : []).map(String) })),
      ...slos.map((r): Incident => ({ id: String(r["event.id"]), cat: "SLO", name: String(r.name ?? ""), t: Date.parse(String(r.start)), open: String(r.status) === "ACTIVE",
        ns: first(r.ns) ? String(first(r.ns)) : null, entity: String(r.src ?? "Environment-wide"), problem: false, users: 0, ents: 1, sev: null, impact: [], end: null, ids: r.src ? [String(r.src)] : [], names: [] })),
      // Kubernetes failures (OOMKilled, CrashLoop back-off, scheduling, node not ready…) are warnings; a workload spec change Dynatrace saw is a change
      ...anoms.map((r): Incident => ({ id: String(r.id), cat: r.chg === true || r.chg === "true" ? "CHANGE" : r.net === true || r.net === "true" ? "NETWORK" : "WARNING", name: String(r.name ?? ""), t: Date.parse(String(r.start)), open: Number(r.active ?? 0) > 0,
        ns: first(r.ns) ? String(first(r.ns)) : null, entity: String(r.ent ?? r.src ?? "Environment-wide"), problem: false, users: 0, ents: 1, sev: null, impact: [], end: r.end ? Date.parse(String(r.end)) : null,
        ids: r.src ? [String(r.src)] : [], names: r.ent ? [String(r.ent)] : [], n: Number(r.n ?? 1) || 1 })),
      ...vulns.map((r): Incident => { const fs = Date.parse(String(r.first)); return { id: String(r.vid), cat: "SECURITY", name: `${r.vid} · ${String(r.title ?? "")}`, t: Math.max(isNaN(fs) ? from : fs, from), open: true,
        ns: first(r.ns) ? String(first(r.ns)) : svcOf(String(r.ent ?? "")), entity: svcOf(String(r.ent ?? "")), problem: false, users: 0, ents: 1, sev: String(r.lvl) === "CRITICAL" ? 1 : 2, impact: [], end: null,
        ids: r.eid ? [String(r.eid)] : [], names: r.ent ? [String(r.ent)] : [], score: Number(r.score ?? 0) || 0,
        exposed: String(r.exposure) === "PUBLIC_NETWORK" || String(r.exploit) === "AVAILABLE", fresh: !isNaN(fs) && fs >= from }; }),
      ...loose.map((r): Incident => { const ld = /HIGH_LOAD/.test(String(r.type)); return { id: String(r.id), cat: ld ? "LOAD" : "WARNING", name: String(r.name ?? ""), t: Date.parse(String(r.start)), open: Number(r.active ?? 0) > 0,
        ns: first(r.ns) ? String(first(r.ns)) : null, entity: String(r.ent ?? r.src ?? "Environment-wide"), problem: false, users: 0, ents: 1, sev: null, impact: [], end: r.end ? Date.parse(String(r.end)) : null,
        ids: r.src ? [String(r.src)] : [], names: r.ent ? [String(r.ent)] : [], n: Number(r.n ?? 1) || 1, orphan: !ld }; }),
      // still offline now, or running a version Dynatrace no longer supports
      ...gaps.filter((r) => String(r.last) === "ACTIVEGATE_OFFLINE" || Number(r.unsup ?? 0) > 0).map((r): Incident => ({ id: `gap|${r.ag}`, cat: "GAP",
        name: String(r.last) === "ACTIVEGATE_OFFLINE" ? "ActiveGate offline" : `ActiveGate on an unsupported version${r.cur ? ` (${String(r.cur).split(".").slice(0, 2).join(".")})` : ""}`, t: Date.parse(String(r.first)), open: true,
        ns: null, entity: String(r.ag ?? "ActiveGate"), problem: false, users: 0, ents: 1, sev: null, impact: [], end: null, ids: [String(r.ag ?? "")], names: [String(r.ag ?? "")], n: Number(r.n ?? 1) || 1 })),
      ...synth.map((r): Incident => ({ id: `syn|${r.mon}`, cat: "SYNTHETIC", name: `Synthetic monitor failing · ${String(r.msg ?? "").replace(/_/g, " ").toLowerCase()}`, t: Date.parse(String(r.start)), open: Date.now() - Date.parse(String(r.end)) < 36e5,
        ns: null, entity: String(r.name ?? r.mon), problem: false, users: 0, ents: Number(r.locs ?? 1) || 1, sev: null, impact: [], end: Date.parse(String(r.end)), ids: [String(r.mon)], names: [String(r.name ?? "")], n: Number(r.n ?? 1) || 1 })),
      ...deploys.map((r): Incident => ({ id: `dep|${r.product}|${r.service}|${r.m}`, cat: "CHANGE", name: `Deployment of ${String(r.service ?? r.product ?? "a service")}${r.version ? ` · ${String(r.version).slice(0, 8)}` : ""}`, t: Date.parse(String(r.at)), open: false,
        ns: r.product ? String(r.product) : null, entity: String(r.service ?? r.product ?? ""), problem: false, users: 0, ents: 1, sev: null, impact: [], end: null, ids: [], names: [String(r.service ?? "")], n: Number(r.n ?? 1) || 1 })),
      ...posture.map((r): Incident => { const area = String(r.ns ?? r.cluster ?? "cluster"); return { id: `spm|${r.cluster}|${r.ns}`, cat: "POSTURE", name: `${r.rules} failing rule${Number(r.rules) === 1 ? "" : "s"}${r.std ? ` (${r.std})` : ""}`, t: Math.max(from, to - 6 * 36e5), open: true,
        ns: r.ns ? String(r.ns) : null, entity: r.ns ? area : `${area} (cluster)`, problem: false, users: 0, ents: Number(r.objects ?? 1) || 1, sev: Number(r.crit ?? 0) > 0 ? 1 : 2, impact: [], end: null, ids: [], names: [area], n: Number(r.rules ?? 1) || 1,
        rules: Number(r.rules ?? 0), objects: Number(r.objects ?? 0), crit: Number(r.crit ?? 0), top: r.top ? String(r.top) : "" }; }),
    ].filter((x) => Number.isFinite(x.t));
    const weeks = new Set(incidents.filter((x) => x.problem).map((x) => floorTo(x.t, WEEK)));
    return { incidents, from, to, weeks };
  })();
  p.catch(() => cache.delete(k)); cache.set(k, { at: Date.now(), p });
  return p;
}

/** Impact filters, applied the same way here and in the Davis query, so the chart and the list always count the same problems. */
export type ImpactFilter = { minUsers: number; minEnts: number; sevs: number[]; impacts: string[] };
export const NO_IMPACT_FILTER: ImpactFilter = { minUsers: 0, minEnts: 0, sevs: [], impacts: [] };
export const passes = (x: Incident, f: ImpactFilter) =>
  x.users >= f.minUsers && x.ents >= f.minEnts && (!f.sevs.length || f.sevs.includes(x.sev ?? 0)) && (!f.impacts.length || x.impact.some((i) => f.impacts.includes(i)));
