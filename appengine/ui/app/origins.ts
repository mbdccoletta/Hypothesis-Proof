import { stateClient } from "@dynatrace-sdk/client-state";

/**
 * Where an investigation came from: the situation picked on the Overview (its kind, its words, its time window).
 * The run document only keeps the problem ids, so the app keeps this next to it, keyed by the investigation label.
 */
export type Origin = { key: string; type: string; label: string; title: string; from: number; to: number; ids: string[]; at: number };
const KEY = "situation-origins", MAX = 200;
/** Situations that point at a problem before it fully happens: worth acting on to prevent it. */
export const ANTICIPATE = new Set(["worse", "pressure", "daily", "spreading", "flapping", "radar", "security", "load", "synthetic", "gap", "limit", "posture"]);

export async function loadOrigins(): Promise<Record<string, Origin>> {
  try { const s = await stateClient.getAppState({ key: KEY }); const v = JSON.parse(String(s.value ?? "[]")); return Object.fromEntries((Array.isArray(v) ? v : []).map((o: Origin) => [o.key, o])); }
  catch { return {}; }
}
export async function saveOrigin(o: Origin) {
  const all = await loadOrigins(); all[o.key] = o;
  const list = Object.values(all).sort((a, b) => b.at - a.at).slice(0, MAX);
  try { await stateClient.setAppState({ key: KEY, body: { value: JSON.stringify(list) } as any }); } catch { /* the journey still shows, without the situation's words */ }
}
