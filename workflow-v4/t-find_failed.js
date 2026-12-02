//LIB
export default async function ({ execution_id }) {
  const pt = (await taskResult(execution_id, "parse_triage")).result; const hyps = pt?.hypotheses ?? [];
  const its = iterations((await taskResult(execution_id, "test_h")).result);
  const failed = [];
  hyps.forEach((h, i) => { const j = extractJson(textOf(its[i])); if (!j || !Array.isArray(j.claims)) failed.push(h); });
  console.log(`iterations=${its.length} hyps=${hyps.length} failed=${failed.map((h) => h.id).join(",")} shape=${Array.isArray((await taskResult(execution_id, "test_h")).result) ? "array" : typeof (await taskResult(execution_id, "test_h")).result}`);
  return { failed, count: failed.length };
}
