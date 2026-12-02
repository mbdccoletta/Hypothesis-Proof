import { isCritical, type Ranked } from "./problems/rank.js";

/** Ways to group problems by who or what they belong to, read from the tags of the affected entities.
    Owner follows the platform's ownership tags; the others work in environments where ownership is not set up yet. */
export type Dim = "owner" | "app" | "namespace" | "cluster";
export const DIMS: { id: Dim; label: string; none: string; keys: string[] }[] = [
  { id: "owner", label: "Owner", none: "No owner", keys: ["owner", "dt.owner", "primary_tags.owner", "primary_tags.team", "[Kubernetes]dt.owner", "[Kubernetes]owner"] },
  { id: "app", label: "Application", none: "No application tag", keys: ["app-srg", "primary_tags.app", "app"] },
  { id: "namespace", label: "Namespace", none: "No namespace", keys: ["k8s.namespace.name"] },
  { id: "cluster", label: "Cluster", none: "No cluster", keys: ["k8s.cluster.name"] },
];
export type Group = { dim: Dim; value: string };
export const NONE = "(none)";

/** Values of one dimension for a problem group, from every occurrence. Empty when the entities carry no such tag. */
export function valuesOf(g: Ranked, dim: Dim): string[] {
  const keys = new Set(DIMS.find((d) => d.id === dim)!.keys), out = new Set<string>();
  for (const o of g.occurrences) for (const t of o.tags ?? []) { const i = t.indexOf(":"); if (i > 0 && keys.has(t.slice(0, i)) && t.slice(i + 1)) out.add(t.slice(i + 1)); }
  return [...out];
}
export const matches = (g: Ranked, f: Group | null) => !f || (f.value === NONE ? valuesOf(g, f.dim).length === 0 : valuesOf(g, f.dim).includes(f.value));
export const groupLabel = (f: Group) => { const d = DIMS.find((x) => x.id === f.dim)!; return `${d.label}: ${f.value === NONE ? d.none : f.value}`; };

export type Bucket = { value: string; problems: number; open: number; high: number; answered: number };
/** Problem counts per value of a dimension; problems with several values count in each. */
export function breakdown(groups: Ranked[], dim: Dim, answered: (g: Ranked) => boolean, critical: (g: Ranked) => boolean = (g) => isCritical(g.level)): Bucket[] {
  const m = new Map<string, Bucket>();
  for (const g of groups) {
    const vs = valuesOf(g, dim); for (const v of vs.length ? vs : [NONE]) {
      const b = m.get(v) ?? { value: v, problems: 0, open: 0, high: 0, answered: 0 }; m.set(v, b);
      b.problems++; if (g.active) b.open++; if (critical(g)) b.high++; if (answered(g)) b.answered++;
    }
  }
  return [...m.values()].sort((a, b) => (a.value === NONE ? 1 : 0) - (b.value === NONE ? 1 : 0) || b.open - a.open || b.high - a.high || b.problems - a.problems);
}

const TYPE: Record<string, string> = { service: "Service", cloud_application: "Workload", cloud_application_namespace: "Namespace", cloud_application_instance: "Pod",
  kubernetes_cluster: "Cluster", kubernetes_node: "Node", host: "Host", host_group: "Host group", process_group: "Process", process_group_instance: "Process",
  application: "Web app", mobile_application: "Mobile app", custom_application: "App", synthetic_test: "Synthetic test", http_check: "HTTP monitor",
  synthetic_location: "Location", service_method: "Endpoint", disk: "Disk", network_interface: "Network interface", queue: "Queue" };
const typeLabel = (t: string) => TYPE[t.replace(/^dt\.entity\./, "")] ?? t.replace(/^dt\.entity\./, "").replace(/_/g, " ");
export type AffectedEntity = { name: string; types: string[] };
/** Affected entities of a problem, one entry per name with the kinds of entity that carry it (a service and its workload often share a name). */
export function affectedOf(g: Ranked): AffectedEntity[] {
  const names = g.latest.affectedNames ?? [], types = g.latest.affectedTypes ?? [], m = new Map<string, Set<string>>();
  names.forEach((n, i) => { if (!n) return; const s = m.get(n) ?? new Set<string>(); if (types[i]) s.add(typeLabel(types[i])); m.set(n, s); });
  return [...m.entries()].map(([name, s]) => ({ name, types: [...s] }));
}
export const affectedText = (a: AffectedEntity[]) => a.map((e) => `${e.name}${e.types.length ? ` (${e.types.join(", ")})` : ""}`).join(" · ");
