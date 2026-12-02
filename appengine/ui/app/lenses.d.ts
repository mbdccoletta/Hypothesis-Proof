import type { Incident } from "./incidents";
export type LensGroup = { key: string; title: string; where: string; why: string; items: Incident[]; weight: number };
export function blastRadius(xs: Incident[], now?: number): LensGroup[];
export function spreading(xs: Incident[], from: number, to: number, areaOf: (x: Incident) => string): LensGroup[];
export function recurring(xs: Incident[]): LensGroup[];
export function linked(xs: Incident[], windowMs?: number): LensGroup[];
export function openImpact(xs: Incident[], now?: number): LensGroup[];
