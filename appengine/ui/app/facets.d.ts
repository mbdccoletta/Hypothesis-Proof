import type { Cat, Incident } from "./incidents";
export const USER_STEPS: number[];
export const ENT_STEPS: number[];
export type FacetFilter = { off: Set<Cat>; only: Set<string>; minUsers: number; minEnts: number; impacts: string[]; sevs: number[] };
export type Facets = { selected: Incident[]; cat: Map<Cat, number>; area: { area: string; n: number; share: number }[]; users: Map<number, number>; ents: Map<number, number>; impact: Map<string, number>; sev: Map<number, number> };
export function facets(xs: Incident[], f: FacetFilter, areaOf: (x: Incident) => string): Facets;
