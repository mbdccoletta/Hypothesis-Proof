import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppHeader, HelpMenu } from "@dynatrace/strato-components/layouts";
import { Button } from "@dynatrace/strato-components/buttons";
import { EmptyState, MessageContainer, ProgressCircle } from "@dynatrace/strato-components/content";
import { Modal } from "@dynatrace/strato-components/overlays";
import { FormField, Label, Select, TextInput } from "@dynatrace/strato-components/forms";
import { Paragraph, Text, Heading } from "@dynatrace/strato-components/typography";
import { ToastContainer, showToast } from "@dynatrace/strato-components/notifications";
import { DownloadIcon, RefreshIcon } from "@dynatrace/strato-icons";
import { openApp } from "@dynatrace-sdk/navigation";
import { resolveWorkflow, downloadWorkflow, dtctlWorkflowCommand, WORKFLOW_PERMISSIONS, WORKFLOW_TASKS, type WorkflowState } from "./workflow/workflow";
import { WORKFLOW_VERSION } from "./workflow/version";
import { ProofView, type ProofHandle } from "./proof/ProofView";
import { Journeys } from "./Journeys";
import { OverviewPage } from "./OverviewPage";
import { SegmentsProvider } from "@dynatrace/strato-components/filters";
import { ScopeBar } from "./ScopeBar";
import { useInvestigations, MAX_RUNNING } from "./queue";
import { taskLabel } from "./tasks";
import { SCOPE_KEYS, scopeFromParams, scopeToParams, type Scope } from "./scope";
import { subjectKey, rankedProblems, type Subject } from "./data";
import { loadHistory } from "./incidents";
import { loadProblems, loadRuns, progressOf, startInvestigation, type ProblemRow, type Progress, type Run } from "./data";
import "./app.css";

const APP_ID = "my.reasoning.canvas";
const PENDING_KEY = "proofchain.pending";
type Pending = { id: string; problem: string; started: string };

const readParams = () => window.location.search.replace(/^\?/, "");
const writeParams = (p: string) => window.history.replaceState(null, "", `${window.location.pathname}${p ? `?${p}` : ""}`);
/** a new page: kept in the browser history, so Back and Forward work */
const pushParams = (p: string) => { if (p === readParams()) return; window.history.pushState(null, "", `${window.location.pathname}${p ? `?${p}` : ""}`); };

