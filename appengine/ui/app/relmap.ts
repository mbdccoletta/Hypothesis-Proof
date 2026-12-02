import type { Ranked } from "./problems/rank.js";
import { dql } from "./data";
import { hitsOf } from "./search";

/** Links between selected problems that the platform itself can show (no AI): shared entities, service calls (Smartscape),
    same workload, namespace or cluster, and timing. Strong links are a shared entity, a call or the same workload. */
export type Link = { a: string; b: string; kind: "entity" | "calls" | "workload" | "namespace" | "cluster" | "time"; label: string; strong: boolean };

const span = (g: Ranked) => ({ s: Date.parse(g.latest.start), e: g.latest.end && !g.active ? Date.parse(g.latest.end) : Date.now() });
const mins = (ms: number) => { const m = Math.round(ms / 60000); return m < 120 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };

const callCache = new Map<string, Promise<Map<string, string[]>>>();
/** Outgoing calls of the given services, from Dynatrace topology. */
function callsOf(ids: string[]): Promise<Map<string, string[]>> {
  const k = [...ids].sort().join(","); const hit = callCache.get(k); if (hit) return hit;
  const p = (ids.length ? dql(`fetch dt.entity.service | filter in(id, {${ids.map((x) => `"${x}"`).join(", ")}}) | fields id, calls = calls[dt.entity.service] | limit 500`, 500) : Promise.resolve([]))
    .then((rows) => new Map(rows.map((r) => [String(r.id), ((r.calls as string[] | null) ?? []).map(String)])));
  p.catch(() => callCache.delete(k)); callCache.set(k, p); return p;
}

export async function platformLinks(gs: Ranked[]): Promise<Link[]> {
  const info = gs.map((g) => { const hits = hitsOf(g);
    const ents = new Map<string, string>(); for (const h of hits) if (h.id) ents.set(h.id, h.name);
    const svc = new Map<string, string>(); for (const h of hits) if (h.id && h.type === "Service") svc.set(h.id, h.name);
    const L = g.latest; return { g, id: L.id, ents, svc, wl: new Set(L.workloads ?? []), ns: new Set(L.namespaces ?? []), cl: new Set(L.clusters ?? []), t: span(g) }; });
  const calls = await callsOf([...new Set(info.flatMap((x) => [...x.svc.keys()]))]).catch(() => new Map<string, string[]>());
  const out: Link[] = [];
  for (let i = 0; i < info.length; i++) for (let j = i + 1; j < info.length; j++) {
    const A = info[i], B = info[j];
    const shared = [...A.ents.keys()].filter((k) => B.ents.has(k));
    if (shared.length) out.push({ a: A.id, b: B.id, kind: "entity", strong: true, label: `both on ${A.ents.get(shared[0])}${shared.length > 1 ? ` +${shared.length - 1}` : ""}` });
    for (const [sa, na] of A.svc) for (const [sb, nb] of B.svc) {
      if (calls.get(sa)?.includes(sb)) out.push({ a: A.id, b: B.id, kind: "calls", strong: true, label: `${na} calls ${nb}` });
      if (calls.get(sb)?.includes(sa)) out.push({ a: B.id, b: A.id, kind: "calls", strong: true, label: `${nb} calls ${na}` });
    }
    const w = [...A.wl].find((x) => B.wl.has(x)), n = [...A.ns].find((x) => B.ns.has(x)), c = [...A.cl].find((x) => B.cl.has(x));
    if (w && !shared.length) out.push({ a: A.id, b: B.id, kind: "workload", strong: true, label: `same workload ${w}` });
    else if (n && !w) out.push({ a: A.id, b: B.id, kind: "namespace", strong: false, label: `same namespace ${n}` });
    else if (c && !n && !w) out.push({ a: A.id, b: B.id, kind: "cluster", strong: false, label: `same cluster ${c}` });
    const [first, second] = A.t.s <= B.t.s ? [A, B] : [B, A];
    const overlap = Math.min(A.t.e, B.t.e) - Math.max(A.t.s, B.t.s), gap = second.t.s - first.t.s;
    if (overlap > 0 && gap <= 3600e3) out.push({ a: first.id, b: second.id, kind: "time", strong: false, label: gap < 60e3 ? "started together" : `starts ${mins(gap)} after` });
    else if (overlap <= 0 && second.t.s - first.t.e <= 3600e3) out.push({ a: first.id, b: second.id, kind: "time", strong: false, label: `starts ${mins(second.t.s - first.t.e)} after it ended` });
  }
  return out;
}
