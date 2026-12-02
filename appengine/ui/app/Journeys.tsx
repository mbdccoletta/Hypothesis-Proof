import { Tooltip } from "@dynatrace/strato-components/overlays";
import React, { useEffect, useMemo, useState } from "react";
import { ConfIcon, FixIcon } from "./icons";
import { ChevronRightIcon } from "@dynatrace/strato-icons";
import { Button } from "@dynatrace/strato-components/buttons";
import { Checkbox, Select, TextInput, ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { Chip, EmptyState, ProgressBar } from "@dynatrace/strato-components/content";
import { Paragraph } from "@dynatrace/strato-components/typography";
import { APP_TZ } from "./tz";
import { latestPerSubject, openNow, rankedProblems, type Run } from "./data";
import { checkFixes, type FixCheck } from "./fixes";
import type { RunningInv, QueuedInv } from "./queue";
import { analyze } from "./proof/verdict.js";
import { ANTICIPATE, loadOrigins, type Origin } from "./origins";
import { CONF_COLOR } from "./confidence";

/**
 * Investigations as a feed of findings: one line per cause the SRE Agent found (answers that reach the same cause are
 * one line), its fix right under it, and the detail opening in place: the situations asked, the thinking map, the fix steps.
 * Investigations still running sit on top with their progress.
 */
const TZ = APP_TZ;
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
const whenAt = (t: number) => { const d = new Date(t), today = new Date().toLocaleDateString("en-US", { timeZone: TZ }) === d.toLocaleDateString("en-US", { timeZone: TZ });
  return today ? `Today ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })}` : at(t); };
const at = (t: number) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
const COL: Record<string, string> = { ...CONF_COLOR, run: "#4c8dff" };
const RANK: Record<string, number> = { good: 0, warn: 1, bad: 2 };

/** What the SRE Agent is doing now, from the workflow step that is running. */
const stepWord = (steps: string[]) => { const s = steps[0] ?? "";
  return /triage|context|get_problem/.test(s) ? "Reading the problem and forming hypotheses" : /test_h|find_/.test(s) ? "Testing the hypotheses against data"
    : /verify/.test(s) ? "Re-running the queries" : /adjudicate|chosen/.test(s) ? "Choosing the root cause" : /remediate/.test(s) ? "Writing how to fix" : /assemble/.test(s) ? "Saving the answer" : "Starting"; };
type Kind = "situation" | "problem" | "anticipate";
const KIND_WORD: Record<Kind, string> = { anticipate: "Anticipate", situation: "Situation", problem: "Problem" };
type Ans = { key: string; e8: string; at: number; kind: Kind; title: string; sub: string; cause: string; fix: string[]; level: string; word: string;
  from: string; proven: number; steps: number; ruled: number; hyps: number; ids: string[]; open: number; sev: number };
type Finding = { id: string; answers: Ans[]; best: Ans; ids: Set<string>; open: number; w: Set<string> };

const SEV_NUM: Record<string, number> = { critical: 1, major: 2, minor: 3, warning: 4, info: 5 };
/** The most critical severity the SRE Agent gave in this run (1 critical … 5 info), 9 when it gave none. */
const sevOf = (run: Run) => { const ns: number[] = [];
  const s: any = run.severity; if (s && Number(s.assessed)) ns.push(Number(s.assessed));
  for (const p of Object.values((run as any).relationship?.problems ?? {}) as any[]) if (Number(p?.severity)) ns.push(Number(p.severity));
  for (const p of Object.values((run as any).situation?.problems ?? {}) as any[]) { const n = SEV_NUM[String(p?.severity_name ?? "").toLowerCase()]; if (n) ns.push(n); }
  return ns.length ? Math.min(...ns) : 9; };
type Sort = "new" | "old" | "crit" | "open" | "conf" | "kind" | "size";
const SORTS: [Sort, string][] = [["new", "Newest first"], ["old", "Oldest first"], ["crit", "Most critical first"], ["open", "Open problems first"], ["conf", "Confirmed by data first"], ["kind", "By type: situations, anticipate, problems"], ["size", "Most problems first"]];
const SEV_WORD: Record<number, [string, "critical" | "warning" | "neutral"]> = { 1: ["Critical", "critical"], 2: ["Major", "warning"], 3: ["Minor", "neutral"], 4: ["Warning", "neutral"], 5: ["Info", "neutral"] };
const KIND_ORDER: Record<string, number> = { situation: 0, anticipate: 1, problem: 2 };

const clean = (x: unknown) => { const s = String(x ?? "").trim(); return s && s !== "undefined" && s !== "null" ? s : ""; };
/** The headline: the cause up to its first clause break, about one line. */
const headline = (c: string) => { const cut = c.split(/;|\s[—–-]\s|, (?:causing|triggering|leading|making|which|generating|propagat)/i)[0].trim();
  return cut.length > 220 ? `${cut.slice(0, 217).replace(/\s+\S*$/, "")}…` : cut; };
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 3));
const STOP = new Set(["that","this","with","from","into","which","while","when","their","than","there","after","before","since","because","caused","causing","due","were","was","been","have","has","the","and","for","its","times","limit","error","errors","service","pod","pods"]);
/** Same finding: most of the shorter cause's distinctive words appear in the other (at least 3 of them). */
const similar = (a: Set<string>, b: Set<string>) => { const A = [...a].filter((w) => !STOP.has(w)), B = new Set([...b].filter((w) => !STOP.has(w)));
  if (A.length < 3 || B.size < 3) return false; const n = A.filter((w) => B.has(w)).length; return n >= 3 && n / Math.min(A.length, B.size) >= 0.4; };

