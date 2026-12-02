import { Tooltip } from "@dynatrace/strato-components/overlays";
import { openApp, sendIntent } from "@dynatrace-sdk/navigation";
import React, { useEffect, useMemo, useState } from "react";
import { ConfIcon, SevIcon } from "./icons";
import { Chip } from "@dynatrace/strato-components/content";
import { DataTable, type DataTableColumnDef } from "@dynatrace/strato-components/tables";
import { Button } from "@dynatrace/strato-components/buttons";
import { TextInput, ToggleButtonGroup, Checkbox } from "@dynatrace/strato-components/forms";
import { EmptyState, ProgressCircle } from "@dynatrace/strato-components/content";
import { Paragraph, Text, Heading } from "@dynatrace/strato-components/typography";
import { APP_TZ } from "./tz";
import { CriticalIcon, XmarkIcon, BlockIcon, StopwatchIcon, ResourceContentionIcon, UnavailableIcon, ServicesIcon, HostsIcon, ContainerIcon, ApplicationsIcon, SyntheticMonitoringSignetIcon, ProcessIcon, HexagonIcon, DatabaseIcon } from "@dynatrace/strato-icons";
import { loadProblemRecord, rankedProblems, coveredBy, jointLabel, situationSubject, type Run, type Subject } from "./data";
import { isCritical, type Ranked } from "./problems/rank.js";
import { analyze } from "./proof/verdict.js";
import { reassessment, sealOf, type Reassessed } from "./severity";
import { askAssistAboutProblem } from "./assist";
import { rerunReasons } from "./rerun";
import type { WorkflowState } from "./workflow/workflow";
import { periodLabel, type Scope } from "./scope";
import { matches, affectedOf, affectedText } from "./groups";
import { SelectionPanel } from "./SelectionPanel";
import { RelationMap } from "./RelationMap";
import type { RunningInv, QueuedInv } from "./queue";
import { parseSearch, matchSearch, serviceIdsOf, serviceCandidates, dependenciesOf, type Neighbor, type Term } from "./search";

const KIND_SAY: Record<string, string> = { any: "", service: "service ", namespace: "namespace ", cluster: "cluster ", host: "host ", workload: "workload ", owner: "owner ", app: "application " };
const searchSummary = (t: Term[]) => `Searching ${t.map((x) => `${KIND_SAY[x.kind]}“${x.value}”`).join(" and ")}`;
/** Stable table settings: new objects on every render make the table recompute all rows. */
const ACTIVE_PILL = [{ comparator: (r: Row) => r.active, type: "pill" as const, color: "var(--dt-colors-charts-status-critical-default, #e5384f)" }];
const rowKey = (r: Row) => r.key;
const TABLE_VARIANT = { rowDensity: "condensed" as const, verticalDividers: true };
/** Two independent filters: which problems (view) and whether the SRE Agent answered them (answer). */
type View = "open" | "impact" | "all";
type Answer = "any" | "answered" | "none";
const VIEWS: { id: View; label: string }[] = [{ id: "open", label: "Open" }, { id: "impact", label: "Critical & major" }, { id: "all", label: "All" }];
const ANSWERS: { id: Answer; label: string }[] = [{ id: "any", label: "Any" }, { id: "answered", label: "Answered" }, { id: "none", label: "Not investigated" }];
/** Older links (?f=…) still land on the right view. */
const fromLink = (f?: string): { view: View; answer: Answer } =>
  f === "open" ? { view: "open", answer: "any" } : f === "all" || f === "assist" || f === "agent" ? { view: "all", answer: "any" }
  : f === "unanswered" ? { view: "all", answer: "none" } : f === "analyzed" ? { view: "all", answer: "answered" } : { view: "impact", answer: "any" };
