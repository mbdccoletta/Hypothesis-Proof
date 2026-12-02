import { coveredBy, latestPerSubject } from "./data";
import React, { useEffect, useMemo, useState } from "react";
import { DataTable } from "@dynatrace/strato-components/tables";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";
import { ChevronRightIcon } from "@dynatrace/strato-icons";
import { ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { Tooltip } from "@dynatrace/strato-components/overlays";
import { Chip as SChip, Accordion, MessageContainer } from "@dynatrace/strato-components/content";
import { Button } from "@dynatrace/strato-components/buttons";
import { ProgressCircle } from "@dynatrace/strato-components/content";
import { rankedProblems, loadProblemRecord, loadSignals, signalEventsQuery, eventLabel, type Run, type SignalGroup, type Subject } from "./data";
import { sendIntent } from "@dynatrace-sdk/navigation";
import { isCritical, type Ranked } from "./problems/rank.js";
import { effectiveLevel } from "./severity";
import { analyze } from "./proof/verdict.js";
import { askAssistAboutProblem } from "./assist";
import type { WorkflowState } from "./workflow/workflow";
import { periodLabel, type Scope } from "./scope";
import { DIMS, NONE, breakdown, matches, affectedOf, type Dim } from "./groups";

import { Hotspots } from "./Hotspots";
import { ProblemsPage } from "./ProblemsPage";
import { taskLabel } from "./tasks";
import { MAX_RUNNING, type QueuedInv, type RunningInv } from "./queue";

type Answer = { run: Run; trust: { level: "good" | "warn" | "bad"; word: string; reason: string } };
const ago = (iso?: string) => { if (!iso) return ""; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const CAT: Record<string, string> = { WARNING: "Warning", ERROR: "Error", SLOWDOWN: "Slowdown", AVAILABILITY: "Availability", RESOURCE_CONTENTION: "Resource", CUSTOM_ALERT: "Custom alert" };
const KIND: Record<string, "success" | "warning" | "primary" | "critical" | "neutral"> = { good: "success", warn: "warning", partly: "primary", bad: "critical", neutral: "neutral" };
const Chip = ({ kind, children, title }: { kind: string; children: React.ReactNode; title?: string }) => { const c = <SChip size="condensed" color={KIND[kind] ?? "neutral"}>{children}</SChip>; return title ? <Tooltip text={title}><span className="pc-chipw">{c}</span></Tooltip> : c; };

/** Landing page: what needs attention, what the SRE Agent already answered, and whether those answers can be trusted. */
export function OverviewPage(props: {
  notice?: { text: string; at: number } | null; scope: Scope; toolbar?: React.ReactNode; onScope: (s: Scope) => void; runs: Run[]; runsLoaded: boolean; wf: WorkflowState; pendingProblem: string | null; running: RunningInv[]; queue: QueuedInv[]; onDequeue: (problem: string) => void; onCancel: (id: string) => Promise<void>; invError?: string | null; flash?: number; invStatus: (problem: string) => "running" | "queued" | null; slotsFull: boolean;
  onInvestigate: (s: Subject) => void; onOpenRun: (e8: string, tab?: string) => void; onGo: (params: string) => void; onSetupWorkflow: () => void; problemsFilter?: string;
}) {
  const [win, setWin] = useState<{ from: number; to: number } | null>(() => { const m = /^(\d+)-(\d+)$/.exec(new URLSearchParams(window.location.search).get("w") ?? ""); return m ? { from: +m[1], to: +m[2] } : null; });
  // a link back from an investigation (w=from-to&pick=ids) reopens its window with its problems ticked
  const [pre, setPre] = useState<{ ids: string[]; n: number } | null>(() => { const p = new URLSearchParams(window.location.search).get("pick"); return p ? { ids: p.split(","), n: 1 } : null; });
  const [counts, setCounts] = useState<{ open: number; impact: number; all: number; byAgent: number } | null>(null);
  const [groups, setGroups] = useState<Ranked[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sk = JSON.stringify(props.scope);
  const [retry, setRetry] = useState(0);
  // a late answer for an earlier period never replaces the current one
  useEffect(() => { let on = true; setGroups(null); setError(null);
    rankedProblems(props.scope, retry > 0).then((g) => on && setGroups(g), (e) => on && setError(String(e?.message ?? e))); return () => { on = false; }; }, [sk, retry]);
  const period = periodLabel(props.scope);
  const liveRef = React.useRef<HTMLElement>(null);
  // after Investigate, bring the running investigations into view so the next step is visible
  useEffect(() => { if (props.flash) liveRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [props.flash]);
  const [signals, setSignals] = useState<SignalGroup[] | null>(null);
  const [sigError, setSigError] = useState<string | null>(null);
  // signals outside problems are read only when "More" is opened: one Davis events scan the Overview does not need otherwise
  const [more, setMore] = useState(false);
  useEffect(() => { if (!more) return; let on = true; setSignals(null); setSigError(null); loadSignals(props.scope).then((x) => on && setSignals(x), (e) => on && setSigError(String(e?.message ?? e))); return () => { on = false; }; }, [sk, more]);
  const sigTotal = (signals ?? []).reduce((a, x) => a + x.n, 0), sigIn = (signals ?? []).filter((x) => x.inProblem).reduce((a, x) => a + x.n, 0);
  const outside = (signals ?? []).filter((x) => !x.inProblem);
  // a readable name for a P-… or E-… label
  const nameOf = (label: string) => { const gr = (groups ?? []).find((x) => x.occurrences.some((o) => o.id === label)); if (gr) return gr.latest.name;
    const sg = (signals ?? []).find((x) => x.lastId && eventLabel(x.lastId) === label); return sg ? sg.name : ""; };

  // only answers for problems inside the selected timeframe and segments, so every number on the page has the same scope
  const inScope = useMemo(() => groups ? new Set(groups.filter((x) => matches(x, props.scope.group ?? null)).flatMap((x) => x.occurrences.map((o) => o.id))) : null, [groups, sk]);
  const answers: Answer[] = useMemo(() => latestPerSubject(props.runs).filter((run) => !inScope || coveredBy(run).some((x) => inScope.has(x)) || (run.subject?.kind === "event" && !props.scope.group)).map((run): Answer | null => { try { return { run, trust: analyze(run).trust }; } catch { return null; } })
    .filter((x): x is Answer => !!x).sort((a, b) => String(b.run.created_at).localeCompare(String(a.run.created_at))), [props.runs, inScope]);
  const answered = useMemo(() => new Set(props.runs.flatMap((r) => coveredBy(r))), [props.runs]);
  const g = (groups ?? []).filter((x) => matches(x, props.scope.group ?? null));
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [dim, setDim] = useState<Dim>(props.scope.group?.dim ?? "owner");
  const open = g.filter((x) => x.active);
  const crit = (x: Ranked) => isCritical(effectiveLevel(x, props.runs));
  const high = g.filter(crit);
  const nHigh = counts?.impact ?? high.length, nOpen = counts?.open ?? open.length;
  const needs = g.filter((x) => !x.occurrences.some((o) => answered.has(o.id))).slice(0, 5);
  const t = { good: answers.filter((a) => a.trust.level === "good").length, warn: answers.filter((a) => a.trust.level === "warn").length, bad: answers.filter((a) => a.trust.level === "bad").length };
  const total = g.reduce((s, x) => s + x.count, 0);

  const lead = error ? "" : groups === null || !props.runsLoaded ? "Reading Davis problems and SRE Agent answers…"
    : `${nHigh} problem${nHigh === 1 ? "" : "s"} with Critical or Major severity ${period}${nOpen ? `, ${nOpen} open now` : ""}. The SRE Agent answered ${answers.length} investigation${answers.length === 1 ? "" : "s"} of this period; ${t.good} ${t.good === 1 ? "is" : "are"} fully confirmed by data.`;

  return (
    <div className="ov">
      <div className="ov__head">
        <div className="ov__titlerow"><Heading as="h1" level={4} className="pc-h1">Overview</Heading>{props.toolbar}</div>
        {error ? <MessageContainer variant="critical">
            <MessageContainer.Title>Couldn't read the Davis problems</MessageContainer.Title>
            <MessageContainer.Description>{error}. The numbers below need them, so they are not shown.</MessageContainer.Description>
            <MessageContainer.Actions><Button size="condensed" onClick={() => setRetry((n) => n + 1)}>Try again</Button></MessageContainer.Actions>
          </MessageContainer> : <Paragraph className="ov__lead">{lead}</Paragraph>}
      </div>

      {props.running.length || props.queue.length || (props.notice && Date.now() - props.notice.at < 120000) ? (
        <div key={props.flash ?? 0} className={`ov__livebar ${props.flash ? "ov__live--flash" : ""}`} ref={liveRef as any} aria-live="polite">
          <ProgressCircle size="small" aria-label="Investigations running" /><b className="pc-num">{props.running.length}</b> investigation{props.running.length === 1 ? "" : "s"} running{props.queue.length ? <> · <b className="pc-num">{props.queue.length}</b> queued</> : null}
          {props.notice && Date.now() - props.notice.at < 120000 ? <span className="ov__notice">{props.notice.text}</span> : <span className="pc-muted">· usually about 5 minutes</span>}
          <span className="pc-grow" />
          <Button size="condensed" variant="emphasized" onClick={() => props.onGo("view=investigations")}>Open Investigations</Button>
        </div>) : null}

      <div className="ov__strip">
        <Stat n={groups === null ? "—" : nOpen} label="Open problems" sub={groups === null ? "" : `${total.toLocaleString("en-US")} problems ${period}, ${g.length} after grouping repeats`} kind={nOpen ? "bad" : "good"} onClick={() => props.onGo("view=problems&f=open")} />
        <Stat n={groups === null ? "—" : nHigh} label="Critical & major" sub={counts ? `${counts.impact - counts.byAgent} by Dynatrace severity · ${counts.byAgent} as the SRE Agent assessed` : "Dynatrace severity 1 or 2, or as the SRE Agent assessed it"} kind={nHigh ? "warn" : "good"} onClick={() => props.onGo("view=problems&f=impact")} />
        <Stat n={props.runsLoaded ? answers.length : "—"} label={`Investigations of this period`} sub={<><Chip kind="good">{t.good} confirmed</Chip> <Chip kind="partly">{t.warn} partly</Chip></>} onClick={() => props.onGo("view=investigations")} />
      </div>


      {groups === null ? <section className="ov__card ov__wide"><div className="ov__cardhd"><Heading as="h2" level={6}>Incident behavior</Heading></div>{error ? <Paragraph className="pc-muted">Not shown: the Davis problems could not be read (see above).</Paragraph> : <ProgressCircle size="small" aria-label="Loading problems" />}</section>
        : <Hotspots groups={g} scope={props.scope} period={period} ready={props.wf.status === "ready" || props.wf.status === "outdated"} wfVersion={(props.wf as any).version ?? null} slotsFull={props.slotsFull} invStatus={props.invStatus}
            onInvestigate={props.onInvestigate} onSetupWorkflow={props.onSetupWorkflow} onGo={props.onGo} onOpenRun={props.onOpenRun}
            answers={answers.map((a) => ({ e8: String(a.run.execution_id).slice(0, 8), ids: coveredBy(a.run), at: Date.parse(String(a.run.created_at)), title: String(a.run.root_cause ?? a.run.problem_name ?? ""), word: a.trust.word, level: a.trust.level }))} onWindow={setWin} onPickProblems={(ids) => setPre((p) => ({ ids, n: (p?.n ?? 0) + 1 }))} />}

      <section id="ov-problems" className="ov__card ov__wide ov__problems">
        <ProblemsPage key={props.problemsFilter ?? "impact"} embedded onCounts={setCounts} preselect={pre} onPreselectUsed={() => setPre(null)} window={win} onClearWindow={() => setWin(null)} initialFilter={props.problemsFilter} scope={props.scope} runs={props.runs} wf={props.wf}
          canInvestigate={props.wf.status === "ready"} busyProblem={props.pendingProblem} running={props.running} queue={props.queue} invStatus={props.invStatus} slotsFull={props.slotsFull}
          onInvestigate={props.onInvestigate} onOpenRun={props.onOpenRun} onSetupWorkflow={props.onSetupWorkflow} />
      </section>


      <Accordion className="ov__more2" onExpandChange={(v) => setMore(!!v)}><Accordion.Section id="more">
        <Accordion.SectionLabel>More · breakdown by owner and signals outside problems</Accordion.SectionLabel>
        <Accordion.SectionContent>
      <section className="ov__card ov__wide">
        <div className="ov__cardhd"><Heading as="h2" level={6}>By {DIMS.find((d) => d.id === dim)!.label.toLowerCase()}</Heading><span className="pc-muted">From the tags of the affected entities · select one to filter the page</span><span className="pc-grow" />
          <ToggleButtonGroup value={dim} onChange={(v) => v && setDim(v as any)} aria-label="Breakdown">{DIMS.map((d) => <ToggleButtonGroup.Item key={d.id} value={d.id}>{d.label}</ToggleButtonGroup.Item>)}</ToggleButtonGroup></div>
        {groups === null ? (error ? <Paragraph className="pc-muted">Not shown: the Davis problems could not be read (see above).</Paragraph> : <ProgressCircle size="small" aria-label="Loading problems" />) : (() => {
          const bs = breakdown(g, dim, (x) => x.occurrences.some((o) => answered.has(o.id)), crit); const d = DIMS.find((x) => x.id === dim)!;
          const tagged = bs.filter((b) => b.value !== NONE).reduce((a, b) => a + b.problems, 0);
          return bs.length === 0 ? <Paragraph className="pc-muted">No problems in this scope.</Paragraph> : (<>
            {tagged === 0 ? <Paragraph className="pc-muted">No affected entity {period} carries {/^[aeiou]/i.test(d.label) ? "an" : "a"} {d.label.toLowerCase()} tag{dim === "owner" ? ". Ownership comes from the owner tags set on entities (Settings › Ownership)" : ""}.</Paragraph> : null}
            <DataTable data={bs.slice(0, 8).map((b) => ({ ...b, key: b.value }))} sortable fullWidth variant={{ rowDensity: "condensed" }} interactiveRows
              rowId={(r: any) => String(r.key)} onActiveRowChange={(id: string | null) => { if (id == null) return; const on = props.scope.group?.dim === dim && props.scope.group.value === id;
                props.onScope({ ...props.scope, group: on ? null : { dim, value: id } }); }}
              columns={[
                { id: "value", header: d.label, accessor: "value", cell: ({ value }: any) => value === NONE ? <span className="pc-muted">{d.none}</span> : <span>{String(value)}</span> },
                { id: "problems", header: "Problems", accessor: "problems", alignment: "right", width: 90 },
                { id: "open", header: "Open", accessor: "open", alignment: "right", width: 80 },
                { id: "high", header: "Critical & major", accessor: "high", alignment: "right", width: 120 },
                { id: "answered", header: "Answered", accessor: "answered", alignment: "right", width: 90 },
              ] as any} />
            {bs.length > 8 ? <Paragraph className="pc-muted ov__more">{bs.length - 8} more.</Paragraph> : null}</>);
        })()}
      </section>

      <section className="ov__card ov__wide">
        <div className="ov__cardhd"><Heading as="h2" level={6}>Signals outside any problem</Heading><span className="pc-muted">Davis events, custom alerts and anomalies that did not become part of a problem · Investigate looks at the latest event of the group</span></div>
        {sigError ? <Paragraph className="pc-muted">Couldn't read Davis events: {sigError}</Paragraph> : signals === null ? <ProgressCircle size="small" aria-label="Loading signals" /> : outside.length === 0 ? <Paragraph className="pc-muted">Every signal {period} is part of a problem.</Paragraph> : (
          <ul className="ov__list">{outside.slice(0, 6).map((x) => (
            <li key={`${x.cat}|${x.name}`}>
              <Chip kind="neutral">{CAT[x.cat] ?? x.cat}</Chip>
              <div className="ov__main"><b className="pc-ell">{x.name}</b>
                <span className="pc-muted pc-ell"><span className="pc-num">{x.n.toLocaleString("en-US")}×</span> on <span className="pc-num">{x.sources}</span> {x.sources === 1 ? "entity" : "entities"} · last {ago(x.last)}</span></div>
              <div className="ov__act">
                {(() => { const ans = props.runs.filter((r) => r.subject?.kind === "event" && r.problem_name === x.name).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
                  if (ans) return <Button size="condensed" onClick={() => props.onOpenRun(String(ans.execution_id).slice(0, 8))}>Investigation<Button.Suffix><ChevronRightIcon /></Button.Suffix></Button>;
                  if (!x.lastId) return null; const label = eventLabel(x.lastId), st = props.invStatus(label);
                  return <Button size="condensed" disabled={!!st} onClick={() => (props.wf.status === "ready" ? props.onInvestigate({ event: x.lastId!, label }) : props.onSetupWorkflow())}>{st === "running" ? "Running…" : st === "queued" ? "Queued" : props.slotsFull ? "Add to queue" : "Investigate"}</Button>; })()}
                <Button size="condensed" onClick={() => sendIntent({ "dt.query": signalEventsQuery(props.scope, x) }, { recommendedAppId: "dynatrace.notebooks", recommendedIntentId: "view-query-in-modal" } as any)}>View events ›</Button></div>
            </li>))}</ul>)}
        {outside.length > 6 ? <Paragraph className="pc-muted ov__more">{outside.length - 6} more groups outside problems.</Paragraph> : null}
      </section>

      </Accordion.SectionContent></Accordion.Section></Accordion>

      <div className="ov__foot pc-muted">
        Investigation workflow: {props.wf.status === "ready" ? `ready (v${props.wf.version})` : props.wf.status === "checking" ? "checking…" : props.wf.status === "outdated" ? `v${props.wf.version}, update available` : props.wf.status === "missing" ? "not set up" : "unavailable"}
        {props.wf.status !== "ready" && props.wf.status !== "checking" ? <> · <Button size="condensed" onClick={props.onSetupWorkflow}>Set up</Button></> : null}
        {" · "}Investigations start only when someone asks for one.
        {" · "}Confirmed by data means the platform re-ran the SRE Agent's queries and every piece of evidence for the cause was confirmed.
      </div>
    </div>
  );
}

function Stat({ n, label, sub, kind, onClick }: { n: React.ReactNode; label: string; sub?: React.ReactNode; kind?: string; onClick?: () => void }) {
  return (
    <button className={`ov__stat ${onClick ? "ov__click" : ""}`} onClick={onClick} disabled={!onClick}>
      <span className={`ov__n ${kind ? `ov__n--${kind}` : ""}`}>{n}</span>
      <span className="ov__l">{label}</span>
      {sub ? <span className="ov__s">{sub}</span> : null}
    </button>
  );
}

