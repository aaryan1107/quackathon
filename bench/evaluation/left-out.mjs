#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadFixtures } from "./lib/fixtures.mjs";
import { leftOutMarkdown, scoreLeftOut } from "./lib/left-out.mjs";

const HELP = `Usage: node bench/evaluation/left-out.mjs --responses <file> [--case <id>] [--out <file>]

Scores saved responses: {"<case id>": {"status": 200, "body": {"missing": [...]}}}.
There is no server mode yet, because the request format is not agreed.
Exit codes: 0 all passed, 1 something failed, 2 could not run`;

try {
  const { values } = parseArgs({ options: { responses: { type: "string" }, case: { type: "string", multiple: true }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (!values.responses) throw new Error(HELP);
  const { cases, keys, revision } = loadFixtures("left-out");
  const unknown = (values.case ?? []).filter((id) => !keys[id]);
  if (unknown.length) throw new Error(`Unknown case ${unknown.join(", ")}`);
  const saved = JSON.parse(readFileSync(values.responses, "utf8"));
  const results = cases.filter((c) => !values.case || values.case.includes(c.id)).map((c) => scoreLeftOut(c, keys[c.id], saved[c.id]));
  const report = leftOutMarkdown({ results, revision, source: `saved responses in ${values.responses}` });
  if (values.out) writeFileSync(values.out, report);
  console.log(report);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
