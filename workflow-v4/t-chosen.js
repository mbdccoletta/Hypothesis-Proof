//LIB
export default async function ({ execution_id }) {
  // the root cause chosen by adjudication (or by its fallback), handed to the remediation step
  const a1 = await taskResult(execution_id, "adjudicate"), a2 = await taskResult(execution_id, "adjudicate2");
  const used = a1.state === "SUCCESS" ? a1 : a2.state === "SUCCESS" ? a2 : null;
  if (!used) return { ok: false, summary: "" };
  const text = textOf(used.result), j = extractJson(text) || {};
  const sel = j.selected_root_cause || {};
  const summary = `Root cause: ${j.root_cause || ""}\nSelected hypothesis: ${sel.hypothesis || ""} (${sel.why || ""})\nMechanism hypotheses: ${(j.mechanism_hypotheses || []).join(", ") || "none"}`;
  return { ok: true, summary, hypothesis: sel.hypothesis || null };
}
