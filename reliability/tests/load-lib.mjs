// Carrega workflow-v4/lib.js (o verificador que roda no workflow) com clientes simulados.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
export async function loadLib(runDqlImpl) {
  let src = readFileSync(join(here, "../../workflow-v4/lib.js"), "utf8").replace(/^import .*$/gm, "");
  src = `const queryExecutionClient = globalThis.__QEC; const executionsClient = globalThis.__EXC;\n` + src +
    `\nexport { evaluate, coverage, verifyClaim, extractJson, pointsOf, toMs, factsFromAnalyzer, factsText, quietFacts };\n`;
  globalThis.__QEC = {
    queryExecute: async ({ body }) => ({ state: "SUCCEEDED", result: await runDqlImpl(body.query) }),
    queryPoll: async () => { throw new Error("not used"); },
  };
  const f = join(here, `.lib-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(f, src);
  return import(pathToFileURL(f).href);
}
