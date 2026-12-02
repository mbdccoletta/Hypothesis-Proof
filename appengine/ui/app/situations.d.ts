import type { Incident } from "./incidents";
export type Unit = { key: string; name: string; entity: string; latest: Incident; xs: Incident[]; users: number; ents: number; open: boolean };
export type SituationType = "wide" | "spike" | "users" | "hotspot" | "recurring" | "new" | "open" | "critical" | "outage" | "slo" | "spreading" | "shared" | "flapping" | "daily" | "worse" | "pressure" | "slowfix" | "returned" | "radar" | "network" | "security" | "load" | "synthetic" | "gap" | "change" | "limit" | "posture" | "slobudget";
export const ONGOING: Set<string>;
export const TYPES: Record<SituationType, { label: string; tpl: string; bonus: number }>;
export type Situation = { extra?: boolean;
  id: string; n: number; type: SituationType; label: string; tpl: string; area: string; title: string; from: number; to: number; why: string[];
  items: Incident[]; units: Unit[]; more: number; users: number; ents: number; open: number; score: number;
  /** A question written for this situation (SLO), sent instead of the template's. */
  q?: string;
};
export function unitsOf(xs: Incident[]): Unit[];
export function situations(xs: Incident[], o: { olderOpen?: Incident[]; from: number; to: number; bucket: number; areaOf: (x: Incident) => string; devWins?: { area: string; from: number; to: number }[]; totalDev?: { from: number; to: number }[]; answered?: Set<string>; answers?: { ids: string[]; at: number }[]; hourOf?: (t: number) => number; max?: number; maxSits?: number }): Situation[];

export function plain(t: string): string;