export function App() {
  const [params, setParams] = useState(readParams);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<Pending | null>(() => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); } catch { return null; } });
  const [prog, setProg] = useState<Progress | null>(null);
  const [wf, setWf] = useState<WorkflowState>({ status: "checking" });
  const [wfDialog, setWfDialog] = useState(false);
  // before an investigation on a workflow that has never succeeded, show the permissions it needs once per session
  const [held, setHeld] = useState<Subject | null>(null);
  const refreshWf = useCallback(async () => { setWf({ status: "checking" }); setWf(await resolveWorkflow()); }, []);
  useEffect(() => { void refreshWf(); }, [refreshWf]);
  const handle = useRef<ProofHandle>(null);

  const q = new URLSearchParams(params);
  const view = q.get("view") === "investigations" ? "list" : (q.get("e") || q.get("p") || q.get("view") === "inv") ? "inv" : q.get("view") === "problems" || q.get("view") === "runs" ? "problems" : "overview";
  const problemsFilter = q.get("view") === "runs" ? "analyzed" : q.get("f") ?? "impact";
  const example = false; // example data removed: it carried one tenant's real data
  const scope = scopeFromParams(q);

  const navigate = useCallback((p: string) => {
    const keep = new URLSearchParams(p), cur = new URLSearchParams(readParams());
    if (cur.get("source") === "example") keep.set("source", "example");
    // the timeframe and segments follow the user across Overview and Problems unless the link sets them
    if (!SCOPE_KEYS.some((k) => keep.has(k))) SCOPE_KEYS.forEach((k) => { const v = cur.get(k); if (v) keep.set(k, v); });
    const s = keep.toString(); pushParams(s); setParams(s);
  }, []);
  useEffect(() => { const back = () => setParams(readParams()); window.addEventListener("popstate", back); return () => window.removeEventListener("popstate", back); }, []);
  const replace = useCallback((p: string) => writeParams(p), []);
  const setScope = useCallback((sc: Scope) => { const cur = new URLSearchParams(readParams()); const s2 = scopeToParams(sc, cur).toString(); writeParams(s2); setParams(s2); }, []);
  const scopeBar = <ScopeBar scope={scope} onChange={setScope} />;

  // old links to the Problems page land on the Overview's problem list
  useEffect(() => { if (view !== "problems") return; const t = setTimeout(() => document.getElementById("ov-problems")?.scrollIntoView({ behavior: "smooth", block: "start" }), 400); return () => clearTimeout(t); }, [view, problemsFilter]);
  const runsRef = useRef<Run[] | null>(null); runsRef.current = runs;
  const [runLimit, setRunLimit] = useState(25); // older answers load on demand, from the Investigations page
  const refresh = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { runs: r, skipped } = await loadRuns(runLimit);
      setRuns(r);
      if (skipped) showToast({ type: "warning", title: `${skipped} document(s) skipped`, message: "They are not in the proofchain/v4 format." });
    } catch (e: any) { // keep what was loaded; never show "no investigations" because a read failed
      const msg = String(e?.message ?? e); setError(msg);
      if (runsRef.current) showToast({ type: "warning", title: "Couldn't refresh the investigations", message: `${msg}. Showing the last ones read.` }); }
    finally { setLoading(false); }
  }, [runLimit]);
  useEffect(() => { void refresh(); }, [refresh]);

  // Follow a run started from the app until the workflow writes its document.
  useEffect(() => {
    if (!pending) { localStorage.removeItem(PENDING_KEY); setProg(null); return; }
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    let stop = false;
    const tick = async () => {
      try {
        const p = await progressOf(pending.id); if (stop) return; setProg(p);
        if (p.state === "SUCCESS") {
          setPending(null); await refresh();
          showToast({ type: "success", title: `Investigation of ${pending.problem} finished`, message: "The platform re-ran the SRE Agent's queries against the data." });
          navigate(`e=${pending.id.slice(0, 8)}`);
        } else if (p.state === "CANCELLED") {
          setPending(null); showToast({ type: "info", title: `Investigation of ${pending.problem} cancelled`, message: "No answer was written." });
        } else if (["ERROR", "UNKNOWN"].includes(p.state)) {
          setPending(null);
          showToast({ type: "critical", title: `Investigation of ${pending.problem} failed`, message: `Workflow state: ${p.state}. If a task failed on permissions, allow these in Workflows → Settings → Authorization settings, then ask again: ${WORKFLOW_PERMISSIONS.join(", ")}. Run ${pending.id.slice(0, 8)}.` });
        }
      } catch { /* retry on next tick */ }
    };
    void tick(); const t = setInterval(tick, 10000);
    return () => { stop = true; clearInterval(t); };
  }, [pending, refresh, navigate]);

  const shown = runs ?? [];
  const pendingRef = useRef(pending); pendingRef.current = pending;
  const [flash, setFlash] = useState(0);
  // what just happened to a request, shown in the Overview's "running" bar where the run is followed (a toast elsewhere)
  const [notice, setNotice] = useState<{ text: string; at: number } | null>(null);
  const inv = useInvestigations(wf.status === "ready" ? wf.id : null, (id, problem) => {
    showToast({ type: "info", title: `Investigating ${problem}`, message: "Started from the queue. Follow it in Investigations." });
    if (!pendingRef.current) setPending({ id, problem, started: new Date().toISOString() });
  }, (id, problem, state) => {
    // the run this browser follows is handled by the pending banner (it opens the answer); the others get a toast
    if (pendingRef.current?.id === id) return;
    void refresh();
    if (state === "SUCCESS") showToast({ type: "success", title: `Investigation of ${problem} is ready`, message: "The platform re-ran the SRE Agent's queries against the data.", lifespan: 20000,
      actions: <Button size="condensed" onClick={() => navigate(`e=${id.slice(0, 8)}`)}>Open the investigation</Button> });
    else if (state === "CANCELLED") showToast({ type: "info", title: `Investigation of ${problem} cancelled`, message: "No answer was written." });
    else showToast({ type: "critical", title: `Investigation of ${problem} did not finish`, message: `Workflow state: ${state}. Run ${id.slice(0, 8)}.` });
  });
  const invStatus = (problem: string): "running" | "queued" | null => inv.running.some((r) => r.problem === problem || r.members?.includes(problem)) ? "running" : inv.queue.some((q) => q.problem === problem || (typeof q.input === "object" && "problems" in q.input && q.input.problems.includes(problem))) ? "queued" : null;
  const slotsFull = inv.running.length >= MAX_RUNNING || inv.queue.length > 0;
  const investigate = async (subject: Subject, checked = false) => {
    if (wf.status !== "ready") { setWfDialog(true); return; }
    if (!checked && wf.lastState !== "SUCCESS" && sessionStorage.getItem("pc.permsSeen") !== "1") { setHeld(subject); setWfDialog(true); return; }
    const problem = subjectKey(subject);
    try {
      const r = await inv.request(subject);
      const onOverview = view === "overview" || view === "problems";
      if (r.started) { if (!pendingRef.current) setPending({ id: r.started, problem, started: new Date().toISOString() }); void inv.refresh(); setFlash(Date.now());
        if (onOverview) setNotice({ text: `Investigating ${problem}: follow it here, it usually takes about 5 minutes`, at: Date.now() });
        else showToast({ type: "info", title: `Investigating ${problem}`, message: "Follow it in Investigations. It usually takes about 5 minutes." }); }
      else if (r.queued) { setFlash(Date.now());
        if (onOverview) setNotice({ text: `${problem} added to the queue, position ${r.queued}: it starts when one of the ${MAX_RUNNING} running investigations finishes`, at: Date.now() });
        else showToast({ type: "info", title: `${problem} added to the queue`, message: `Position ${r.queued}. It starts when one of the ${MAX_RUNNING} running investigations finishes.` }); }
      else if (r.already) showToast({ type: "info", title: `${problem} is already ${r.already}` });
    }
    catch (e: any) { showToast({ type: "critical", title: "Couldn't start the workflow", message: String(e?.body?.error?.message ?? e?.message ?? e) }); }
  };
  // the Overview's problems and events do not depend on the investigations: start them with the documents, not after them
  // (same queries and the same 5-minute caches the Overview reads, so the numbers are unchanged; they just arrive sooner)
  useEffect(() => { if (view !== "overview" && view !== "problems") return;
    rankedProblems(scope).catch(() => {}); loadHistory(scope).catch(() => {}); }, [scope, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const nav = (p: string) => (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.button !== 0) return; e.preventDefault(); navigate(p); };

  return (
    <SegmentsProvider defaultSegments={scope.segments}>
    <div className="pc-app">
      <AppHeader>
        <AppHeader.Navigation>
          <AppHeader.Logo appName="Hypothesis Proof" appIcon={`/platform/app-engine/registry/v1/app-icons/${APP_ID}`} href="?" onClick={nav("")} />
          <AppHeader.NavigationItem isSelected={view === "overview" || view === "problems"} href="?" onClick={nav("")}>Overview</AppHeader.NavigationItem>
          <AppHeader.NavigationItem isSelected={view === "list" || view === "inv"} href="?view=investigations" onClick={nav("view=investigations")}>Investigations</AppHeader.NavigationItem>
        </AppHeader.Navigation>
        <AppHeader.ActionItems>
          <AppHeader.ActionButton prefixIcon={<RefreshIcon />} onClick={() => void refresh()} aria-label="Refresh" showLabel={false}>Refresh</AppHeader.ActionButton>
        </AppHeader.ActionItems>
        <AppHeader.Menus>
          <HelpMenu entries={{
            getStarted: [
              { label: "How to read this screen", onSelect: () => handle.current?.help() },
              { label: "Investigation workflow", onSelect: () => setWfDialog(true) },
            ],
            about: "default",
          }} />
        </AppHeader.Menus>
      </AppHeader>

      {/* progress lives in Investigations (and the Overview live bar); this banner only shows where neither is on screen */}
      {((pending && view === "inv") || example) && (
        <div className="pc-banner2" role="status">{pending ? (
          <MessageContainer variant="primary">
            <MessageContainer.Prefix><ProgressCircle size="small" aria-label="In progress" /></MessageContainer.Prefix>
            <MessageContainer.Description>The SRE Agent is investigating <b>{pending.problem}</b>
              {prog?.total ? <> · <span className="pc-num">{prog.done}</span> of <span className="pc-num">{prog.total}</span> tasks</> : null}
              {prog?.running.length ? <> · now: {prog.running.map(taskLabel).join(", ")}</> : null}
              . This usually takes about 5 minutes.</MessageContainer.Description>
          </MessageContainer>) : (
          <MessageContainer variant="neutral">
            <MessageContainer.Title>Example data</MessageContainer.Title>
            <MessageContainer.Description>Three real SRE Agent investigations from this environment, Nov 25, 2026.</MessageContainer.Description>
            <MessageContainer.Actions><Button size="condensed" onClick={() => navigate("")}>Use environment data</Button></MessageContainer.Actions>
          </MessageContainer>)}
        </div>
      )}

      <div className="pc-main">
        {error && runs === null ? (
          <Center><EmptyState>
            <EmptyState.Visual><EmptyState.VisualPreset context="query" type="something-wrong" /></EmptyState.Visual>
            <EmptyState.Title>Couldn't read the investigations</EmptyState.Title>
            <EmptyState.Details><Paragraph>{error}. Check the app permissions, then try again.</Paragraph></EmptyState.Details>
            <EmptyState.Actions><Button variant="emphasized" color="primary" onClick={() => void refresh()}>Try again</Button></EmptyState.Actions>
          </EmptyState></Center>
        ) : runs === null ? (
          <Center>{loading ? <ProgressCircle aria-label="Loading investigations" /> : null}</Center>
        ) : (view === "overview" || view === "problems") && !example ? (
          <OverviewPage notice={notice} problemsFilter={view === "problems" ? problemsFilter : undefined} scope={scope} toolbar={scopeBar} onScope={setScope} running={inv.running} queue={inv.queue} onDequeue={(p) => void inv.remove(p)} onCancel={async (id) => { try { await inv.cancel(id); } catch (e: any) { showToast({ type: "critical", title: "Couldn't cancel the investigation", message: String(e?.body?.error?.message ?? e?.message ?? e) }); } }} invError={inv.error} flash={flash} invStatus={invStatus} slotsFull={slotsFull} runs={runs ?? []} runsLoaded={runs !== null} wf={wf} pendingProblem={pending?.problem ?? null} onInvestigate={(id) => void investigate(id)}
            onOpenRun={(e8, tab) => navigate(`e=${e8}${tab ? `&tab=${tab}` : ""}`)} onGo={navigate} onSetupWorkflow={() => setWfDialog(true)} />
        ) : view === "list" && !example ? (
          <div className="pc-page">
            <div className="pc-titlebar"><div><Heading as="h1" level={4} className="pc-h1">Investigations</Heading>
              <Text className="pc-muted">Each situation or problem you sent to the SRE Agent: what happened and what to do</Text></div></div>
            <Journeys runs={runs ?? []} running={inv.running} queue={inv.queue} onDequeue={(p) => void inv.remove(p)} onCancel={async (id) => { try { await inv.cancel(id); } catch (e: any) { showToast({ type: "critical", title: "Couldn't cancel the investigation", message: String(e?.body?.error?.message ?? e?.message ?? e) }); } }} more={(runs?.length ?? 0) >= runLimit && runLimit < 200} loading={loading} onMore={() => setRunLimit((n) => Math.min(200, n * 2))} onOpenRun={(e8, tab) => navigate(`e=${e8}${tab ? `&tab=${tab}` : ""}`)} />
          </div>
        ) : shown.length === 0 ? (
          <Center><EmptyState>
            <EmptyState.Visual><EmptyState.VisualPreset context="query" type="no-result" /></EmptyState.Visual>
            <EmptyState.Title>No investigations yet</EmptyState.Title>
            <EmptyState.Details><Paragraph>Pick a Davis problem. The investigation workflow asks the SRE Agent for one investigation per hypothesis, and the platform re-runs every query it reports.</Paragraph></EmptyState.Details>
            <EmptyState.Actions><Button variant="emphasized" color="primary" onClick={() => navigate("")}>Pick a problem</Button></EmptyState.Actions>
          </EmptyState></Center>
        ) : (
          <ProofView runs={shown} wf={wf} params={params} onNavigate={navigate} onReplace={replace} onInvestigate={(id) => void investigate(id)} handle={handle} />
        )}
      </div>

      {wfDialog && (
        <Modal title="Investigation workflow" show onDismiss={() => { setWfDialog(false); setHeld(null); }} size="small"
          footer={<div className="pc-actions">
            {held && wf.status === "ready" ? <Button variant="emphasized" color="primary" onClick={() => { const s = held; sessionStorage.setItem("pc.permsSeen", "1"); setHeld(null); setWfDialog(false); void investigate(s, true); }}>Permissions are allowed, ask the SRE Agent</Button> : null}
            <Button onClick={() => { setWfDialog(false); setHeld(null); }}>{held ? "Not yet" : "Close"}</Button></div>}>
          <WorkflowSetup wf={wf} onChanged={refreshWf} />
        </Modal>
      )}
      <ToastContainer />
    </div>
    </SegmentsProvider>
  );
}


