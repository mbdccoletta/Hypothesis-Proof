import { Tooltip } from "@dynatrace/strato-components/overlays";
import React, { useEffect, useMemo, useState } from "react";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";
import { ConfIcon, FixIcon } from "./icons";
import { Button } from "@dynatrace/strato-components/buttons";
import type { Ranked } from "./problems/rank.js";
import { coveredBy, situationSubject, type Run, type Subject } from "./data";
import { analyze } from "./proof/verdict.js";
import { platformLinks } from "./relmap";
import { dependenciesOf, serviceIdsOf, type Neighbor } from "./search";
import { CONF_COLOR } from "./confidence";

/**
 * What the app can say about the selected problems before asking the SRE Agent:
 * 1. Already known: the same problem on the same entities was answered before, with its cause and fix.
 * 2. At risk next: services that call or are called by the affected ones and have no open problem yet (Dynatrace topology).
 * 3. What to ask: the selection split into groups the platform links (shared entity, call, workload), at most 5 each.
 */
type Row = Ranked & { run: Run | null };
const MAX = 5;
const COL = CONF_COLOR;
const sig = (g: Ranked) => `${g.latest.name}|${g.latest.rootCause ? `rc:${g.latest.rootCause}` : [...(g.latest.affected ?? [])].sort().join(",")}`;
const ent = (g: Ranked) => g.latest.rootCauseName || (g.latest.affectedNames ?? [])[0] || "";
const clean = (x: unknown) => { const s = String(x ?? "").replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g, "").trim(); return s && s !== "undefined" ? s : ""; };

