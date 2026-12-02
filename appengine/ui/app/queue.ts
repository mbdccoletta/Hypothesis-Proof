import { useCallback, useEffect, useRef, useState } from "react";
import { executionsClient } from "@dynatrace-sdk/client-automation";
import { stateClient } from "@dynatrace-sdk/client-state";
import { startInvestigation, subjectKey, progressOf, type Subject } from "./data";

/** At most this many SRE Agent investigations run at the same time. With more, the agent refuses tasks for capacity
    and those runs are not usable. */
export const MAX_RUNNING = 2;
const KEY = "investigation-queue";

export type RunningInv = { id: string; problem: string; members?: string[]; mode?: string; started: string; done?: number; total?: number; step?: string[] };
/** problem is the key shown to people (P-… or E-…); input is what the workflow receives. */
export type QueuedInv = { problem: string; added: string; input?: Subject };

/** The queue is the user's own (user app state): each user's investigations run on their own workflow and write private answers. */
async function readQueue(): Promise<QueuedInv[]> {
  try { const s = await stateClient.getUserAppState({ key: KEY }); const v = JSON.parse(String(s.value ?? "[]")); return Array.isArray(v) ? v : []; }
  catch (e: any) { if (e?.response?.status === 404 || e?.body?.error?.code === 404 || /not found/i.test(String(e?.message))) return []; throw e; }
}
const writeQueue = (q: QueuedInv[]) => stateClient.setUserAppState({ key: KEY, body: { value: JSON.stringify(q) } as any });
/** Only one tab of this browser starts investigations at a time (Web Locks): two tabs never start the same problem twice. */
async function exclusive<T>(fn: () => Promise<T>): Promise<T | null> {
  const locks = (navigator as any).locks;
  if (!locks?.request) return fn();
  return locks.request("reasoning-canvas-queue", { ifAvailable: true }, async (lock: unknown) => (lock ? fn() : null));
}

async function readRunning(workflowId: string): Promise<RunningInv[]> {
  const r: any = await executionsClient.getExecutions({ workflow: [workflowId], state: ["RUNNING"], limit: 20 });
  return (r.results ?? []).map((x: any) => ({ id: String(x.id), problem: String(x.input?.problem ?? x.input?.label ?? x.params?.problem ?? ""), members: String(x.input?.problems ?? "").split(",").filter(Boolean), mode: x.input?.mode ? String(x.input.mode) : undefined, started: String(x.startedAt ?? "") }));
}

/** Running investigations of this user's workflow and this user's own queue.
    While the app is open, the next queued problem starts as soon as fewer than MAX_RUNNING are running. */
export function useInvestigations(workflowId: string | null, onStarted: (id: string, problem: string) => void, onFinished?: (id: string, problem: string, state: string) => void) {
  const [running, setRunning] = useState<RunningInv[]>([]);
  const [queue, setQueue] = useState<QueuedInv[]>([]);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const started = useRef(onStarted); started.current = onStarted;
  const finished = useRef(onFinished); finished.current = onFinished;
  const prev = useRef<Map<string, string>>(new Map());

  const tick = useCallback(async () => {
    if (!workflowId || busy.current) return;
    busy.current = true;
    try {
      let [run, q] = await Promise.all([readRunning(workflowId), readQueue()]);
      // a problem already running leaves the queue
      const live = new Set(run.map((r) => r.problem));
      if (q.some((x) => live.has(x.problem))) { q = q.filter((x) => !live.has(x.problem)); await writeQueue(q); }
      // start the next ones; an item leaves the queue only once its investigation has started
      const out = await exclusive(async () => {
        let r2 = run, q2 = q;
        while (r2.length < MAX_RUNNING && q2.length) {
          const fresh = await readQueue(), next = fresh[0]; if (!next) { q2 = []; break; }
          if (r2.some((x) => x.problem === next.problem)) { q2 = fresh.slice(1); await writeQueue(q2); continue; }
          const id = await startInvestigation(next.input ?? next.problem, workflowId);
          q2 = (await readQueue()).filter((x) => x.problem !== next.problem); await writeQueue(q2);
          r2 = [...r2, { id, problem: next.problem, started: new Date().toISOString() }];
          started.current(id, next.problem);
        }
        return { r2, q2 };
      });
      if (out) { run = out.r2; q = out.q2; }
      // progress of each running investigation, and the ones that ended since the last look
      run = await Promise.all(run.map(async (r) => { try { const p = await progressOf(r.id); return { ...r, done: p.done, total: p.total, step: p.running }; } catch { return r; } }));
      const now = new Map(run.map((r) => [r.id, r.problem]));
      for (const [id, problem] of prev.current) if (!now.has(id)) { try { const p = await progressOf(id); finished.current?.(id, problem, p.state); } catch { /* next look */ } }
      prev.current = now;
      setRunning(run); setQueue(q); setError(null);
    } catch (e: any) { setError(String(e?.body?.error?.message ?? e?.message ?? e)); }
    finally { busy.current = false; }
  }, [workflowId]);

  useEffect(() => { void tick(); const t = setInterval(() => void tick(), running.length ? 10000 : 30000); return () => clearInterval(t); }, [tick, running.length]);

  /** Starts now when a slot is free, otherwise queues. Returns what happened. */
  const request = useCallback(async (subject: Subject): Promise<{ started?: string; queued?: number; already?: "running" | "queued" }> => {
    if (!workflowId) throw new Error("The investigation workflow is not set up");
    const problem = subjectKey(subject);
    const [run, q] = await Promise.all([readRunning(workflowId), readQueue()]);
    if (run.some((r) => r.problem === problem)) return { already: "running" };
    if (q.some((x) => x.problem === problem)) return { already: "queued" };
    if (run.length < MAX_RUNNING && q.length === 0) {
      const id = await exclusive(() => startInvestigation(subject, workflowId));
      if (id) { setRunning([...run, { id, problem, started: new Date().toISOString() }]); setQueue(q); return { started: id }; }
    }
    const nq = [...q, { problem, added: new Date().toISOString(), ...(typeof subject === "string" ? {} : { input: subject }) }]; await writeQueue(nq);
    setRunning(run); setQueue(nq);
    return { queued: nq.length };
  }, [workflowId]);

  /** Stops a running investigation (the user's own decision; it writes no answer). */
  const cancel = useCallback(async (id: string) => { await executionsClient.cancelExecution({ id }); await tick(); }, [tick]);

  const remove = useCallback(async (problem: string) => {
    const q = (await readQueue()).filter((x) => x.problem !== problem); await writeQueue(q); setQueue(q);
  }, []);

  return { running, queue, error, request, remove, cancel, refresh: tick };
}
