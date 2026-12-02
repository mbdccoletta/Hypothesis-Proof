import { mdhm } from "./timefmt.js";
import React, { useEffect, useState } from "react";
import { Paragraph } from "@dynatrace/strato-components/typography";
import type { Ranked } from "./problems/rank.js";
import { platformLinks, type Link } from "./relmap";

const fmt = (iso: string) => mdhm(iso);

/** Map of the selected problems, ordered by start time, with the links the platform can show between them.
    A solid line is a shared entity, a service call or the same workload; dashed is the same namespace or cluster, or close in time. */
export function RelationMap({ problems }: { problems: Ranked[] }) {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const key = problems.map((g) => g.latest.id).sort().join(",");
  useEffect(() => { let on = true; setLinks(null); setErr(null);
    platformLinks(problems).then((l) => on && setLinks(l), (e) => on && (setErr(String(e?.message ?? e)), setLinks([])));
    return () => { on = false; }; }, [key]);

  const nodes = [...problems].sort((a, b) => Date.parse(a.latest.start) - Date.parse(b.latest.start));
  // vertical timeline (oldest on top), links drawn as arcs to the right; fits the side panel
  const step = 60, H = nodes.length * step, NX = 14, W = 340, Y = (id: string) => step * (nodes.findIndex((g) => g.latest.id === id) + 0.5);
  const pairs = (nodes.length * (nodes.length - 1)) / 2;
  const linkedPairs = new Set((links ?? []).map((l) => [l.a, l.b].sort().join("|")));
  const strongPairs = new Set((links ?? []).filter((l) => l.strong).map((l) => [l.a, l.b].sort().join("|")));
  const byPair = new Map<string, Link[]>(); for (const l of links ?? []) { const k = [l.a, l.b].sort().join("|"); byPair.set(k, [...(byPair.get(k) ?? []), l]); }
  const arcs = [...byPair.values()].map((ls) => ls.sort((a, b) => Number(b.strong) - Number(a.strong))[0]);

  return (
    <div className="rm">
      <div className="rm__hd"><b>Relationship map</b><span className="pc-muted rm__src">From Dynatrace data, not AI</span></div>
      <Paragraph className="rm__sum">{links == null ? "Looking for links in the platform…" : err ? `Links unavailable: ${err}` :
          linkedPairs.size === 0 ? `No platform link between these ${nodes.length} problems.` :
          `${linkedPairs.size} of ${pairs} pairs linked${strongPairs.size ? `, ${strongPairs.size} by shared entity, call or workload.` : ", only by place or timing."}`}</Paragraph>
      <svg width={W} height={H} role="img" aria-label="Relationship map of the selected problems, oldest first">
        <line x1={NX} y1={step / 2} x2={NX} y2={H - step / 2} className="rm__axis" />
        {arcs.map((l, i) => { const y1 = Y(l.a), y2 = Y(l.b), my = (y1 + y2) / 2, d = Math.abs(y2 - y1) / step, bulge = 200 + d * 30;
          return <g key={i} className={`rm__arc rm__arc--${l.strong ? "strong" : "weak"}`}>
            <path d={`M ${NX + 8} ${y1} Q ${NX + 8 + bulge} ${my} ${NX + 8} ${y2}`} fill="none" markerEnd={l.kind === "calls" ? "url(#rm-arrow)" : undefined} />
            <title>{l.label}</title></g>; })}
        <defs><marker id="rm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" className="rm__head" /></marker></defs>
        {nodes.map((g) => { const y = Y(g.latest.id);
          return <g key={g.latest.id} className={`rm__node ${g.active ? "rm__node--open" : ""}`}>
            <circle cx={NX} cy={y} r={7} />
            <text x={NX + 16} y={y - 14} className="rm__id">{g.latest.id} <tspan className="rm__time">· {fmt(g.latest.start)}</tspan></text>
            <text x={NX + 16} y={y - 1} className="rm__name">{g.latest.name.length > 40 ? g.latest.name.slice(0, 39) + "…" : g.latest.name}</text></g>; })}
      </svg>
      {links?.length ? <ul className="rm__list">{links.map((l, i) => <li key={i}><span className={`rm__sw rm__sw--${l.strong ? "strong" : "weak"}`} />{l.a} – {l.b}: {l.label}</li>)}</ul> : null}
      <Paragraph className="pc-muted rm__legend">Solid line: shared entity, service call or same workload. Dashed: same namespace or cluster, or close in time. These are leads; investigating them together lets the SRE Agent test whether one problem causes another.</Paragraph>
    </div>
  );
}
