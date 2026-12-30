#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { assertLocal, runCase } from "./lib/client.mjs";
import { loadFixtures } from "./lib/fixtures.mjs";
import { markdown } from "./lib/report.mjs";
import { scoreCase } from "./lib/score.mjs";

const HELP = `Usage: node bench/evaluation/run.mjs (--url <endpoint> | --responses <file>) [options]

  --url <endpoint>     Local server, such as http://127.0.0.1:3001/api/research
  --responses <file>   Score saved responses, with no server
  --set <name>         core (default) or near-miss
  --case <id>          One case only. Repeatable
  --out <file>         Write the Markdown scorecard here as well
  --save <file>        Save raw responses, to score again later
  --timeout <ms>       Per request. Default 35000
  --local-model        Ask the server to rank with its local embedding model as well

Exit codes: 0 all passed, 1 something failed, 2 could not run`;

try {
  const { values } = parseArgs({ options: {
    url: { type: "string" }, responses: { type: "string" }, case: { type: "string", multiple: true }, set: { type: "string", default: "core" },
    out: { type: "string" }, save: { type: "string" }, timeout: { type: "string", default: "35000" }, help: { type: "boolean" }, "local-model": { type: "boolean" },
  } });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (Boolean(values.url) === Boolean(values.responses)) throw new Error(`Give either --url or --responses.\n\n${HELP}`);
  const timeout = Number(values.timeout);
  if (!Number.isInteger(timeout) || timeout < 1) throw new Error("--timeout needs a whole number of milliseconds");
  if (values.url) assertLocal(values.url);

  if (["left-out", "failures"].includes(values.set)) throw new Error(`Use bench/evaluation/${values.set}.mjs for that set.`);
  const { cases, keys, pending, revision } = loadFixtures(values.set);
  const unknown = (values.case ?? []).filter((id) => !cases.some((c) => c.id === id));
  if (unknown.length) throw new Error(`Unknown case ${unknown.join(", ")}. Cases: ${cases.map((c) => c.id).join(", ")}`);
  const selected = values.case ? cases.filter((c) => values.case.includes(c.id)) : cases;

  const saved = values.responses ? JSON.parse(readFileSync(values.responses, "utf8")) : {};
  if (values.url) for (const testCase of selected) saved[testCase.id] = await runCase(values.url, testCase, timeout, values["local-model"] ? { localModel: true } : {});
  if (values.save) writeFileSync(values.save, JSON.stringify(saved, null, 2) + "\n");

  const results = selected.map((c) => scoreCase(c, keys[c.id], saved[c.id]));
  const report = markdown({ results, pending, revision, source: values.url ?? `saved responses in ${values.responses}` });
  if (values.out) writeFileSync(values.out, report);
  console.log(report);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
