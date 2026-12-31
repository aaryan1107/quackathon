// Runs a held-out set through the real MCP server of any checkout, and saves every reply for scoring.
//   node --import tsx bench/fresh/run.ts LABEL [--server DIR] [--neural] [--set FILE] [--only research|pairs] [--parallel N] [--env NAME=VALUE ...]
// Times are only comparable with --parallel 1, the default. The pair model takes one request at a time, so pairs never run side by side.
// Offline: no provider key, no outside call. Replies stay in .cache/fresh1/runs, which is not committed.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { countTokens } from "../../server/slices.js";

const args = process.argv.slice(2);
const flag = (name: string, other: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : other);
const label = args[0];
// An option that is not understood must stop the run. Otherwise it scores another version under this label.
const known = ["--server", "--set", "--only", "--parallel", "--env", "--neural"];
for (const [i, a] of args.entries()) if (i && !known.includes(a) && !known.slice(0, 5).includes(args[i - 1])) throw new Error(`Unknown option: ${a}`);
const cwd = resolve(flag("--server", "."));
const neural = args.includes("--neural");
const only = flag("--only", "");
const { docs, pairs } = JSON.parse(readFileSync(flag("--set", ".cache/fresh1/set.json"), "utf8"));
const commit = execFileSync("git", ["-C", cwd, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["-C", cwd, "status", "--porcelain", "--", "server"], { encoding: "utf8" }).trim() !== "";

const switches = Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "--env" ? [a.split("=")] : [])));
const port = String(3200 + Math.floor(Math.random() * 700));
const env = {
  PATH: process.env.PATH!, PORT: port, QUACK_CACHE_DIR: mkdtempSync(join(tmpdir(), "fresh-")), QUACK_OUTCOMES: "0",
  QUACK_PUBLIC_LOOKUP: "off", QUACK_PRODUCK_APPS: "off", QUACK_WEB_FALLBACK: "off", ...(neural ? {} : { QUACK_SEMANTIC: "off" }), ...switches,
};
const memory = 'data:text/javascript,setInterval(()=>console.log("RSS "+process.memoryUsage.rss()),200).unref()';
const server = spawn(process.execPath, ["--import", memory, "--import", "tsx", "server/index.ts"], { cwd, env, stdio: ["ignore", "pipe", "inherit"] });
let peak = 0;
server.stdout!.on("data", (d) => { for (const m of String(d).matchAll(/RSS (\d+)/g)) peak = Math.max(peak, +m[1]); });

async function connect(project: string) {
  const client = new Client({ name: "fresh", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "server/mcp.ts"], cwd, env: { PATH: env.PATH, QUACK_API_ORIGIN: `http://127.0.0.1:${port}`, QUACK_PROJECT: project } }));
  return client;
}
/** A failed request is kept as a failure, never as an empty answer. */
async function call(client: Client, name: string, input: Record<string, unknown>) {
  const start = performance.now();
  try {
    const r = await client.callTool({ name, arguments: input }, undefined, { timeout: 120_000 });
    const text = (r.content as { text: string }[])[0].text;
    return { ms: performance.now() - start, tokens: countTokens(text), text, failed: !!r.isError };
  } catch (e) {
    return { ms: performance.now() - start, tokens: 0, text: String(e), failed: true };
  }
}

async function pool<T>(items: T[], work: (item: T) => Promise<void>) {
  await Promise.all(Array.from({ length: Number(flag("--parallel", "1")) }, async () => { for (let x; (x = items.shift()); ) await work(x); }));
}

async function main() {
  await new Promise<void>((ok) => server.stdout!.on("data", (d) => String(d).includes("listening") && ok()));
  const out: any = { label, commit, dirty, neural, switches, parallel: Number(flag("--parallel", "1")), questions: {}, pairs: {} };
  if (only !== "pairs")
    await pool([...docs.entries()], async ([i, d]: any) => {
      const client = await connect(`fresh-${i}`);
      if (!i) out.product = { instructions: client.getInstructions(), toolTokens: countTokens(JSON.stringify((await client.listTools()).tools)) };
      for (const q of d.qs) {
        const r: any = await call(client, "research", { query: d.title, questions: [q.q], inputs: [{ kind: "markdown", url: `https://documents.example/${i}`, title: d.title, content: d.content }], budget: { maxCalls: 0, ...(neural ? { localModel: true } : {}) } });
        // Every quote must open again from its id.
        if (!r.failed) {
          const map = JSON.parse(r.text);
          r.opened = [];
          for (const e of map.evidence ?? []) r.opened.push({ id: e.id, ...(await call(client, "open_evidence", { task: map.trace, id: e.id })) });
        }
        out.questions[q.id] = r;
      }
      await client.close();
    });
  if (only !== "research") {
    const client = await connect("fresh-pairs");
    for (const p of pairs)
      out.pairs[p.id] = await call(client, "quacklens_verify", { query: p.claim, evidence: [{ text: p.evidence, source: p.page ?? "sentence" }], ...(neural ? { neural: true } : {}) });
    await client.close();
  }
  out.peakMB = Math.round(peak / 1048576);
  mkdirSync(".cache/fresh1/runs", { recursive: true });
  writeFileSync(`.cache/fresh1/runs/${label}.json`, JSON.stringify(out));
  console.log({ label, commit, dirty, neural, questions: Object.keys(out.questions).length, pairs: Object.keys(out.pairs).length, peakMB: out.peakMB });
}
main().finally(() => server.kill());
