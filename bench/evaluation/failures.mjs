#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runScenario } from "./lib/failures.mjs";
import { loadFixtures } from "./lib/fixtures.mjs";

const HELP = `Usage: node bench/evaluation/failures.mjs [--engine <checkout>] [--case <id>] [--out <file>] [--save <file>]

Starts tests/stub-server.ts from the engine checkout for each scenario. Every outside call is
answered from a file and counted from its log. Default engine: the current directory.
Exit codes: 0 all passed, 1 something failed, 2 could not run`;

try {
  const { values } = parseArgs({ options: { engine: { type: "string", default: "." }, case: { type: "string", multiple: true }, out: { type: "string" }, save: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  const engine = resolve(values.engine);
  if (!existsSync(join(engine, "tests/stub-server.ts"))) throw new Error(`No tests/stub-server.ts in ${engine}`);
  const { cases, revision } = loadFixtures("failures");
  const unknown = (values.case ?? []).filter((id) => !cases.some((c) => c.id === id));
  if (unknown.length) throw new Error(`Unknown case ${unknown.join(", ")}`);
  const results = await Promise.all(cases.filter((c) => !values.case || values.case.includes(c.id)).map((c) => runScenario(engine, c)));
  const cell = (text) => String(text).replace(/\s+/g, " ").replaceAll("|", "\\|");
  const report = ["# Controlled failure scorecard", "", `Fixtures: ${revision}. Stubbed providers and pages. No real network calls.`, "",
    `**${results.filter((r) => r.pass).length} of ${results.length} scenarios passed.**`, "", "| Scenario | What the design asks for | Calls per step | Result | Reason |", "| --- | --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.id} | ${cell(r.design)} | ${r.responses.map((x) => x.attempts.length).join(", ")} | ${r.pass ? "pass" : "FAIL"} | ${cell(r.failures.map((f) => `${f.step ? `step ${f.step} ` : ""}${f.reason}: ${f.detail}`).join("; "))} |`)].join("\n") + "\n";
  if (values.out) writeFileSync(values.out, report);
  if (values.save) writeFileSync(values.save, JSON.stringify(Object.fromEntries(results.map((r) => [r.id, r.responses])), null, 2) + "\n");
  console.log(report);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
