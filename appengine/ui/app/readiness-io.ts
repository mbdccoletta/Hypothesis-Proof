import { settingsObjectsClient } from "@dynatrace-sdk/client-classic-environment-v2";
import { getCurrentUserDetails } from "@dynatrace-sdk/app-environment";
import { checkReadiness, dtctlCommand, type Readiness, type ReadinessFix } from "./proof/readiness.js";
import { dql } from "./data";

const DET_SCHEMA = "builtin:davis.anomaly-detectors";
const cache = new Map<string, Promise<Readiness>>();

const io = {
  dql,
  actor: (() => { try { return getCurrentUserDetails().id; } catch { return undefined; } })(),
  async effective(schemaId: string, scope: string) {
    const r = await settingsObjectsClient.getEffectiveSettingsValues({ schemaIds: schemaId, scope, fields: "value" });
    return (r.items?.[0] as any)?.value ?? null;
  },
  async findObject(schemaId: string, scope: string) {
    const r = await settingsObjectsClient.getSettingsObjects({ schemaIds: schemaId, scopes: scope, fields: "objectId,value" });
    const o = r.items?.[0] as any;
    return o ? { objectId: o.objectId, value: o.value } : null;
  },
  async listDetectors() {
    const out: { title: string; query: string }[] = [];
    let nextPageKey: string | undefined;
    do {
      const r: any = nextPageKey ? await settingsObjectsClient.getSettingsObjects({ nextPageKey }) : await settingsObjectsClient.getSettingsObjects({ schemaIds: DET_SCHEMA, fields: "value", pageSize: 500 });
      for (const o of r.items ?? []) out.push({ title: o.value?.title ?? "", query: (o.value?.analyzer?.input ?? []).find((i: any) => i.key === "query")?.value ?? "" });
      nextPageKey = r.nextPageKey;
    } while (nextPageKey);
    return out;
  },
};

/** Read-only checks; cached per run for this session. */
export function readinessFor(run: any): Promise<Readiness> {
  const k = run.execution_id;
  if (!cache.has(k)) cache.set(k, checkReadiness(run, io));
  return cache.get(k)!;
}

const withActor = (fix: any) => JSON.parse(JSON.stringify(fix.value).split('"{CURRENT_USER}"').join(JSON.stringify(io.actor ?? "")));
const errText = (e: any) => { const b = e?.body ?? e?.response?.body; const v = b?.error?.constraintViolations ?? b?.[0]?.error?.constraintViolations; return v?.length ? v.map((c: any) => `${c.path}: ${c.message}`).join("; ") : String(b?.error?.message ?? e?.message ?? e); };

async function write(fix: ReadinessFix, validateOnly: boolean): Promise<{ ok: boolean; objectId?: string; error?: string }> {
  if (fix.kind !== "auto") return { ok: false, error: "This fix is not automatic." };
  try {
    const value = withActor(fix);
    if (fix.objectId) { const r: any = await settingsObjectsClient.putSettingsObjectByObjectId({ objectId: fix.objectId, validateOnly, body: { value } }); return { ok: true, objectId: r?.objectId ?? fix.objectId }; }
    const r: any = await settingsObjectsClient.postSettingsObjects({ validateOnly, body: [{ schemaId: fix.schemaId, scope: fix.scope, value }] });
    const first = Array.isArray(r) ? r[0] : r;
    if (first?.error) return { ok: false, error: errText({ body: first }) };
    return { ok: true, objectId: first?.objectId };
  } catch (e) { return { ok: false, error: errText(e) }; }
}
export const validateFix = (fix: ReadinessFix) => write(fix, true);
export async function applyFix(fix: ReadinessFix) { const r = await write(fix, false); if (r.ok) cache.clear(); return r; }
export function dtctlFor(fix: ReadinessFix) { return fix.kind === "auto" ? dtctlCommand({ ...fix, value: withActor(fix) } as any) : ""; }
