import { workflowsClient } from "@dynatrace-sdk/client-automation";
import { getCurrentUserDetails } from "@dynatrace-sdk/app-environment";
import definition from "./investigation-workflow.json";
import { WORKFLOW_MARKER, WORKFLOW_VERSION } from "./version";

export type WorkflowState =
  | { status: "checking" }
  | { status: "missing" }
  | { status: "outdated"; id: string; version: string; owner?: string }
  | { status: "ready"; id: string; version: string; lastState?: string; owner?: string; modified?: string }
  | { status: "error"; message: string };

const versionOf = (d?: string) => { const i = (d ?? "").indexOf(WORKFLOW_MARKER); return i < 0 ? null : (d ?? "").slice(i + WORKFLOW_MARKER.length).split("]")[0].trim(); };
const newer = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); } return false; };
const me = () => { try { return getCurrentUserDetails().id; } catch { return undefined; } };

/** Finds the investigation workflow this app created (marker in the description). Prefers the user's own, then the newest version. */
export async function resolveWorkflow(): Promise<WorkflowState> {
  try {
    const r = await workflowsClient.getWorkflows({ search: "Reasoning Canvas", limit: 100 });
    const mine = me();
    const found = (r.results ?? [])
      .map((w) => ({ w, v: versionOf(w.description) }))
      .filter((x): x is { w: typeof x.w; v: string } => !!x.v)
      // a workflow and its answers are private to their owner: never run on someone else's
      .filter((x) => !mine || mine.startsWith("dt.missing") || x.w.owner === mine)
      .sort((a, b) => Number(b.w.owner === mine) - Number(a.w.owner === mine) || (newer(a.v, b.v) ? -1 : newer(b.v, a.v) ? 1 : 0));
    const best = found[0];
    if (!best) return { status: "missing" };
    if (newer(WORKFLOW_VERSION, best.v)) return { status: "outdated", id: best.w.id, version: best.v, owner: best.w.owner };
    const mt = (best.w as any).modificationInfo?.lastModifiedTime;
    return { status: "ready", id: best.w.id, version: best.v, lastState: best.w.lastExecution?.state, owner: best.w.owner, modified: mt ? new Date(mt).toISOString() : undefined };
  } catch (e: any) {
    return { status: "error", message: String(e?.body?.error?.message ?? e?.message ?? e) };
  }
}

/** Custom apps cannot hold automation:workflows:write, so the app hands the definition over: a file to import or a dtctl command. */
export const WORKFLOW_JSON = JSON.stringify(definition, null, 1);
export function downloadWorkflow(): void {
  const url = URL.createObjectURL(new Blob([WORKFLOW_JSON], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = "reasoning-canvas-investigation-workflow.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function dtctlWorkflowCommand(existingId?: string): string {
  return existingId
    ? `dtctl apply -f reasoning-canvas-investigation-workflow.json --id ${existingId}`
    : "dtctl apply -f reasoning-canvas-investigation-workflow.json";
}

/** What the workflow's runs need from the Workflows authorization settings of the user who owns it. */
export const WORKFLOW_PERMISSIONS = [
  "storage:events:read", "storage:logs:read", "storage:metrics:read", "storage:spans:read", "storage:entities:read", "storage:buckets:read",
  "storage:smartscape:read", "document:documents:write", "automation:workflows:read",
];
export const WORKFLOW_TASKS = Object.keys((definition as any).tasks).length;

/** Investigations are manual: the app starts the SRE Agent only when a user asks for it. There is no automatic trigger. */
