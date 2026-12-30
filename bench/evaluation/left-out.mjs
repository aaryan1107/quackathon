#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { assertLocal, runCase } from "./lib/client.mjs";
import { loadFixtures } from "./lib/fixtures.mjs";
import { leftOutMarkdown, scoreLeftOut } from "./lib/left-out.mjs";

const HELP = `Usage: node bench/evaluation/left-out.mjs (--responses <file> | --url <server>) [--case <id>] [--out <file>] [--save <file>]

Scores saved responses: {"<case id>": {"status": 200, "body": {"missing": [...]}}}.
With --url http://127.0.0.1:3001 it reads each case through /api/research, then sends the draft to
/api/research/check.
Exit codes: 0 all passed, 1 something failed, 2 could not run`;

try {
  const { values } = parseArgs({ options: { responses: { type: "string" }, url: { type: "string" }, save: { type: "string" }, case: { type: "string", multiple: true }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  if (Boolean(values.responses) === Boolean(values.url)) throw new Error(HELP);
  if (values.url) assertLocal(values.url);
  const { cases, keys, revision } = loadFixtures("left-out");
  const unknown = (values.case ?? []).filter((id) => !keys[id]);
  if (unknown.length) throw new Error(`Unknown case ${unknown.join(", ")}`);
  const selected = cases.filter((c) => !values.case || values.case.includes(c.id));
  const saved = values.responses ? JSON.parse(readFileSync(values.responses, "utf8")) : {};
  if (values.url)
    for (const c of selected) {
      const project = `eval-${randomUUID()}`;
      const inputs = c.pages.map((p) => ({ kind: "markdown", ...p }));
      const [read] = await runCase(new URL("/api/research", values.url).href, { steps: [{ project, query: c.pages[0].title, questions: [c.question], inputs, budget: { maxCalls: 0 } }] }, 35000);
      [saved[c.id]] = read.body?.trace
        ? await runCase(new URL("/api/research/check", values.url).href, { steps: [{ project, task: read.body.trace, draft: c.draft }] }, 35000)
        : [read];
    }
  if (values.save) writeFileSync(values.save, JSON.stringify(saved, null, 2) + "\n");
  const results = selected.map((c) => scoreLeftOut(c, keys[c.id], saved[c.id]));
  const report = leftOutMarkdown({ results, revision, source: values.url ?? `saved responses in ${values.responses}` });
  if (values.out) writeFileSync(values.out, report);
  console.log(report);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