function describe(o: Origin | undefined, run: Run | undefined, key: string): { title: string; sub: string; kind: Kind } {
  if (o) return { title: o.label, sub: o.title, kind: ANTICIPATE.has(o.type) ? "anticipate" : "situation" };
  const ids: string[] = run?.subject?.problems ?? [];
  if (ids.length > 1) return { title: `${clean(run?.subject?.names?.[ids[0]]) || "Situation"} +${ids.length - 1}`, sub: `${ids.length} problems`, kind: "situation" };
  const k = clean(key);
  return { title: clean(run?.problem_name) || clean(run?.subject?.names?.[key]) || k || `Investigation ${String(run?.execution_id ?? "").slice(0, 8)}`, sub: k, kind: "problem" };
}

/** What was sent to the SRE Agent, as a Strato chip. */
const Kind = ({ k }: { k: Kind }) => <Chip size="condensed" color={k === "anticipate" ? "warning" : k === "situation" ? "primary" : "neutral"} className="fd__kc">{KIND_WORD[k]}</Chip>;

export function Journeys(props: { runs: Run[]; running: RunningInv[]; queue: QueuedInv[]; more?: boolean; loading?: boolean; onMore?: () => void; onCancel?: (id: string) => Promise<void> | void; onDequeue?: (problem: string) => void; onOpenRun: (e8: string, tab?: string) => void }) {
  const [origins, setOrigins] = useState<Record<string, Origin>>({});
  useEffect(() => { void loadOrigins().then(setOrigins); }, [props.running.length, props.queue.length]);
  // the search and the filter live in the URL, so Back from an investigation returns to the same list
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [lvl, setLvl] = useState<string>(() => new URLSearchParams(window.location.search).get("c") ?? "all");
  // suggested fixes checked against current data: the latest answer of each problem open or closed in the last 24 h (the same check as "Check fix")
  const [fx, setFx] = useState<FixCheck[] | null>(null);
  const [needFix, setNeedFix] = useState(false);
  useEffect(() => { let on = true; setFx(null); rankedProblems().then((g) => checkFixes(props.runs, g)).then((x) => on && setFx(x), () => on && setFx([])); return () => { on = false; }; }, [props.runs]);
  const fixOf = (f: Finding) => { const cs = (fx ?? []).filter((c) => f.answers.some((a) => a.e8 === c.e8));
    return { present: cs.filter((c) => c.result === "FAIL").length, gone: cs.filter((c) => c.result === "PASS").length, n: cs.length, e8: cs[0]?.e8 }; };
  const [sort, setSort] = useState<Sort>(() => (SORTS.find(([k]) => k === new URLSearchParams(window.location.search).get("s"))?.[0] ?? "new"));
  useEffect(() => { const u = new URLSearchParams(window.location.search); if (q) u.set("q", q); else u.delete("q"); if (lvl !== "all") u.set("c", lvl); else u.delete("c"); if (sort !== "new") u.set("s", sort); else u.delete("s");
    const s = u.toString(); if (s !== window.location.search.replace(/^\?/, "")) window.history.replaceState(window.history.state, "", `${window.location.pathname}${s ? `?${s}` : ""}`); }, [q, lvl, sort]);
  const [open, setOpen] = useState<string | null>(null);
  // open right now, from Davis: the run only knows which problems were open when it was asked
  const [live, setLive] = useState<Set<string> | null>(null);
  useEffect(() => { let on = true; const ids = props.runs.flatMap((r) => (r.subject?.problems?.length ? r.subject.problems : [r.problem]).map(String));
    const starts: Record<string, string> = {}; for (const r of props.runs) { const ss = r.subject?.starts ?? {}; for (const [k, v] of Object.entries(ss)) if (v) starts[k] = String(v); if (r.problem_start) starts[String(r.problem)] = String(r.problem_start); }
    openNow(ids, starts).then((x) => on && setLive(x), () => on && setLive(null)); return () => { on = false; }; }, [props.runs]);
  const [stop, setStop] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now()); // elapsed time of the running investigations
  useEffect(() => { if (!props.running.length) return; const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, [props.running.length]);

  const findings = useMemo(() => {
    const seen = new Set<string>(), list: Ans[] = [];
    for (const run of latestPerSubject(props.runs)) { const key = String(run.problem); if (seen.has(key)) continue; seen.add(key);
      let a: ReturnType<typeof analyze> | null = null; try { a = analyze(run); } catch { a = null; }
      const d = describe(origins[key], run, key), ids: string[] = (run.subject?.problems?.length ? run.subject.problems : [key]).map(String);
      list.push({ key, e8: String(run.execution_id).slice(0, 8), at: Date.parse(String(run.created_at)), ...d, from: origins[key] ? [origins[key].label, origins[key].title].filter(Boolean).join(" · ") : "",
        cause: clean(run.root_cause) || clean(run.selected_root_cause?.why), fix: (a?.FIX ?? []).map((f: any) => clean(f.action)).filter(Boolean),
        level: a?.trust.level ?? "bad", word: a?.trust.word ?? "Confirmation pending", proven: a?.provenN ?? 0, steps: a?.chain.length ?? 0,
        ruled: (run.hypotheses ?? []).filter((h: any) => h.status === "refuted").length, hyps: (run.hypotheses ?? []).length,
        ids, open: ids.filter((id) => (live ? live.has(id) : run.subject?.open?.[id])).length, sev: sevOf(run) });
    }
    const out: Finding[] = [];
    for (const a of list.sort((x, y) => y.at - x.at)) {
      const w = words(a.cause), f = out.find((x) => similar(x.w, w) || x.answers.some((y) => y.ids.slice().sort().join() === a.ids.slice().sort().join()));
      if (f) { f.answers.push(a); a.ids.forEach((id) => f.ids.add(id)); if (RANK[a.level] < RANK[f.best.level]) f.best = a; }
      else out.push({ id: a.e8, answers: [a], best: a, ids: new Set(a.ids), open: 0, w });
    }
    for (const f of out) f.open = Math.max(...f.answers.map((a) => a.open));
    return out;
  }, [props.runs, origins, live]);

  const running = useMemo(() => [
    ...props.running.map((r) => ({ id: r.id, key: r.problem, ...describe(origins[r.problem], undefined, r.problem), done: r.done ?? 0, total: r.total ?? 0, queued: false, started: Date.parse(r.started), step: r.step ?? [] })),
    ...props.queue.filter((x) => !props.running.some((r) => r.problem === x.problem)).map((x) => ({ id: "", key: x.problem, ...describe(origins[x.problem], undefined, x.problem), done: 0, total: 0, queued: true, started: NaN, step: [] as string[] })),
  ], [props.running, props.queue, origins]);

  const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (f: Finding) => f.answers.map((a) => `${a.cause} ${a.fix.join(" ")} ${a.title} ${a.sub} ${a.ids.join(" ")}`).join(" ").toLowerCase();
  const shown = findings.filter((f) => (lvl === "all" || f.answers.some((x) => x.level === lvl)) && (!needFix || fixOf(f).present > 0) && ws.every((w) => hay(f).includes(w)))
    .sort((a, b) => { const t = b.answers[0].at - a.answers[0].at; // newest first breaks every tie
      const sevF = (f: Finding) => Math.min(...f.answers.map((x) => x.sev));
      switch (sort) {
        case "old": return -t;
        case "crit": return sevF(a) - sevF(b) || b.open - a.open || t;
        case "open": return b.open - a.open || sevF(a) - sevF(b) || t;
        case "conf": return RANK[a.best.level] - RANK[b.best.level] || t;
        case "kind": return KIND_ORDER[a.answers[0].kind] - KIND_ORDER[b.answers[0].kind] || t;
        case "size": return b.ids.size - a.ids.size || t;
        default: return t; } });
  const n = (l: string) => findings.reduce((c, f) => c + f.answers.filter((x) => l === "all" || x.level === l).length, 0); // counted per investigation, like the Overview

  return <div className="fd">
    <div className="fd__bar">
      <div className="fd__search"><TextInput value={q} onChange={setQ} placeholder="Search cause, fix, entity, P-id" /></div>
      <ToggleButtonGroup value={lvl} onChange={(v) => setLvl(v || "all")} aria-label="Confirmation">
        {([["all", "All"], ["good", "Confirmed by data"], ["warn", "Partly confirmed"]] as [string, string][]).map(([l, t]) =>
          <ToggleButtonGroup.Item key={l} value={l}>{l !== "all" ? <span className="pc-ico" style={{ color: COL[l] }}><ConfIcon level={l} /></span> : null}{t}&nbsp;<span className="pc-num">{n(l)}</span></ToggleButtonGroup.Item>)}
      </ToggleButtonGroup>
      <span className="pc-grow" />
      <Select value={sort} onChange={(v) => v && setSort(v as Sort)} aria-label="Sort">
        <Select.Content width="max-content">{SORTS.map(([k, l]) => <Select.Option key={k} value={k}>{l}</Select.Option>)}</Select.Content></Select>
      <Checkbox name="needfix" value={needFix} onChange={(v) => setNeedFix(!!v)} disabled={fx === null}>Fix still needed{fx === null ? " · checking…" : ` · ${findings.filter((f) => fixOf(f).present > 0).length}`}</Checkbox>
      <span className="pc-muted pc-num">{findings.length} findings</span>
    </div>

    {running.length ? <section className="fd__live" aria-label="In progress">
      <div className="fd__livehd"><span className="fd__mark--run" aria-hidden /><b>In progress</b> <span className="pc-num">{running.filter((r) => !r.queued).length}</span>
        {running.some((r) => r.queued) ? <span className="pc-muted"> · {running.filter((r) => r.queued).length} in the queue</span> : null}
        <span className="pc-muted"> · an investigation usually takes about 5 min</span></div>
      {running.map((r) => <div key={r.key} className={`fd__liverow ${r.queued ? "fd__liverow--q" : ""}`}>
        <div className="fd__h"><Kind k={r.kind} />{r.title} <span className="pc-muted">· {r.sub}</span></div>
        <div className="fd__prog">{r.queued ? <span className="pc-muted">In the queue · starts when a slot frees up</span>
          : <><span className="fd__pbar"><ProgressBar density="condensed" value={r.total ? Math.max(6, (100 * r.done) / r.total) : "indeterminate"} aria-label="Progress" /></span>
            <b className="fd__now">{stepWord(r.step)}</b>
            <span className="pc-muted pc-num">{isNaN(r.started) ? "" : `${Math.max(1, Math.round((now - r.started) / 60000))} min`}</span></>}
          <span className="pc-grow" />
          {r.queued ? <Button size="condensed" onClick={() => props.onDequeue?.(r.key)}>Remove</Button>
            : stop === r.id ? <span className="fd__stop"><span className="pc-muted">Stop it? No answer is written.</span> <Button size="condensed" color="critical" variant="emphasized" onClick={async () => { await props.onCancel?.(r.id); setStop(null); }}>Yes, cancel</Button> <Button size="condensed" onClick={() => setStop(null)}>Keep running</Button></span>
            : <Button size="condensed" onClick={() => setStop(r.id)}>Cancel</Button>}</div>
      </div>)}
    </section> : null}

    {shown.map((f) => { const b = f.best, isOpen = open === f.id;
      return <div key={f.id} className={`fd__row ${isOpen ? "fd__row--open" : ""}`}>
        <button className="fd__head" onClick={() => props.onOpenRun(b.e8, "answer")} title="Open the investigation">
          <div className="fd__main">
            <div className="fd__asked" title="What was sent to the SRE Agent"><Kind k={f.answers[0].kind} />{f.answers[0].title}{f.answers[0].sub && f.answers[0].sub !== f.answers[0].title ? <span className="pc-muted"> · {f.answers[0].sub}</span> : null}
              {Date.now() - f.answers[0].at < 3 * 3600e3 ? <Chip size="condensed" color="primary" variant="accent" className="fd__newc">New</Chip> : null}</div>
            <div className="fd__h" title={b.cause}>{headline(b.cause) || `${b.title} · no cause written`}</div>
            {b.fix.length ? <div className="fd__fix" title={b.fix.join("\n")}><span className="pc-ico"><FixIcon /></span>{b.fix[0]}
              {(() => { const x = fixOf(f); if (!x.n) return null;
                return <Tooltip text={`Checked now against current data: ${x.present} still present, ${x.gone} gone`}><span className="fd__fixst"><Chip size="condensed" color={x.present ? "warning" : "success"}>{x.present ? `Condition present · ${x.present}` : "Condition gone"}</Chip></span></Tooltip>; })()}</div> : null}
          </div>
          <div className="fd__meta pc-num">
            {b.level === "bad" ? null : <Tooltip text={`${b.proven} of ${b.steps} steps of the cause confirmed by data`}><span className="fd__sev"><Chip size="condensed" color={b.level === "good" ? "success" : "primary"}><Chip.Prefix><ConfIcon level={b.level} /></Chip.Prefix>{b.level === "good" ? "Confirmed by data" : "Partly confirmed"}</Chip></span></Tooltip>}
            {(() => { const s = Math.min(...f.answers.map((x) => x.sev)); const w = SEV_WORD[s];
              return w ? <Tooltip text="Severity as the SRE Agent assessed it"><span className="fd__sev"><Chip size="condensed" color={w[1]}>{w[0]}</Chip></span></Tooltip> : null; })()}
            <span>{f.ids.size} problem{f.ids.size === 1 ? "" : "s"}{f.open ? <b className="fd__open"> · {f.open} open</b> : null}</span>
            <span className="pc-muted">{f.answers.length > 1 ? <>{f.answers.length} investigations · </> : null}{whenAt(f.answers[0].at)}</span>
          </div>
          <span className="fd__chev" aria-hidden><ChevronRightIcon /></span>
        </button>
        {fixOf(f).present || f.answers.length > 1 ? <div className="fd__more2">{fixOf(f).present ? <Button size="condensed" onClick={() => props.onOpenRun(fixOf(f).e8 ?? b.e8, "fix")}>Open fixes<Button.Suffix><ChevronRightIcon /></Button.Suffix></Button> : null}{f.answers.length > 1 ? <Button size="condensed" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)}>{isOpen ? "Hide" : "Show"} the {f.answers.length} investigations that reached this cause</Button> : null}</div> : null}
        {isOpen ? <div className="fd__list">
          {f.answers.map((a) => <button key={a.e8} className="fd__ask" onClick={() => props.onOpenRun(a.e8, "answer")} title="Open this investigation">
            <Kind k={a.kind} /><span className="fd__askt">{a.title}</span><span className="pc-muted pc-num">{at(a.at)}</span></button>)}
        </div> : null}
      </div>; })}

    {!shown.length && !running.length ? <div className="fd__empty"><EmptyState size="small">
      <EmptyState.Visual><EmptyState.VisualPreset context="query" type={findings.length ? "no-result" : "something-missing"} /></EmptyState.Visual>
      <EmptyState.Title>{findings.length ? "Nothing matches" : "No investigations yet"}</EmptyState.Title>
      <EmptyState.Details><Paragraph>{findings.length ? "Change the search or the filter." : "Pick a situation on the Overview and send it to the SRE Agent."}</Paragraph></EmptyState.Details>
    </EmptyState></div> : null}
    {props.more ? <div className="fd__more"><Button size="condensed" disabled={props.loading} onClick={props.onMore}>{props.loading ? "Loading…" : "Load older investigations"}</Button></div> : null}
  </div>;
}