function Center({ children }: { children: React.ReactNode }) { return <div className="pc-center">{children}</div>; }

/** State of the investigation workflow in this environment and how to set it up. Custom apps cannot create workflows
    (automation:workflows:write is reserved for Dynatrace apps), so the app hands over the definition and checks again. */
function WorkflowSetup({ wf, onChanged }: { wf: WorkflowState; onChanged: () => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  // the workflow runs as its owner: without these Workflows authorization settings every investigation fails
  const permList = <div className="pc-perms">{WORKFLOW_PERMISSIONS.map((p) => <code key={p} className="pc-code">{p}</code>)}</div>;
  const permStep = <li className="pc-step">
    <Text><b>Allow its permissions</b></Text>
    <Text>The workflow runs as you. In Workflows, open <b>Settings</b> (gear icon) → <b>Authorization settings</b> and allow:</Text>
    {permList}
    <div><Button size="condensed" onClick={() => openApp("dynatrace.automations", "/workflows")}>Open Workflows</Button></div>
    <Text className="pc-muted">Without them every investigation fails on its first query. If one cannot be allowed, ask an environment admin.</Text>
  </li>;
  const handOver = (existingId?: string) => (<>
    <ol className="pc-steps">
      <li className="pc-step">
        <Text><b>Download the workflow file</b></Text>
        <div><Button variant="emphasized" color="primary" onClick={() => downloadWorkflow()}><Button.Prefix><DownloadIcon /></Button.Prefix>Download workflow JSON</Button></div>
        <Text className="pc-muted">Saves <code className="pc-code">reasoning-canvas-investigation-workflow.json</code> to your Downloads folder.</Text>
      </li>
      <li className="pc-step">
        <Text><b>{existingId ? "Re-apply it" : "Import it"}</b></Text>
        {existingId ? null : <Text>In Workflows, choose <b>Upload</b> and pick the file. <Button size="condensed" onClick={() => openApp("dynatrace.automations", "/workflows")}>Open Workflows</Button></Text>}
        <Text className="pc-muted">{existingId ? "With dtctl, from the folder with the file:" : "Or with dtctl, from the folder with the file:"}</Text>
        <div><code className="pc-code">{dtctlWorkflowCommand(existingId)}</code> <Button size="condensed" onClick={() => { void navigator.clipboard?.writeText(dtctlWorkflowCommand(existingId)); setCopied(true); }}>{copied ? "Copied" : "Copy"}</Button></div>
      </li>
      {permStep}
      <li className="pc-step">
        <Text><b>Check again</b></Text>
        <div><Button onClick={() => void onChanged()}>Check again</Button></div>
      </li>
    </ol>
  </>);
  if (wf.status === "checking") return <div className="pc-wf"><ProgressCircle size="small" aria-label="Checking the workflow" /><Text>Looking for the investigation workflow…</Text></div>;
  if (wf.status === "error") return <div className="pc-wf pc-wf--warn"><Text><b>Couldn't read workflows.</b> {wf.message}. The app needs automation:workflows:read.</Text></div>;
  if (wf.status === "missing") return (
    <div className="pc-wf pc-wf--warn">
      <Text><b>This environment has no investigation workflow yet.</b> The canvas is built from what this workflow writes. Set it up once: "Reasoning Canvas · SRE Agent investigation" (v{WORKFLOW_VERSION}, {WORKFLOW_TASKS} tasks), private to whoever imports it and run as them.</Text>
      {handOver()}
    </div>);
  if (wf.status === "outdated") return (
    <div className="pc-wf pc-wf--warn">
      <Text><b>The investigation workflow is v{wf.version}; this app needs v{WORKFLOW_VERSION}.</b> Re-apply it with the same id so past runs stay linked.</Text>
      {handOver(wf.id)}
    </div>);
  return (
    <div className="pc-wf">
      <Text><b>Ready.</b> "Reasoning Canvas · SRE Agent investigation" v{wf.version}{wf.lastState ? ` · last run: ${wf.lastState.toLowerCase()}` : " · not run yet"}.</Text>
      {wf.lastState === "SUCCESS" ? <Text className="pc-muted">Its runs use your Workflows authorization settings: {WORKFLOW_PERMISSIONS.join(", ")}.</Text>
        : <div className="pc-wf pc-wf--warn"><Text><b>{wf.lastState ? "The last run did not succeed." : "Before the first investigation:"}</b> the workflow runs as you. In Workflows → Settings → Authorization settings, allow:</Text>{permList}</div>}
      <div><Button onClick={() => openApp("dynatrace.automations", `/workflows/${wf.id}`)}>Open in Workflows</Button></div>
    </div>);
}
