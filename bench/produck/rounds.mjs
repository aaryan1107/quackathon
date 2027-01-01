// Ask realistic questions through the real HTTP API with live Produck, each on an empty cache.
// Spends credits. Usage: node --env-file=.env --import tsx bench/produck/rounds.mjs <trial> [times] [id ...]
import assert from "node:assert/strict";
import { mkdir, appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createApp } from "../../server/app.ts";
import { fields } from "./discovery.mjs";

export const QUESTIONS = {
  rank: 'What are the Google rankings for "sqlite query planner"?',
  rate: "What is the SGD to INR exchange rate with bid, ask and refresh time in UTC?",
  bitcoin: "What is the price of bitcoin in USD right now?",
  weather: "What is the weather in Jaipur right now, including humidity and wind degrees?",
  temperature: "What is the temperature in Mumbai right now?",
  stock: "What is the stock price of NVIDIA (NVDA)?",
  channel: "How many subscribers does the YouTube channel @3blue1brown have?",
  places: "Which coffee shops are near Connaught Place, New Delhi, and how are they rated?",
  podcasts: "Which podcast episodes about nuclear fusion are there?",
  jobs: "What job openings for data analyst in Bengaluru are there?",
  company: "What industry is TerraPower in?",
  company2: "What industry is Stripe in?",
};

const [trial, times = "1", ...only] = process.argv.slice(2);
assert(trial && /^[a-z0-9-]+$/.test(trial) && /^[1-5]$/.test(times), "Expected <trial> [times 1-5] [question id ...]");
const ids = only.length ? only : Object.keys(QUESTIONS);
assert(ids.every((id) => Object.hasOwn(QUESTIONS, id)), "Unknown question id");
const base = join(".cache", "demo-runs", trial);
await mkdir(base, { recursive: true });
Object.assign(process.env, { QUACK_CACHE_MODE: "live", QUACK_MAX_LIVE_CALLS: "100", QUACK_PRODUCK_APPS: "on", QUACK_READER: "off" });
const server = createApp().listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const post = async (path, body) => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/research${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert(response.ok, `${path} ${response.status}`);
  return response.json();
};
try {
  for (let round = 1; round <= Number(times); round++) for (const id of ids) {
    const dir = join(base, `${id}-${Date.now()}`); // Never a warm cache.
    await mkdir(dir);
    process.env.QUACK_CACHE_DIR = dir;
    const started = new Date().toISOString();
    const from = performance.now();
    const map = await post("", { query: QUESTIONS[id], scope: "web", budget: { maxCalls: 8, deadlineMs: 45_000, localModel: false } });
    const ms = Math.round(performance.now() - from);
    const [trace, ...opened] = await Promise.all([post("/trace", { task: map.trace }), ...map.evidence.map((e) => post("/open", { task: map.trace, id: e.id }))]);
    const calls = trace.steps.filter((s) => s.step === "call").map((s) => ({ route: s.route, ok: s.ok, reason: s.reason, ms: s.ms, cached: s.cached }));
    const live = new Set(map.sources.filter((s) => s.live).map((s) => s.id));
    const first = map.questions.flatMap((q) => q.candidates)[0];
    const top = map.evidence.find((e) => e.id === first);
    const row = top && (fields(opened.find((o) => o.id === top.id)) ?? top.quote);
    const line = { round, id, started, ms, status: map.status, app: !!top && live.has(top.snapshot), usage: map.usage, calls, row, gaps: map.gaps.map((g) => g.reason) };
    await writeFile(join(dir, "report.json"), JSON.stringify({ ...line, map, trace, opened }, null, 2));
    await appendFile(join(base, "rounds.jsonl"), JSON.stringify(line) + "\n");
    console.log(`${round} ${id.padEnd(11)} ${map.status.padEnd(9)} app=${line.app} ${ms} ms, ${map.usage.outboundAttempts} calls, tokens ${map.usage.sourceTokens ?? "?"}  ${calls.map((c) => `${c.route}${c.ok ? "" : `!${c.reason}`}`).join(" > ")}  gaps ${line.gaps.join(",")}`);
    console.log("   ", JSON.stringify(row)?.slice(0, 420));
  }
} finally {
  server.close();
}
