import { sendIntent } from "@dynatrace-sdk/navigation";

/** The app never answers for Assist. It hands Assist the context through the platform intent
    dynatrace.davis.copilot/ask-question (prompt, contexts, execute) and the user continues there. */
const MAX_CONTEXT = 12000;

/** Assist refuses input that looks like personal data (PII blocking). Telemetry often carries IP addresses and e-mails
    (pod IPs, peer addresses, users), so they are masked before anything is handed over. */
const PII: [RegExp, string][] = [
  [/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d+)?\b/g, "<ip>"],
  // IPv6: needs a hex letter or "::", so clock times such as 10:41:00 stay
  [/\b(?=[0-9a-f:]*[a-f])(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b|\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?/gi, "<ip>"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>"],
];
export const redact = (t: string) => PII.reduce((x, [re, to]) => x.replace(re, to), t);

export function openInAssist(prompt: string, context: unknown) {
  sendIntent({
    prompt: redact(prompt),
    contexts: [{ type: "supplementary", value: redact(JSON.stringify(context)).slice(0, MAX_CONTEXT) }],
    execute: false,
  } as any, { recommendedAppId: "dynatrace.davis.copilot", recommendedIntentId: "ask-question" } as any);
}

/** From the Problems page: the Davis problem record only. */
export function askAssistAboutProblem(record: Record<string, unknown>) {
  const id = String(record["display_id"] ?? "");
  const rc = record["root_cause_entity_name"] ? ` Davis names ${String(record["root_cause_entity_name"])} as the root cause entity.` : " Davis did not name a root cause entity.";
  openInAssist(`Help me investigate problem ${id} (${String(record["event.name"] ?? "")}).${rc} What does the problem record establish, what does it not, and what should I check first?`, { source: "Hypothesis Proof · Davis problem record", problem: record });
}
