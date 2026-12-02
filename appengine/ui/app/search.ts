import type { Ranked } from "./problems/rank.js";
import { valuesOf } from "./groups";
import { dql } from "./data";

/** Problem search without AI: plain words, phrases ("problems related to service frontend") and qualifiers (service:frontend).
    Every result says why it matched. Deterministic, so the same words always give the same list. */
export type Kind = "any" | "service" | "namespace" | "cluster" | "host" | "workload" | "owner" | "app";
export type Term = { kind: Kind; value: string };

const KIND: Record<string, Kind> = {
  service: "service", services: "service", svc: "service", "serviço": "service", servico: "service", "serviços": "service", servicos: "service",
  namespace: "namespace", namespaces: "namespace", ns: "namespace",
  cluster: "cluster", clusters: "cluster",
  host: "host", hosts: "host", node: "host", nodes: "host", server: "host", servidor: "host",
  workload: "workload", workloads: "workload", deployment: "workload", deploy: "workload", pod: "workload", pods: "workload",
  owner: "owner", team: "owner", time: "owner", dono: "owner", equipe: "owner",
  app: "app", application: "app", applications: "app", "aplicação": "app", aplicacao: "app", "aplicações": "app",
};
const STOP = new Set(("problems problem problemas problema related relacionados relacionadas relacionado relacionada to ao aos à às a o os as do da dos das de " +
  "of the with com on in no na nos nas for para em about sobre affecting affected afetando afetado afetados impacting impactando que and e all todos todas show mostrar list listar").split(" "));

/** Splits the search into terms. "service frontend" and "service:frontend" are the same; quotes keep a name with spaces. */
export function parseSearch(q: string): Term[] {
  const tok = (q.match(/"[^"]+"|\S+/g) ?? []).map((t) => t.replace(/^"|"$/g, ""));
  const out: Term[] = [];
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i], low = t.toLowerCase(), c = low.indexOf(":");
    if (c > 0 && KIND[low.slice(0, c)] && t.slice(c + 1)) { out.push({ kind: KIND[low.slice(0, c)], value: t.slice(c + 1) }); continue; }
    if (KIND[low]) { // a kind word names the next real word: "service frontend", "serviço do frontend"
      let j = i + 1; while (j < tok.length && STOP.has(tok[j].toLowerCase())) j++;
      if (j < tok.length && !KIND[tok[j].toLowerCase()]) { out.push({ kind: KIND[low], value: tok[j] }); i = j; continue; }
      continue;
    }
    if (STOP.has(low)) continue;
    out.push({ kind: "any", value: t });
  }
  return out;
}

const TYPE_BY_ID: [RegExp, string][] = [[/^SERVICE-/, "Service"], [/^CLOUD_APPLICATION_NAMESPACE-|^K8S_NAMESPACE-/, "Namespace"], [/^CLOUD_APPLICATION-|^K8S_DEPLOYMENT-/, "Workload"],
  [/^KUBERNETES_CLUSTER-|^K8S_CLUSTER-/, "Cluster"], [/^KUBERNETES_NODE-/, "Node"], [/^HOST-/, "Host"], [/^PROCESS_GROUP/, "Process"], [/^APPLICATION-/, "Web app"],
  [/^SYNTHETIC_TEST-|^HTTP_CHECK-/, "Synthetic test"]];
const typeOfId = (id?: string | null) => (id ? TYPE_BY_ID.find(([r]) => r.test(id))?.[1] ?? "" : "");
const typeOfDt = (t: string) => ({ "dt.entity.service": "Service", "dt.entity.cloud_application": "Workload", "dt.entity.cloud_application_namespace": "Namespace",
  "dt.entity.kubernetes_cluster": "Cluster", "dt.entity.host": "Host", "dt.entity.application": "Web app", "dt.entity.synthetic_test": "Synthetic test",
  "dt.entity.http_check": "Synthetic test", "dt.entity.process_group": "Process", "dt.entity.process_group_instance": "Process" } as Record<string, string>)[t] ?? "";