const CAT: Record<string, string> = { AVAILABILITY: "Availability", ERROR: "Error", SLOWDOWN: "Slowdown", RESOURCE_CONTENTION: "Resource contention", CUSTOM_ALERT: "Custom alert", INFO: "Info", MONITORING_UNAVAILABLE: "Monitoring unavailable" };
const catName = (c: string) => CAT[c] ?? c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase());
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const dur = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`);
/** Dynatrace problem severity (event.severity), worded as the Problems app words it. */
const LEVEL: Record<string, { shape: string; cls: string; say: string }> = {
  Critical: { shape: "critical", cls: "bad", say: "Dynatrace severity 1: Critical" },
  Major: { shape: "critical", cls: "warn", say: "Dynatrace severity 2: Major" },
  Minor: { shape: "warning", cls: "warn", say: "Dynatrace severity 3: Minor" },
  Warning: { shape: "warning", cls: "neutral", say: "Dynatrace severity 4: Warning" },
  Informational: { shape: "info", cls: "neutral", say: "Dynatrace severity 5: Informational" },
  "Not set": { shape: "none", cls: "neutral", say: "Dynatrace has no severity on this problem: its events did not set event.severity" } };
/** Dynatrace Problems app vocabulary and formats. */
const IMPACT_NAME: Record<string, string> = { Application: "Frontends", Services: "Services", Infrastructure: "Infrastructure", Synthetic: "Synthetic", Environment: "Environment" };
function CatIcon({ c }: { c: string }) {
  if (c === "ERROR") return <span className="dtp-ico dtp-ico--circle"><XmarkIcon /></span>;
  if (c === "AVAILABILITY") return <BlockIcon />;
  if (c === "SLOWDOWN") return <StopwatchIcon />;
  if (c === "RESOURCE_CONTENTION") return <ResourceContentionIcon />;
  if (c === "MONITORING_UNAVAILABLE") return <UnavailableIcon />;
    return <span className="dtp-ico dtp-ico--dashed" />;
}
function EntIcon({ type }: { type?: string }) {
  const t = type ?? "";
  if (t === "Service" || t === "Endpoint") return <ServicesIcon />;
  if (t === "Host" || t === "Node") return <HostsIcon />;
  if (t === "Workload" || t === "Pod" || t === "Namespace" || t === "Cluster") return <ContainerIcon />;
  if (/app/i.test(t)) return <ApplicationsIcon />;
  if (/Synthetic|HTTP/.test(t)) return <SyntheticMonitoringSignetIcon />;
  if (t === "Process") return <ProcessIcon />;
  if (t === "Queue" || t === "Database") return <DatabaseIcon />;
  return <HexagonIcon />;
}
const EntChip = ({ name, type }: { name: string; type?: string }) => <Chip size="condensed" className="pb-ent"><EntIcon type={type} /> {name}</Chip>;
function ImpactIcon({ i }: { i: string }) {
  if (i === "Application") return <ApplicationsIcon />;
  if (i === "Services") return <ServicesIcon />;
  if (i === "Infrastructure") return <HostsIcon />;
  if (i === "Synthetic") return <SyntheticMonitoringSignetIcon />;
  return <HexagonIcon />;
}
/** In the user's Dynatrace timezone, as the platform apps show times. */
const TZ = APP_TZ;
const fmtStart = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
const durMs = (g: Ranked) => Math.max(0, (g.latest.end && !g.active ? Date.parse(g.latest.end) : Date.now()) - Date.parse(g.latest.start));
function fmtDur(ms: number) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60), d = Math.floor(h / 24), w = Math.floor(d / 7);
  if (m < 60) return `${m} min ${s % 60} s`;
  if (h < 24) return `${h} h ${m % 60} min`;
  if (d < 7) return `${d} d ${h % 24} h`;
  return d % 7 ? `${w} w ${d % 7} d` : `${w} w`;
}
const IMPACT_SAY: Record<string, string> = { Application: "application impact", Synthetic: "synthetic impact", Services: "service impact", Infrastructure: "infrastructure impact", Environment: "environment impact" };

type Row = Ranked & { why?: string[] | null; viaDep?: boolean; run: Run | null; trust: { level: string; word: string; reason: string } | null; re: Reassessed | null; eff: string; effNum: number };

/** Entity list: one line per problem group, details and actions in a side panel. Scales to hundreds of problems. */
export function ProblemsPage(props: { scope: Scope; toolbar?: React.ReactNode; initialFilter?: string; runs: Run[]; wf: WorkflowState; canInvestigate: boolean; busyProblem: string | null; running: RunningInv[]; queue: QueuedInv[]; embedded?: boolean; onCounts?: (c: { open: number; impact: number; all: number; byAgent: number }) => void; preselect?: { ids: string[]; n: number } | null; onPreselectUsed?: () => void; window?: { from: number; to: number } | null; onClearWindow?: () => void; invStatus: (problem: string) => "running" | "queued" | null; slotsFull: boolean; onInvestigate: (s: Subject) => Promise<void> | void; onOpenRun: (exec8: string, tab?: string) => void; onSetupWorkflow: () => void }) {
  const [rows, setRows] = useState<Ranked[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const init = fromLink(props.initialFilter);
  const [view, setView] = useState<View>(init.view);
  const [answer, setAnswer] = useState<Answer>(init.answer);
  const [search, setSearch] = useState("");
  const sk = JSON.stringify(props.scope);
  useEffect(() => { setRows(null); setError(null); rankedProblems(props.scope, false, true).then(setRows, (e) => setError(String(e?.message ?? e))); }, [sk]);

  const data: Row[] = useMemo(() => (rows ?? []).filter((g) => matches(g, props.scope.group ?? null)).map((g) => {
    const ids = new Set(g.occurrences.map((o) => o.id));
    const run = props.runs.filter((r) => coveredBy(r).some((x) => ids.has(x))).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;
    let trust: Row["trust"] = null;
    if (run) { try { trust = analyze(run).trust; } catch { /* unreadable run */ } }
    const re = reassessment(g, run);
    return { ...g, run, trust, re, eff: re ? re.to : g.level, effNum: re ? re.toNum : g.sevNum ?? 9 };
  }), [rows, props.runs, sk]);

  const inView = (g: Row, v: View) => v === "all" || (v === "impact" ? isCritical(g.eff) : g.active);
  // the Overview cards show the same counts as these filters
  useEffect(() => { if (rows) props.onCounts?.({ open: data.filter((g) => inView(g, "open")).length, impact: data.filter((g) => inView(g, "impact")).length, all: data.length, byAgent: data.filter((g) => inView(g, "impact") && g.re).length }); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const inAnswer = (g: Row, a: Answer) => a === "any" || (a === "answered" ? !!g.run : !g.run);
  // search: words, phrases or qualifiers; each result says why it matched. With dependencies on, problems on services that call or are called by the searched service join the list.
  const terms = useMemo(() => parseSearch(search), [search]);
  const svcWords = serviceCandidates(terms);
  const [withDeps, setWithDeps] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [bulk, setBulk] = useState(false);
  const [clearN, setClearN] = useState(0); // the table owns its selection; clearing remounts it
  const clearPicked = () => { setPicked({}); setClearN((n) => n + 1); };
  useEffect(() => { setPicked({}); }, [view, answer]); // a new filter remounts the table, which drops its selection
  const [deps, setDeps] = useState<{ word: string; list: Neighbor[] | null; error?: string } | null>(null);
  // a situation's "Problems ›" ticks its problems: show every row, then tick the ones it names once they are listed
  const pending = React.useRef<Set<string> | null>(null);
  useEffect(() => { const p = props.preselect; if (!p?.ids.length) return;
    pending.current = new Set(p.ids); setView("all"); setAnswer("any"); setSearch(""); props.onPreselectUsed?.(); }, [props.preselect?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // a window picked on the chart shows every problem in it: drop the other filters so none is hidden
  const winSeen = React.useRef(props.window ? `${props.window.from}-${props.window.to}` : "");
  useEffect(() => { const k = props.window ? `${props.window.from}-${props.window.to}` : ""; if (k === winSeen.current) return; winSeen.current = k;
    if (props.window) { setView("all"); setAnswer("any"); setSearch(""); } }, [props.window?.from, props.window?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const depWord = withDeps && svcWords.length === 1 && terms.length === 1 ? svcWords[0] : null;
  useEffect(() => { if (!depWord) { setDeps(null); return; } let on = true; setDeps({ word: depWord, list: null });
    const t = setTimeout(() => dependenciesOf(depWord).then((list) => on && setDeps({ word: depWord, list }), (e) => on && setDeps({ word: depWord, list: [], error: String(e?.message ?? e) })), 350);
    return () => { on = false; clearTimeout(t); }; }, [depWord]);
  const shown: Row[] = useMemo(() => {
    const w = props.window;
    const base = data.filter((g) => inView(g, view) && inAnswer(g, answer) && (!w || g.occurrences.some((o) => { const t = Date.parse(o.start); return t >= w.from && t < w.to; }))).sort((a, b) => Number(b.active) - Number(a.active) || Date.parse(b.latest.start) - Date.parse(a.latest.start));
    if (!terms.length) return base.map((g) => ({ ...g, why: null }));
    const direct = base.flatMap((g) => { const w = matchSearch(g, terms); return w ? [{ ...g, why: w, viaDep: false }] : []; });
    if (!depWord || !deps?.list?.length) return direct;
    const nb = new Map(deps.list.map((n) => [n.id, n])), got = new Set(direct.map((g) => g.key));
    const extra = base.flatMap((g) => { if (got.has(g.key)) return [];
      const hit = [...serviceIdsOf(g).keys()].map((id) => nb.get(id)).find(Boolean);
      return hit ? [{ ...g, why: [`via dependency · ${hit.name} (${hit.via})`], viaDep: true }] : []; });
    return [...direct, ...extra];
  }, [data, view, answer, terms, depWord, deps, props.window]);
  useEffect(() => { const want = pending.current; if (!want) return;
    const hit = shown.filter((g) => want.has(g.latest.id) || g.occurrences.some((o) => want.has(o.id)));
    if (!hit.length) return; pending.current = null; setPicked(Object.fromEntries(hit.slice(0, 5).map((g) => [g.key, true])));
    if (props.embedded) setTimeout(() => document.getElementById("ov-problems")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedRows = Object.entries(picked).filter(([, v]) => v).map(([k]) => shown.find((g) => g.key === k)).filter(Boolean) as Row[];
  const showMap = pickedRows.length >= 2 && pickedRows.length <= 10;
  // a row opens its investigation when the SRE Agent answered it, otherwise the problem in the Dynatrace Problems app
  const openRow = React.useCallback((g: Row) => {
    if (g.run) return props.onOpenRun(String(g.run.execution_id).slice(0, 8));
    const ev = g.latest.eventId; // the Problems app's own intent for one problem
    if (ev) return sendIntent({ "event.id": ev, "event.kind": "DAVIS_PROBLEM" }, { recommendedAppId: "dynatrace.davis.problems", recommendedIntentId: "view-problem" } as any);
    openApp("dynatrace.davis.problems");
  }, [props.onOpenRun]);
  const onActive = React.useCallback((id: string | null) => { const g = id == null ? undefined : shown.find((x) => x.key === String(id)); if (g) openRow(g); }, [shown, openRow]);

  // two-line cells: what it is on top, the detail that qualifies it underneath. Fits without scrolling sideways.
  // the same columns, in the same order, as the Dynatrace Problems app; Severity and SRE Agent are this app's additions at the end
  const columns = useMemo<DataTableColumnDef<Row>[]>(() => [
    { id: "id", header: "ID", accessor: (g: Row) => g.latest.id, width: 130, cell: ({ rowData }) => (
      <span className={`dtp-id ${rowData.active ? "dtp-id--active" : ""}`}>{rowData.latest.id}</span>) },
    { id: "name", header: "Name", accessor: (g: Row) => g.latest.name, width: "2fr", minWidth: 160, cell: ({ rowData }) => (
      <div className="pb-c"><button className="pb-name dtp-name pc-ell" title={rowData.latest.name} onClick={(e) => { e.stopPropagation(); openRow(rowData); }}>{rowData.latest.name}</button>
        {rowData.why?.length ? <span className={`pb-why pc-ell ${rowData.viaDep ? "pb-why--dep" : ""}`} title={rowData.why.join(" · ")}>Matched: {rowData.why.join(" · ")}</span> : null}</div>) },
    { id: "answer", header: "SRE Agent", accessor: (g: Row) => (g.trust ? ({ good: 3, warn: 2, bad: 1 } as any)[g.trust.level] ?? 0 : 0), width: 200, cell: ({ rowData }) => rowData.trust
      ? <div className="pb-c"><Tooltip text={rowData.trust.reason}><span className={`pb-lvl pb-ans--${rowData.trust.level}`}><span aria-hidden className="pc-ico"><ConfIcon level={rowData.trust.level} /></span> {rowData.trust.word}</span></Tooltip>
        <span className="pb-sub">answered {ago(String(rowData.run?.created_at ?? rowData.latest.start))}</span></div>
      : <span className="pb-sub">Not investigated</span> },
    { id: "status", header: "Status", accessor: (g: Row) => (g.active ? 0 : 1), width: 100, cell: ({ rowData }) => rowData.active
      ? <Chip size="condensed" color="critical"><CriticalIcon /> Active</Chip> : <Chip size="condensed">Closed</Chip> },
    { id: "category", header: "Category", accessor: (g: Row) => g.category, width: 150, cell: ({ rowData }) => <span className="dtp-cat pc-ell"><CatIcon c={rowData.severity} /> {rowData.category}</span> },
    { id: "entities", header: "Affected entities", accessor: (g: Row) => affectedOf(g)[0]?.name ?? "", width: "2fr", minWidth: 180, cell: ({ rowData }) => {
      const a = affectedOf(rowData); if (!a.length) return <span />;
      return <span className="dtp-ents" title={affectedText(a)}><EntChip name={a[0].name} type={a[0].types[0]} />{a.length > 1 ? <span className="dtp-more">+ {a.length - 1}</span> : null}</span>; } },
    { id: "started", header: "Started", accessor: (g: Row) => Date.parse(g.latest.start), width: 140, cell: ({ rowData }) => <span>{fmtStart(rowData.latest.start)}</span> },
    { id: "duration", header: "Duration", accessor: (g: Row) => durMs(g), width: 100, alignment: "right", cell: ({ rowData }) => <span>{fmtDur(durMs(rowData))}</span> },
    { id: "severity", header: "Severity", accessor: (g: Row) => g.effNum, width: 150, cell: ({ rowData }) => {
      const l = LEVEL[rowData.eff] ?? LEVEL["Not set"], re = rowData.re;
      return <div className="pb-c" title={re ? `Dynatrace: ${re.from}. After the SRE Agent analysis: ${re.to}. ${re.why} (${sealOf(re).toLowerCase()})` : l.say}>
        <span className={`pb-lvl pb-lvl--${l.cls}`}><span aria-hidden className="pc-ico"><SevIcon shape={l.shape as any} /></span> {rowData.eff}</span>
        {re ? <span className="pb-sub pc-ell">{/^not set/i.test(re.from) ? "Assessed by the SRE Agent" : `Dynatrace: ${re.from}`}</span> : null}</div>; } },
  ], []);

  if (error) return <div className="pc-center"><EmptyState><EmptyState.Title>Couldn't list problems</EmptyState.Title><EmptyState.Details><Paragraph>{error}. The app needs storage:events:read.</Paragraph></EmptyState.Details></EmptyState></div>;
  if (!rows) return <div className="pc-center"><ProgressCircle aria-label="Loading problems" /></div>;
  return (
    <div className="pb">
      <div className={`${props.embedded ? "pb__emb" : "pc-page"} pb__list`}>
        {props.embedded ? <div className="pb__embhd"><Heading as="h2" level={6}>All problems</Heading>
          {props.window ? <Button size="condensed" onClick={props.onClearWindow}>{new Date(props.window.from).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ })} – {new Date(props.window.to).toLocaleString("en-US", new Date(props.window.to).toDateString() === new Date(props.window.from).toDateString() ? { hour: "numeric", minute: "2-digit", timeZone: TZ } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ })} ✕</Button>
            : <span className="pc-muted">Whole period · click a dot or drag over the chart to narrow to a window</span>}</div> :
        <div className="pc-titlebar">
          <div><Heading as="h1" level={4} className="pc-h1">Problems</Heading>
            <Text className="pc-muted">Davis problems {periodLabel(props.scope)} · what the SRE Agent found, and what is still waiting</Text></div>
          {props.toolbar}
        </div>}
        <div className="pc-filters">
          <ToggleButtonGroup value={view} onChange={(v) => { if (v) setView(v as any); }} aria-label="Problems">
            {VIEWS.map((f) => <ToggleButtonGroup.Item key={f.id} value={f.id}>{f.label}&nbsp;<span className="pc-num">{data.filter((g) => inView(g, f.id)).length}</span></ToggleButtonGroup.Item>)}
          </ToggleButtonGroup>
          <div className="pb-grp" role="group" aria-label="SRE Agent answer">
            <span className="pb-grpl">SRE Agent</span>
            <ToggleButtonGroup value={answer} onChange={(v) => { if (v) setAnswer(v as any); }} aria-label="SRE Agent answer">
            {ANSWERS.map((f) => <ToggleButtonGroup.Item key={f.id} value={f.id}>{f.label}{f.id === "any" ? null : <>&nbsp;<span className="pc-num">{data.filter((g) => inView(g, view) && inAnswer(g, f.id)).length}</span></>}</ToggleButtonGroup.Item>)}
            </ToggleButtonGroup>
          </div>

          <span className="pc-grow" />
          <div className="pc-search"><TextInput value={search} onChange={setSearch} placeholder="Try: service frontend · namespace:astroshop · P-26116103" /></div>
          <Tooltip text="Also show problems on services that call, or are called by, the searched service (Dynatrace topology)"><span className="pb-deps">
            <Checkbox name="deps" value={withDeps} onChange={(v) => setWithDeps(!!v)}>Include dependencies</Checkbox></span></Tooltip>
        </div>
        {terms.length ? <Paragraph className="pb-searchsum pc-muted">{searchSummary(terms)} · <span className="pc-num">{shown.filter((g) => !g.viaDep).length}</span> matching{depWord ? (deps?.list == null ? " · looking up dependencies…" : deps.error ? ` · dependencies unavailable: ${deps.error}` : ` · ${shown.filter((g) => g.viaDep).length} via ${deps.list.length} dependent service${deps.list.length === 1 ? "" : "s"}`) : withDeps && svcWords.length !== 1 ? " · dependencies need a single service name" : ""}</Paragraph> : null}
        {(() => { const ids = Object.entries(picked).filter(([, v]) => v).map(([k]) => shown.find((g) => g.key === k)).filter(Boolean) as Row[];
          // always on screen, so selecting a row never moves the table under the pointer
          if (!ids.length) { // nothing selected: offer the situation of the open problems the search or group filter points at, in the same bar
            const scoped = terms.length > 0 || !!props.scope.group;
            const open = shown.filter((g) => g.active && !g.viaDep);
            if (!scoped || open.length < 2) return <div className="dtp-bulk dtp-bulk--idle pc-muted">Tick up to 5 problems to ask the SRE Agent about them together.</div>;
            const top = [...open].sort((a, b) => a.effNum - b.effNum || Date.parse(a.latest.start) - Date.parse(b.latest.start)).slice(0, 5);
            const what = terms.length ? searchSummary(terms).replace(/^Searching /, "") : `${props.scope.group!.dim} ${props.scope.group!.value}`;
            return <div className="dtp-bulk dtp-bulk--sit"><span><b className="pc-num">{open.length}</b> open problems for {what}</span>
              <Button variant="accent" color="primary" disabled={bulk || !props.canInvestigate} title={top.map((g) => `${g.latest.id} ${g.latest.name}`).join("\n")}
                onClick={async () => { setBulk(true); try { await props.onInvestigate(situationSubject(top.map((g) => g.latest.id))); } finally { setBulk(false); } }}>
                {`Analyze the situation${open.length > 5 ? " (5 most critical)" : ""}`}</Button>
              <span className="pc-muted">{open.length > 5 ? `Covers ${top.map((g) => g.latest.id).join(", ")}. Select others by hand to choose.` : "One SRE Agent run: origin, effects and independent problems, with what to do first."}</span></div>;
          }
          return <div className="pb-sel"><div className="dtp-bulk"><span title={ids.map((g) => `${g.latest.id} ${g.latest.name}`).join("\n")}><b className="pc-num">{ids.length}</b> selected</span>
            <span className="pc-grow" />
            <Tooltip text="One SRE Agent run per problem, for a full root cause of each"><Button disabled={bulk}
              onClick={async () => { setBulk(true); try { for (const g of ids) await props.onInvestigate(g.latest.id); clearPicked(); } finally { setBulk(false); } }}>
              Investigate each separately</Button></Tooltip>
            <Button size="condensed" onClick={clearPicked}>Clear</Button></div>
            <SelectionPanel picked={ids} all={data} runs={props.runs} canInvestigate={props.canInvestigate} slotsFull={props.slotsFull}
              onInvestigate={async (sub) => { await props.onInvestigate(sub); }} onOpenRun={props.onOpenRun} onDone={clearPicked} />
            </div>; })()}
        {
        shown.length ? (<div className="pb-tablewrap">
          {showMap ? <aside className="pb__det pb__det--overlay" aria-label="Relationship map"><RelationMap problems={pickedRows} /></aside> : null}
          <DataTable key={`${view}-${answer}-${clearN}`} data={shown} columns={columns} sortable fullWidth resizable variant={TABLE_VARIANT}
            rowThresholds={ACTIVE_PILL}
            rowId={rowKey} interactiveRows selectableRows={{ limit: 5, selectAllBehavior: "page" }} selectedRows={picked} onRowSelectionChange={setPicked}
            onActiveRowChange={onActive}>
            <DataTable.Pagination defaultPageSize={25} pageSizeOptions={[25, 50, 100]} />
          </DataTable></div>) : <Paragraph className="pc-muted">No problems match these filters.</Paragraph>}
      </div>

    </div>
  );
}

