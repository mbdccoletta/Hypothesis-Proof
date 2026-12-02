export type ReadinessFix = { kind: "auto"; schemaId: string; scope: string; objectId: string | null; value: any; summary: string; diff: { field: string; from: string; to: string }[]; note?: string } | { kind: "guided"; steps: string[] };
export type ReadinessItem = { id: string; area: string; title: string; status: "ok" | "fixable" | "missing" | "partial" | "info"; detail: string; why: string; fix: ReadinessFix | null };
export type Readiness = { problem: string; items: ReadinessItem[]; checkedAt?: string; error?: string };
export type ReadinessIO = {
  dql: (q: string) => Promise<any[]>;
  effective: (schemaId: string, scope: string) => Promise<any | null>;
  findObject: (schemaId: string, scope: string) => Promise<{ objectId: string; value: any } | null>;
  listDetectors: () => Promise<{ title: string; query: string }[]>;
  actor?: string;
};
export function checkReadiness(run: any, io: ReadinessIO): Promise<Readiness>;
export function dtctlCommand(fix: ReadinessFix): string;
