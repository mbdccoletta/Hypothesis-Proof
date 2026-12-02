export function analyze(run: any): { FIX: any[]; decState: [string, string]; proofState: [string, string]; provenN: number; chain: any[]; GAPS: any[]; trust: { level: "good" | "warn" | "bad"; word: string; reason: string } };
export function evalCrit(criterion: any, records: any[]): { result: "PASS" | "FAIL" | "NOT_EVALUABLE"; measured?: number; detail?: string };
export function critText(criterion: any): string;