export type Hit = { where: string; name: string; type: string; id?: string };
/** Everything a problem group can be found by, most telling first: what Davis named the root cause, what was affected, what is related. */
export function hitsOf(g: Ranked): Hit[] {
  const L = g.latest, h: Hit[] = [];
  if (L.rootCauseName) h.push({ where: "root cause", name: L.rootCauseName, type: typeOfId(L.rootCause), id: L.rootCause ?? undefined });
  (L.affectedNames ?? []).forEach((n, i) => h.push({ where: "affected", name: n, type: typeOfDt(L.affectedTypes?.[i] ?? ""), id: L.affected?.[i] }));
  (L.related ?? []).forEach((n, i) => h.push({ where: "related", name: n, type: typeOfId(L.relatedIds?.[i]), id: L.relatedIds?.[i] }));
  (L.workloads ?? []).forEach((n) => h.push({ where: "workload", name: n, type: "Workload" }));
  (L.namespaces ?? []).forEach((n) => h.push({ where: "namespace", name: n, type: "Namespace" }));
  (L.clusters ?? []).forEach((n) => h.push({ where: "cluster", name: n, type: "Cluster" }));
  valuesOf(g, "owner").forEach((n) => h.push({ where: "owner", name: n, type: "Owner" }));
  valuesOf(g, "app").forEach((n) => h.push({ where: "application tag", name: n, type: "App" }));
  return h;
}
const FITS: Record<Exclude<Kind, "any">, (x: Hit) => boolean> = {
  service: (x) => x.type === "Service", namespace: (x) => x.type === "Namespace", cluster: (x) => x.type === "Cluster",
  host: (x) => x.type === "Host" || x.type === "Node", workload: (x) => x.type === "Workload", owner: (x) => x.type === "Owner", app: (x) => x.type === "App" || x.type === "Web app",
};

/** Short names (under 4 characters) must match a whole word, so "ad" finds the ad service and not loadgenerator. */
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const nameMatches = (name: string, v: string) => { const n = name.toLowerCase(); return v.length >= 4 ? n.includes(v) : new RegExp(`(^|[^a-z0-9])${esc(v)}([^a-z0-9]|$)`).test(n); };
/** Why a problem group matches every term, or null. One reason per term, the most telling place first. */
export function matchSearch(g: Ranked, terms: Term[]): string[] | null {
  if (!terms.length) return [];
  const hits = hitsOf(g), why: string[] = [];
  for (const t of terms) {
    const v = t.value.toLowerCase();
    if (t.kind === "any") {
      if (g.occurrences.some((o) => o.id.toLowerCase() === v)) { why.push("problem ID"); continue; }
      const hit = hits.find((x) => nameMatches(x.name, v));
      if (hit) { why.push(`${hit.where} · ${hit.name}${hit.type && hit.where !== hit.type.toLowerCase() ? ` (${hit.type})` : ""}`); continue; }
      if (g.latest.name.toLowerCase().includes(v) || g.category?.toLowerCase().includes(v) || g.level.toLowerCase() === v) { why.push("problem title"); continue; }
      return null;
    }
    const hit = hits.find((x) => FITS[t.kind as Exclude<Kind, "any">](x) && nameMatches(x.name, v));
    if (!hit) return null;
    why.push(`${hit.where} · ${hit.name}${hit.where === hit.type.toLowerCase() ? "" : ` (${hit.type})`}`);
  }
  return why;
}

/** Service entity IDs a problem group touches (root cause, affected, related), for the dependency search. */
export function serviceIdsOf(g: Ranked): Map<string, string> {
  const m = new Map<string, string>();
  for (const x of hitsOf(g)) if (x.id && x.type === "Service") m.set(x.id, x.name);
  return m;
}
/** Names a search could mean as services: service terms, or plain words when nothing says otherwise. */
export const serviceCandidates = (terms: Term[]) => terms.filter((t) => t.kind === "service" || t.kind === "any").map((t) => t.value).filter((v) => !/^P-\d+$/i.test(v));

export type Neighbor = { id: string; name: string; via: string };
const depCache = new Map<string, Promise<Neighbor[]>>();
/** Services that call, or are called by, the services whose name contains the given word, from Dynatrace topology (Smartscape calls / called_by).
    One entity read per word, cached for the session. */
export function dependenciesOf(word: string): Promise<Neighbor[]> {
  const k = word.toLowerCase(); const hit = depCache.get(k); if (hit) return hit;
  const safe = k.replace(/["\\]/g, "");
  const p = (async () => {
    const own = await dql(`fetch dt.entity.service
| filter ${safe.length >= 4 ? `contains(lower(entity.name), "${safe}")` : `matchesPhrase(entity.name, "${safe}")`}
| fields id, name = entity.name, calls = calls[dt.entity.service], callers = called_by[dt.entity.service]
| limit 20`, 20);
    const rel = new Map<string, { via: string }>(), mine = new Set(own.map((r) => String(r.id)));
    for (const r of own) {
      for (const x of (r.calls as string[] | null) ?? []) if (!mine.has(x) && !rel.has(x)) rel.set(x, { via: `${r.name} calls it` });
      for (const x of (r.callers as string[] | null) ?? []) if (!mine.has(x) && !rel.has(x)) rel.set(x, { via: `calls ${r.name}` });
    }
    if (!rel.size) return [];
    const ids = [...rel.keys()].slice(0, 200).map((x) => `"${x}"`).join(", ");
    const names = await dql(`fetch dt.entity.service | filter in(id, {${ids}}) | fields id, name = entity.name | limit 200`, 200);
    return names.map((r) => ({ id: String(r.id), name: String(r.name), via: rel.get(String(r.id))!.via }));
  })();
  p.catch(() => depCache.delete(k)); depCache.set(k, p); return p;
}
