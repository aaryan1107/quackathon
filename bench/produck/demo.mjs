// One invocation per arm. No calls until the operator explicitly selects an arm.
import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createApp } from "../../server/app.ts";
import { appNeed } from "../../server/apps.ts";
import { cacheKey, projectDir } from "../../server/cache.ts";
import { namespaceOf } from "../../server/research.ts";
import { FIND_APPS } from "../../server/produck-apps.ts";
import { discoveryOnly, fields, completeReading } from "./discovery.mjs";

const [arm, name, trial] = process.argv.slice(2);
const prompts = {
  rank: 'What are the Google rankings for "sqlite query planner"?',
  rate: "What is the SGD to INR exchange rate with bid, ask and refresh time in UTC?",
  weather: "What is the weather in Jaipur right now, including humidity and wind degrees?",
};
assert(["cold", "reuse", "web"].includes(arm) && Object.hasOwn(prompts, name) && trial && /^[a-z0-9-]+$/.test(trial),
  "Expected cold|reuse|web rate|weather|rank trial-name");
const base = join(".cache", "demo-runs", trial, name);
const dir = join(base, arm);
await mkdir(base, { recursive: true });
const workflow = join(base, "lookup.json");
if (arm === "reuse") await access(workflow);
await mkdir(dir); // Never silently re-run an arm on a warm cache.
Object.assign(process.env, {
  QUACK_CACHE_DIR: dir, QUACK_CACHE_MODE: "live", QUACK_MAX_LIVE_CALLS: "4",
  QUACK_PRODUCK_APPS: arm === "web" ? "off" : "on", QUACK_READER: "off",
});
const request = { query: prompts[name], scope: "web", budget: { maxCalls: 4, deadlineMs: 45000, localModel: false } };
const server = createApp().listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
async function post(path, body) {
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/research" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert(response.ok, path + " " + response.status);
  return response.json();
}
try {
  const started = new Date().toISOString();
  const start = performance.now();
  const query = appNeed(request.query, []).find;
  const calls = join(projectDir(namespaceOf(undefined)), "calls");
  const file = join(calls, cacheKey(FIND_APPS, { body: { query } }) + ".json");
  if (arm === "reuse") {
    const saved = JSON.parse(await readFile(workflow, "utf8"));
    assert.deepEqual(saved.request, request);
    assert(discoveryOnly(saved.lookup, query));
    await mkdir(calls, { recursive: true });
    await writeFile(file, JSON.stringify(saved.lookup), { flag: "wx" });
  }
  const map = await post("", request);
  const task = map.trace;
  const [trace, ...opened] = await Promise.all([
    post("/trace", { task }), ...map.evidence.map(({ id }) => post("/open", { task, id })),
  ]);
  const ms = Math.round(performance.now() - start);
  const steps = trace.steps.filter(s => s.step === "call");
  const report = { started, request, ms, status: map.status, usage: map.usage, steps, sources: map.sources,
    gaps: map.gaps, citations: opened.map(({ id, url, quote, content }) => ({ id, url, quote, content })) };
  await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2));
  const citations = opened.map(o => ({ id: o.id, url: o.url, row: fields(o) ?? o.quote }));
  if (name === "rank" && arm !== "web") citations.sort((a, b) => a.row.position - b.row.position);
  console.log(JSON.stringify({ ...report, citations }, null, 2));
  assert(!map.repeat && !map.usage.snapshotsReused && opened.every((o, i) => o.quote === map.evidence[i].quote));
  if (arm !== "web") {
    assert.equal(map.status, "found", "No complete live answer. Inspect report.json. No workflow saved.");
    assert.equal(map.usage.cacheHits, Number(arm === "reuse"));
    assert.deepEqual(steps.filter(s => s.cached).map(s => s.route), arm === "reuse" ? [FIND_APPS] : []);
    assert(steps.some(s => s.ok && s.route.includes(":app:") && !s.cached));
    assert(opened.some(o => o.content.includes(o.quote) && map.sources.some(s => s.live && s.url === o.url)));
    assert(completeReading(name, map.sources, citations), "The opened app row lacks requested fields. No lookup saved.");
    if (arm === "cold") {
      // Save after timing and checking the cold result. Never copy the quote or task.
      const lookup = JSON.parse(await readFile(file, "utf8"));
      assert(discoveryOnly(lookup, query));
      await writeFile(workflow, JSON.stringify({ request, lookup }), { flag: "wx" });
    }
  }
} finally {
  server.close();
}
