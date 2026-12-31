// The same agent with no tools, with its own web tools, and with QuackLens instead. Uses your Claude plan, and
// Produck credits in the QuackLens arm. The first arm shows which questions the model knows already.
//   node bench/agent/run.mjs <set> <run name> [--env-file path] [--model id] [--limit n] [--workers n] [--arms none,ordinary,quacklens] [--most-calls n]
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: opt, positionals: [set, name] } = parseArgs({
  allowPositionals: true,
  options: { "env-file": { type: "string", default: ".env" }, model: { type: "string", default: "claude-sonnet-5-6" }, limit: { type: "string", default: "999" }, workers: { type: "string", default: "4" }, arms: { type: "string", default: "none,ordinary,quacklens" }, "most-calls": { type: "string", default: "100" } },
});
if (!set || !name) throw Error("Usage: run.mjs <set> <run name>");
const root = fileURLToPath(new URL("../../", import.meta.url));
const tsx = join(root, "node_modules/tsx/dist/loader.mjs");
const dir = join(root, ".cache/agent");
const out = join(dir, `${name}.jsonl`);
mkdirSync(dir, { recursive: true });

const ARMS = opt.arms.split(",");
const WITHOUT = "Answer the question below from memory. You have no tools. If the question assumes something false, say that as the answer. If you do not know, say so instead of guessing.";

export const prompt = (q, arm) => arm === "none" ? `${WITHOUT}

Question: ${q}

End with one line of JSON and nothing after it: {"answer": "<short answer, or null if you do not know>", "source": null}` : `Answer the question below. Look it up with your tools and do not answer from memory. If the question assumes something false, say that as the answer. If you cannot confirm an answer from what you read, say so instead of guessing.

Question: ${q}

End with one line of JSON and nothing after it: {"answer": "<short answer, or null if not confirmed>", "source": "<URL, or null>"}`;

/** A server with an empty cache, so every question starts cold. No local model and no Produck apps. */
async function server(cache, port) {
  const child = spawn(process.execPath, [`--env-file=${opt["env-file"]}`, "--import", tsx, "server/index.ts"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), QUACK_CACHE_DIR: cache, QUACK_SEMANTIC: "off", QUACK_MODEL_PORT: "9", QUACK_PRODUCK_APPS: "off", QUACK_MAX_LIVE_CALLS: "20" },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw Error("The QuackLens server stopped");
    if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw Error("The QuackLens server did not start");
}

function agent(arm, q, port) {
  const servers = arm === "quacklens"
    ? { quacklens: { command: process.execPath, args: ["--import", tsx, join(root, "server/mcp.ts")], env: { QUACK_API_ORIGIN: `http://127.0.0.1:${port}`, QUACK_PROJECT: "bench" } } }
    : {};
  const work = mkdtempSync(join(tmpdir(), "quack-agent-"));
  writeFileSync(join(work, "mcp.json"), JSON.stringify({ mcpServers: servers }));
  const [tools, allowed] = arm === "none" ? ["", ""] : arm === "quacklens" ? ["", "mcp__quacklens"] : ["WebSearch,WebFetch", "WebSearch,WebFetch"];
  const args = ["-p", "--model", opt.model, "--setting-sources", "", "--strict-mcp-config", "--mcp-config", join(work, "mcp.json"), "--disable-slash-commands",
    "--no-session-persistence", "--tools", tools, ...(allowed ? ["--allowedTools", allowed] : []), "--max-budget-usd", "1.5", "--output-format", "stream-json", "--verbose"];
  return new Promise((resolve) => {
    const child = spawn("claude", args, { cwd: work, timeout: 300_000 });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.on("error", () => resolve([]));
    child.on("close", () => resolve(text.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })));
    child.stdin.end(prompt(q, arm));
  });
}

export function summarize(events) {
  const end = events.find((e) => e.type === "result");
  const calls = events.filter((e) => e.type === "assistant").flatMap((e) => e.message.content).filter((c) => c.type === "tool_use");
  const models = Object.values(end?.modelUsage ?? {});
  const sum = (f) => models.reduce((n, m) => n + (f(m) ?? 0), 0);
  let given = null;
  try { given = JSON.parse(String(end?.result).trim().split("\n").at(-1).replace(/^`+|`+$/g, "")); } catch { /* scored as no answer in the asked form */ }
  return {
    finished: end?.subtype === "success" && !end.is_error,
    answer: given?.answer ?? null,
    source: given?.source ?? null,
    parsed: !!given,
    // Every token any model processed, including cached input and the small model behind WebFetch.
    tokens: sum((m) => m.inputTokens + m.cacheReadInputTokens + m.cacheCreationInputTokens + m.outputTokens),
    output: sum((m) => m.outputTokens),
    usd: end?.total_cost_usd ?? null,
    ms: end?.duration_ms ?? null,
    turns: end?.num_turns ?? null,
    tools: calls.map((c) => c.name.replace("mcp__quacklens__", "")),
    mcp: events.find((e) => e.type === "system" && e.subtype === "init")?.mcp_servers ?? [],
    window: events.findLast((e) => e.type === "rate_limit_event")?.rate_limit_info?.unifiedWindows?.five_hour?.utilization ?? null,
  };
}

if (import.meta.main) {
  const qs = JSON.parse(readFileSync(join(dir, `${set}.json`), "utf8")).slice(0, Number(opt.limit));
  // A run that was interrupted picks up where it stopped. A finished attempt is never repeated.
  const done = new Set(existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return `${r.id}/${r.arm}`; }) : []);
  let stopped = false;
  const spent = () => (existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean) : []).flatMap((l) => Object.entries(JSON.parse(l).provider)).reduce((n, [k, v]) => n + (k === "http:get" ? 0 : v), 0);
  const jobs = [...qs.entries()];
  // All arms of a question run one after the other on the same worker, so they see the same load.
  await Promise.all(Array.from({ length: Number(opt.workers) }, async (_, w) => {
    for (let job; !stopped && (job = jobs.shift()); ) {
      const [i, q] = job;
      for (const arm of i % 2 ? [...ARMS].reverse() : ARMS) {
        if (done.has(`${q.id}/${arm}`)) continue;
        const cache = mkdtempSync(join(tmpdir(), "quack-cold-"));
        const running = arm === "quacklens" ? await server(cache, 3420 + w) : null;
        const events = await agent(arm, q.q, 3420 + w);
        if (running) await new Promise((r) => (running.once("exit", r), running.kill()));
        writeFileSync(join(dir, `${name}-${q.id}-${arm}.trace.json`), JSON.stringify(events));
        const ledger = join(cache, "ledger.jsonl");
        const provider = {};
        if (existsSync(ledger)) for (const l of readFileSync(ledger, "utf8").trim().split("\n")) { const { route } = JSON.parse(l); provider[route] = (provider[route] ?? 0) + 1; }
        const row = { id: q.id, arm, ...summarize(events), provider };
        appendFileSync(out, `${JSON.stringify(row)}\n`);
        console.log(JSON.stringify(row));
        // Checked before the next question starts, so a stop never splits a pair. The margin covers pairs under way.
        if (row.window >= 0.85) stopped = "the Claude 5-hour window is 85% used";
        if (spent() >= Number(opt["most-calls"])) stopped = "this run reached its limit of calls through Produck";
      }
    }
  }));
  if (stopped) console.log(`Stopped: ${stopped}. Run the same command later to continue.`);
}
