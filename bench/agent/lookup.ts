// QuackLens alone, no agent and no Claude quota: is the answer in the result, what did it cost, and what does asking
// again cost? Spends Produck credits.
//   node --env-file=.env --import tsx bench/agent/lookup.ts <set> <run name> [most Produck calls] [questions]
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [set, name, cap = "20", limit = "999"] = process.argv.slice(2);
process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-lookup-"));
process.env.QUACK_SEMANTIC = "off";
process.env.QUACK_PRODUCK_APPS = "off";
process.env.QUACK_MAX_LIVE_CALLS = cap;
const { research } = await import("../../server/research.js");
const { liveCallCount } = await import("../../server/cache.js");

const dir = fileURLToPath(new URL("../../.cache/agent/", import.meta.url));
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/(\d),(?=\d{3})/g, "$1").match(/[\p{L}\p{N}]+/gu) ?? [];
const SMALL = new Set(["the", "a", "an", "of", "and", "in", "on", "at", "to"]);
/** Every word of one accepted answer is in this one passage, in any order. */
const holds = (text: string, answer: string) => {
  const have = new Set(words(text));
  return answer.split(" OR ").some((a) => words(a).filter((w) => !SMALL.has(w)).every((w) => have.has(w)));
};

async function ask(q: any, project: string) {
  const started = Date.now();
  const map: any = await research({ project, query: q.q, questions: [q.q] });
  const text = map.evidence.map((e: any) => [e.before, e.quote, e.after].filter(Boolean).join(" "));
  return { status: map.status, hit: text.some((t: string) => holds(t, q.answer)), ms: Date.now() - started, attempts: map.usage.outboundAttempts, mapTokens: map.usage.mapTokens, sourceTokens: map.usage.sourceTokens };
}

const jobs = JSON.parse(readFileSync(`${dir}${set}.json`, "utf8")).slice(0, Number(limit));
const rows: any[] = [];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let q; (q = jobs.shift()); ) {
    // Two calls each is the least a web question needs. Stop before the cap turns answers into failures.
    if (liveCallCount() + 8 > Number(cap)) return;
    const project = `lookup-${q.id}`;
    const cold = await ask(q, project);
    const again = await ask(q, project);
    rows.push({ id: q.id, cold, again });
    console.log(q.id, JSON.stringify({ cold, again }));
  }
}));
const routes: Record<string, number> = {};
const ledger = join(process.env.QUACK_CACHE_DIR, "ledger.jsonl");
if (existsSync(ledger)) for (const l of readFileSync(ledger, "utf8").trim().split("\n")) { const { route, ok } = JSON.parse(l); const k = `${route}${ok ? "" : " (failed)"}`; routes[k] = (routes[k] ?? 0) + 1; }
writeFileSync(`${dir}${name}.lookup.json`, JSON.stringify({ rows, routes }, null, 1));
const n = rows.length;
const mean = (f: (r: any) => number) => Math.round(rows.reduce((s, r) => s + f(r), 0) / n);
console.log(`\n${n} questions. Answer in the result: ${rows.filter((r) => r.cold.hit).length}, asked again: ${rows.filter((r) => r.again.hit).length}`);
console.log(`Tokens: ${mean((r) => r.cold.mapTokens)} returned from ${mean((r) => r.cold.sourceTokens)} read. Seconds: ${(mean((r) => r.cold.ms) / 1000).toFixed(1)} cold, ${(mean((r) => r.again.ms) / 1000).toFixed(1)} again`);
console.log(`Outside calls per question: ${(rows.reduce((s, r) => s + r.cold.attempts, 0) / n).toFixed(1)} cold, ${(rows.reduce((s, r) => s + r.again.attempts, 0) / n).toFixed(1)} again. Produck calls in all: ${liveCallCount()}`, routes);
