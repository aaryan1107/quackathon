#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { adaptiveReport, loadAdaptive, scoreAdaptive } from "./lib/adaptive.mjs";

const HELP = `Usage: node bench/evaluation/adaptive.mjs [options]

Starts the product on this machine as a separate process and scores Search, Verify, Intelligence and Integrated over HTTP.

  --set <name>         adaptive (default) or adaptive-r2
  --live               The ten public-data cases instead. Makes up to 2 free DBpedia calls
  --neural             Ask for the local models. Set QUACK_MODEL_PORT to the Ollama port
  --responses <file>   Score saved responses, with no server
  --case <id>          One case only. Repeatable
  --out <file>         Write the Markdown scorecard here as well
  --save <file>        Save raw responses

Exit codes: 0 all passed, 1 something failed, 2 could not run`;
const REVOKED = "http://dbpedia.org/resource/Nintendo,https://dbpedia.org/resource/Nintendo,https://dbpedia.org/data/Nintendo.json,http://dbpedia.org/data/Nintendo.json";

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().on("error", reject).listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const root = fileURLToPath(new URL("../../", import.meta.url));
/** The pair models are found through the working directory, so a run without models starts somewhere else. */
async function start(cache, live, env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), join(root, "server/index.ts")], {
    cwd: env.QUACK_MODEL_PORT ? root : cache,
    stdio: "ignore",
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), QUACK_CACHE_DIR: cache, QUACK_KNOWLEDGE_SCOPE: "eval-a",
      QUACK_PUBLIC_LOOKUP: live ? "1" : "0", QUACK_WEB_FALLBACK: "0", QUACK_MAX_LIVE_CALLS: "0", QUACK_PRODUCK_APPS: "off", PRODUCK_API_KEY: "",
      QUACK_NEO4J_PASSWORD: "", QUACK_MODEL_PORT: "9", ...env,
    },
  });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    if (await fetch(`${origin}/api/adaptive/status`).then((r) => r.ok, () => false)) return { origin, stop: () => child.kill() };
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error("The product server did not start. Run npm ci first.");
}

async function post(url, body) {
  const started = performance.now();
  const done = (x) => ({ ...x, elapsedMs: Math.round(performance.now() - started) });
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(90_000) });
    return done({ status: res.status, body: await res.json().catch(() => null) });
  } catch (error) {
    return done({ error: error.name === "TimeoutError" ? "timeout" : "connection failed" });
  }
}

const servers = {};
const cache = mkdtempSync(join(tmpdir(), "quack-eval-"));
try {
  const { values } = parseArgs({ options: { set: { type: "string", default: "adaptive" }, live: { type: "boolean" }, neural: { type: "boolean" }, responses: { type: "string" }, case: { type: "string", multiple: true }, out: { type: "string" }, save: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  const { cases, keys, revision } = loadAdaptive(values.live, values.set);
  const selected = cases.filter((c) => !values.case || values.case.includes(c.id)).filter((c) => !(values.neural && keys[c.id].noModels));
  if (!selected.length) throw new Error("No case matches.");
  const saved = values.responses ? JSON.parse(readFileSync(values.responses, "utf8")) : {};
  if (!values.responses) {
    const model = values.neural ? { QUACK_MODEL_PORT: process.env.QUACK_MODEL_PORT || "11434" } : {};
    const settings = { a: model, b: { QUACK_KNOWLEDGE_SCOPE: "eval-b" }, revoked: { QUACK_REVOKED_SOURCES: REVOKED } };
    for (const c of selected) {
      const name = c.server ?? "a";
      servers[name] ??= await start(cache, values.live, settings[name]);
      saved[c.id] = await post(`${servers[name].origin}/api/adaptive/${c.mode}`, { ...c.body, ...(values.neural ? { neural: true } : {}) });
    }
  }
  if (values.save) writeFileSync(values.save, JSON.stringify(saved, null, 1) + "\n");
  const results = selected.map((c) => scoreAdaptive(c, keys[c.id], saved[c.id]));
  const label = `${values.live ? "Live free public data" : "Synthetic passages, no outside calls"}, local models ${values.neural ? "requested" : "off"}.`;
  const report = adaptiveReport({ results, revision, label });
  if (values.out) writeFileSync(values.out, report);
  console.log(report);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  for (const server of Object.values(servers)) server.stop();
  rmSync(cache, { recursive: true, force: true });
}
