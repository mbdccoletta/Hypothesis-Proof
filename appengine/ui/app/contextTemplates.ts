import type { Incident } from "./incidents";

/** Ways to ask the SRE Agent about several problems at once. Each maps to a workflow mode and, for the focused ones,
    to a fixed focus the workflow adds to every prompt (workflow 4.21 or later). The wording the agent receives lives in the workflow, not here. */
/** "this problem" for one, "these 3 problems" for more. */
const these = (n: number) => (n === 1 ? "this problem" : `these ${n} problems`);
export type Template = { id: string; label: string; desc: string; question: (n: number) => string; mode: "situation" | "joint"; focus?: string };
export const TEMPLATES: Template[] = [
  { id: "situation", label: "What is really happening", mode: "situation", desc: "One story across the problems: the origin, the effects, what is independent, and what to do first.",
    question: (n) => `What is really happening across ${these(n)}? Which is the origin, which are effects, what to do first.` },
  { id: "related", label: "Are they related?", mode: "joint", desc: "One shared cause, one causing another, or independent problems that only coincide in time.",
    question: (n) => `Are ${these(n)} related: one shared cause, one causing another, or independent?` },
  { id: "changes", label: "What changed?", mode: "situation", focus: "changes", desc: "Deployments, configuration and Kubernetes changes in the hours before and during the burst, tested against the problems.",
    question: (n) => `What changed before ${these(n)} started, and does a change explain them?` },
  { id: "dependencies", label: "Common dependency", mode: "situation", focus: "dependencies", desc: "The upstream service, host, database or queue these problems share, and how the failure travels to each one.",
    question: (n) => `Which dependency do ${these(n)} share, and how does the failure travel to each?` },
  { id: "users", label: "User impact", mode: "situation", focus: "users", desc: "Which user journeys and business flows are hurt and how many users, ranked by harm.",
    question: (n) => `How do ${these(n)} hurt users and business flows, and which hurts the most?` },
  { id: "saturation", label: "Saturation", mode: "situation", focus: "saturation", desc: "CPU, memory, limits, throttling, OOM kills, pools and queues on the involved entities.",
    question: (n) => `Is a resource limit or saturation behind ${these(n)}?` },
  { id: "recurring", label: "Why it keeps coming back", mode: "joint", focus: "recurring", desc: "What every occurrence has in common, and what would stop it from coming back.",
    question: (n) => `Why do ${these(n)} keep coming back, and what would stop them?` },
];

/** The template that fits the selection best, with the reason, from the incidents themselves. */
export function suggest(xs: Incident[]): { id: string; why: string } {
  const byName = new Map<string, number>(); for (const x of xs) byName.set(`${x.name}|${x.entity}`, (byName.get(`${x.name}|${x.entity}`) ?? 0) + 1);
  const rep = Math.max(0, ...byName.values()), users = Math.max(0, ...xs.map((x) => x.users)), ents = new Set(xs.map((x) => x.entity)).size;
  const sat = xs.filter((x) => x.cat === "RESOURCE_CONTENTION").length;
  if (rep >= 3 && byName.size <= 2) return { id: "recurring", why: `the same problem repeats ${rep} times in the selection` };
  if (sat) return { id: "saturation", why: `${sat} resource contention problem${sat === 1 ? "" : "s"} in the selection` };
  if (users >= 1000) return { id: "users", why: `up to ${users.toLocaleString("en-US")} users affected` };
  if (ents >= 3) return { id: "dependencies", why: `${ents} different entities affected at the same time` };
  return { id: "situation", why: "several problems in the same window" };
}