export function SelectionPanel(props: { picked: Row[]; all: Row[]; runs: Run[]; canInvestigate: boolean; slotsFull: boolean;
  onInvestigate: (s: Subject) => Promise<void> | void; onOpenRun: (e8: string, tab?: string) => void; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const key = props.picked.map((g) => g.latest.id).sort().join(",");

  // 1. already known
  const known = useMemo(() => {
    const bySig = new Map<string, Run>();
    const runOf = new Map<string, Run>(); for (const r of props.runs) for (const id of coveredBy(r)) if (!runOf.has(id)) runOf.set(id, r);
    for (const g of props.all) { const r = g.run ?? runOf.get(g.latest.id); if (r && !bySig.has(sig(g))) bySig.set(sig(g), r); }
    return props.picked.flatMap((g) => { const r = g.run ?? bySig.get(sig(g)); if (!r) return [];
      let a: ReturnType<typeof analyze> | null = null; try { a = analyze(r); } catch { a = null; }
      // a joint answer speaks for each problem in its relationship section; its overall cause may be about another problem
      const joint = coveredBy(r).length > 1, own = r.relationship?.problems?.[g.latest.id];
      const cause = joint ? clean(own?.why) || clean(own?.hypothesis) || "Part of a joint investigation · open it for this problem" : clean(r.root_cause) || clean(r.selected_root_cause?.why);
      return [{ g, run: r, again: !g.run, cause, fix: joint ? "" : clean(a?.FIX?.[0]?.action), level: a?.trust.level ?? "bad", word: a?.trust.word ?? "" }]; });
  }, [key, props.runs, props.all]);

  // 3. groups the platform links, and 2. neighbours at risk
  const [groups, setGroups] = useState<Row[][] | null>(null);
  const [risk, setRisk] = useState<(Neighbor & { from: string })[] | null>(null);
  useEffect(() => { let on = true; setGroups(null); setRisk(null);
    const ps = props.picked;
    platformLinks(ps).then((links) => {
      const parent = new Map(ps.map((g) => [g.latest.id, g.latest.id])); const find = (x: string): string => parent.get(x) === x ? x : find(parent.get(x)!);
      for (const l of links) if (l.strong && parent.has(l.a) && parent.has(l.b)) parent.set(find(l.a), find(l.b));
      const comp = new Map<string, Row[]>(); for (const g of ps) { const r = find(g.latest.id); comp.set(r, [...(comp.get(r) ?? []), g]); }
      const out: Row[][] = [];
      for (const c of [...comp.values()].sort((a, b) => b.length - a.length)) {
        const s = [...c].sort((a, b) => (a.sevNum ?? 9) - (b.sevNum ?? 9) || Date.parse(a.latest.start) - Date.parse(b.latest.start));
        for (let i = 0; i < s.length; i += MAX) out.push(s.slice(i, i + MAX));
      }
      if (on) setGroups(out);
    }, () => on && setGroups(ps.map((g) => [g])));
    const touched = new Map<string, string>(); for (const g of ps) for (const [id, n] of serviceIdsOf(g)) touched.set(id, n);
    const hurting = new Set(props.all.filter((g) => g.active).flatMap((g) => [...serviceIdsOf(g).keys()]));
    const names = [...new Set([...touched.values()])].slice(0, 3);
    Promise.all(names.map((n) => dependenciesOf(n).then((xs) => xs.map((x) => ({ ...x, from: n })), () => [] as (Neighbor & { from: string })[])))
      .then((all) => { const seen = new Set<string>();
        const r = all.flat().filter((x) => !touched.has(x.id) && !hurting.has(x.id) && !seen.has(x.id) && (seen.add(x.id), true));
        if (on) setRisk(r.slice(0, 8)); });
    return () => { on = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (k: string, s: Subject) => { setBusy(k); try { await props.onInvestigate(s); } finally { setBusy(null); } };
  const nameOf = (gs: Row[]) => { const e = ent(gs[0]); return e ? `${e}${gs.length > 1 ? ` · ${gs.length} linked` : ""}` : `${gs[0].latest.name}${gs.length > 1 ? ` +${gs.length - 1}` : ""}`; };

  return <div className="sp">
    <section className="sp__col">
      <Heading as="h4" level={6}>Already known <span className="pc-num pc-muted">{known.length} of {props.picked.length}</span></Heading>
      {known.length ? known.map((k) => <button key={k.g.key} className="sp__item" style={{ ["--c" as any]: COL[k.level] }} onClick={() => props.onOpenRun(String(k.run.execution_id).slice(0, 8), "answer")} title={k.cause}>
        <span className="sp__t"><span className="pc-ico" style={{ color: COL[k.level] }}><ConfIcon level={k.level} /></span> {k.g.latest.name}{ent(k.g) ? <span className="pc-muted"> · {ent(k.g)}</span> : null}</span>
        {k.again ? <span className="sp__tag">Came back · answered before</span> : null}
        <span className="sp__c">{k.cause || "Open the investigation"}</span>
        {k.fix ? <span className="sp__f"><span className="pc-ico"><FixIcon /></span>{k.fix}</span> : null}
      </button>) : <Paragraph className="pc-muted sp__none">No earlier investigation of these problems.</Paragraph>}
    </section>

    <section className="sp__col">
      <Heading as="h4" level={6}>At risk next <span className="pc-muted">· Dynatrace topology</span></Heading>
      {risk === null ? <Paragraph className="pc-muted sp__none">Reading service calls…</Paragraph>
        : risk.length ? risk.map((r) => <Tooltip key={r.id} text={`${r.name} ${r.via}. No open problem on it yet.`}><div className="sp__risk">
          <span className="sp__rdot" aria-hidden /><span className="sp__t">{r.name}</span><span className="pc-muted sp__via">{r.via}</span></div></Tooltip>)
        : <Paragraph className="pc-muted sp__none">No caller or callee without a problem. Nothing more to watch.</Paragraph>}
    </section>

    <section className="sp__col">
      <Heading as="h4" level={6}>What to ask the SRE Agent</Heading>
      {groups === null ? <Paragraph className="pc-muted sp__none">Linking the problems…</Paragraph> : groups.map((gs) => { const k = gs.map((g) => g.latest.id).join(","), ids = gs.map((g) => g.latest.id);
        return <div key={k} className="sp__grp">
          <div className="sp__t" title={gs.map((g) => `${g.latest.id} ${g.latest.name}`).join("\n")}>{nameOf(gs)}</div>
          <div className="sp__ids pc-num pc-muted">{ids.join(" · ")}</div>
          <Button size="condensed" variant={gs === groups[0] ? "emphasized" : "default"} color="primary" disabled={!!busy || !props.canInvestigate}
            onClick={() => void send(k, gs.length > 1 ? situationSubject(ids) : ids[0])}>
            {busy === k ? "Starting…" : gs.length > 1 ? "Analyze situation" : props.slotsFull ? "Add to queue" : "Investigate"}</Button>
        </div>; })}
    </section>
  </div>;
}
