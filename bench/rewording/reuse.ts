// Asks each question, then a month later its rewordings and near misses, through the whole engine: once in the project
// that remembers and once in an empty one. Searches and pages are stand-ins and every call is counted. No network, no model.
//   node --import tsx bench/rewording/reuse.ts seen|sealed
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-reuse-"));
process.env.QUACK_CACHE_MODE = "live";
process.env.QUACK_MAX_LIVE_CALLS = "1000000";
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = process.env.QUACK_SEARCH = "off";
delete process.env.QUACK_NEO4J_PASSWORD;
const { DIRECT, setTransport } = await import("../../server/cache.js");
const { research } = await import("../../server/research.js");

const set = process.argv[2];
if (set !== "seen" && set !== "sealed") throw new Error("Use: seen | sealed");
const items = (await readFile(new URL(`./${set}.jsonl`, import.meta.url), "utf8")).split("\n").filter(Boolean)
  .map((l) => JSON.parse(l) as { t: string; p: string; q: string; a: string; same: string[]; diff: Array<[string, string | null]> });

let paid = 0;
let free = 0;
let item = items[0];
const url = () => `https://pages.example.org/${item.t.toLowerCase().replace(/\W+/g, "-")}`;
setTransport(async (route, payload) => {
  if (route === DIRECT) {
    free++;
    return { status: 200, body: { html: `<html><head><title>${item.t}</title></head><body><main><h1>${item.t}</h1><p>${item.p}</p></main></body></html>` } };
  }
  paid++;
  return { results: /search/.test(route) && payload ? [{ url: url(), title: item.t }] : [] };
});

const START = Date.parse("2026-12-01T06:00:00Z");
mock.timers.enable({ apis: ["Date"], now: START });
type Tally = { asked: number; paid: number; free: number; right: number; wrong: number; open: number; fromEarlierWording: number };
const tally = (): Tally => ({ asked: 0, paid: 0, free: 0, right: 0, wrong: 0, open: 0, fromEarlierWording: 0 });
const results = { rewordings: { memory: tally(), fresh: tally() }, nearMisses: { memory: tally(), fresh: tally() } };
let project = 0;

async function ask(into: Tally, query: string, answer: string | null, remembers: boolean) {
  const name = `p${project++}`;
  mock.timers.setTime(START);
  if (remembers) await research({ query: item.q, project: name });
  mock.timers.setTime(START + 30 * 86_400_000);
  paid = free = 0;
  const map = await research({ query, project: name });
  const quotes = map.questions[0].candidates.map((id) => map.evidence.find((e) => e.id === id)!.quote);
  into.asked++;
  into.paid += paid;
  into.free += free;
  if (!quotes.length) into.open++;
  else if (answer && quotes[0].includes(answer)) into.right++;
  else into.wrong++;
  if (map.questions[0].savedAs) into.fromEarlierWording++;
}

for (item of items) {
  for (const [group, remembers] of [["memory", true], ["fresh", false]] as const) {
    for (const q of item.same) await ask(results.rewordings[group], q, item.a, remembers);
    for (const [q, a] of item.diff) await ask(results.nearMisses[group], q, a, remembers);
  }
}
console.log(set);
console.table({ "rewordings, memory": results.rewordings.memory, "rewordings, empty": results.rewordings.fresh, "near misses, memory": results.nearMisses.memory, "near misses, empty": results.nearMisses.fresh });
