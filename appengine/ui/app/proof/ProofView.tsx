import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QuestionView, type QuestionData } from "./QuestionView";
import { InvHeader, type HeadData } from "./InvNav";
import { StratoHydrate } from "./StratoHydrate";
import { DetailModal } from "./DetailModal";
import { AnswerView, type AnswerData } from "./AnswerView";
import { sendIntent } from "@dynatrace-sdk/navigation";
import { mountProofChain } from "./proofchain.js";
import "./proofchain.css";
import { dql, coveredBy, jointLabel, cleanQuestion, type Run } from "../data";
import { readinessFor, validateFix, applyFix, dtctlFor } from "../readiness-io";
import { openInAssist } from "../assist";
import { rerunReasons } from "../rerun";
import { exportText, fmtCrit, fmtVal, markNotNeeded, readHistory, recordCheck, recordView, reopen } from "../fixhistory";
import type { WorkflowState } from "../workflow/workflow";
import { loadOrigins } from "../origins";
import { APP_TZ } from "../tz";
import { TYPES } from "../situations.js";
import { sloImpact } from "../slo";

export type ProofHandle = { help: () => void } | null;

/** Hosts the reasoning canvas. All content comes from the SRE Agent run; this only draws it. */
export function ProofView(props: {
  runs: Run[]; params: string;
  onNavigate: (params: string) => void; onReplace: (params: string) => void; onInvestigate?: (subject: any) => void; wf: WorkflowState;
  handle: React.MutableRefObject<ProofHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useEffect(() => { setRoot(host.current); }, []);
  const cb = useRef(props); cb.current = props;
  // Strato views the canvas asks for, rendered into its elements through a portal so they keep the app's Strato context
  const [question, setQuestion] = useState<{ el: HTMLElement; q: QuestionData } | null>(null);
  const [ans, setAns] = useState<{ el: HTMLElement; a: AnswerData } | null>(null);
  const [nav, setNav] = useState<{ el: HTMLElement; h: HeadData } | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const m = mountProofChain(host.current, props.runs, {
      params: props.params,
      tz: APP_TZ,
      navigate: (p: string) => cb.current.onNavigate(p),
      replace: (p: string) => cb.current.onReplace(p),
      openNotebook: (dql: string) => sendIntent({ "dt.query": dql }, { recommendedAppId: "dynatrace.notebooks", recommendedIntentId: "view-query-in-modal" } as any),
      readiness: (run: any) => readinessFor(run),
      validateFix, applyFix, dtctlCommand: dtctlFor,
      continueInAssist: (prompt: string, ctx: unknown) => openInAssist(prompt, ctx),
      investigate: (p: any) => cb.current.onInvestigate?.(p),
      // a question the SRE Agent left open, asked again as its own run on the same problems (workflow 4.23 carries the question)
      followUp: (run: any, q: string) => { const ids = coveredBy(run); const question = cleanQuestion(q);
        cb.current.onInvestigate?.({ problems: ids, label: jointLabel([...ids, question], "S"), mode: "situation", question }); },
      followUpReady: () => { const w: any = cb.current.wf; const m = /^(\d+)\.(\d+)/.exec(w?.version ?? ""); return w?.status === "ready" && !!m && (Number(m[1]) > 4 || (Number(m[1]) === 4 && Number(m[2]) >= 23)); },
      rerunReasons: (run: any) => rerunReasons(run, cb.current.runs, cb.current.wf),
      fmtVal, fmtCrit,
      fixHistory: (run: any) => readHistory(run.execution_id),
      fixRecordView: (run: any) => recordView(run.execution_id, run.created_at),
      fixRecordCheck: (run: any, i: number, state: any, measured: string, action: string) => recordCheck(run.execution_id, i, state, measured || undefined, action),
      fixNotNeeded: (run: any, i: number, reason: string) => markNotNeeded(run.execution_id, i, reason),
      fixReopen: (run: any, i: number) => reopen(run.execution_id, i),
      fixExport: (run: any, h: any, fixes: { action: string }[]) => {
        const txt = exportText(h, { problem: String(run.problem), name: String(run.problem_name ?? ""), exec: String(run.execution_id), fixes });
        const url = URL.createObjectURL(new Blob([txt], { type: "text/plain" })); const a = document.createElement("a");
        a.href = url; a.download = `fix-history-${run.problem}-${String(run.execution_id).slice(0, 8)}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      download: (name: string, text: string) => { const url = URL.createObjectURL(new Blob([text], { type: "text/plain" })); const a = document.createElement("a");
        a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); },
      runDql: (q: string, tf?: { from: string; to: string }) => dql(q, 1000, tf),
      renderAnswer: (el: HTMLElement | null, a?: AnswerData) => setAns(el && a ? { el, a } : null),
      renderHeader: (el: HTMLElement | null, h?: HeadData) => setNav(el && h ? { el, h } : null),
      renderQuestion: (el: HTMLElement | null, q?: QuestionData) => setQuestion(el && q ? { el, q } : null),
      sloImpact: (run: any) => sloImpact(coveredBy(run)),
      origin: async (run: any) => { const o = (await loadOrigins())[String(run.problem)]; if (!o) return null;
        return { kind: (TYPES as Record<string, { label: string }>)[o.type]?.label ?? o.label ?? "Situation", label: o.label, title: o.title, from: o.from, to: o.to, ids: o.ids }; },
    });
    props.handle.current = m;
    return () => { props.handle.current = null; setQuestion(null); setNav(null); setAns(null); m.destroy(); };
  }, [props.runs, props.params]);
  return <><div className="pc-root" ref={host} /><StratoHydrate root={root} /><DetailModal root={root} />{ans && ans.el.isConnected ? createPortal(<AnswerView a={ans.a} />, ans.el) : null}{nav && nav.el.isConnected ? createPortal(<InvHeader h={nav.h} />, nav.el) : null}{question && question.el.isConnected ? createPortal(<QuestionView q={question.q} />, question.el) : null}</>;
}
