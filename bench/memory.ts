// Is research cheaper the second time, with no more wrong answers? Runs the same questions through two
// checkouts of the engine. Every outside call is answered from memory and counted. No model, no network.
//   node bench/real/data.mjs                                    # once, for the Wikipedia articles
//   node --import tsx bench/memory.ts --base <checkout of main> [--development]
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mock } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

interface Ask {
  q: string;
  /** Texts that count as the answer. Empty when no page has one. */
  answers: string[];
  url: string;
}
interface Tally {
  asked: number;
  paid: number;
  free: number;
  right: number;
  wrong: number;
  none: number;
  tokens: number;
}
const DAY = 86_400_000;
const value = (name: string) => process.argv[process.argv.indexOf(name) + 1];
const plain = (s: string) => s.toLowerCase().replace(/[|*`#>]/g, " ").replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const html = (title: string, paras: string[]) =>
  `<html><head><title>${escape(title)}</title></head><body><main><h1>${escape(title)}</h1>${paras.map((p) => `<p>${escape(p)}</p>`).join("")}</main></body></html>`;

/** Made-up product pages. Two days later the first three have changed, and one page is gone. */
const PLANS = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir"].map((name, i) => {
  const url = `https://docs.${name.toLowerCase()}.example.org/plans`;
  const body = (exports: number, seats: number) => [`The ${name} Free plan allows ${exports} exports per month.`, `The ${name} Pro plan allows ${seats} seats per workspace.`, `${name} Labs was founded in ${1990 + i} by a team of ${4 + i} engineers.`];
  const [exports, seats] = [20 + i, 50 + i];
  const changed = i < 3;
  return {
    name, url, before: body(exports, seats), after: i === 5 ? null : changed ? body(exports + 100, seats + 100) : body(exports, seats),
    first: [{ q: `How many exports does the ${name} Free plan allow?`, answers: [`allows ${exports} exports`], url }, { q: `When was ${name} Labs founded?`, answers: [String(1990 + i)], url }],
    related: [{ q: `How many seats does the ${name} Pro plan allow?`, answers: [`allows ${seats} seats`], url }, { q: `How many exports does the ${name} Enterprise plan allow?`, answers: [], url }],
    later: [
      { q: `How many exports does the ${name} Free plan allow?`, answers: i === 5 ? [] : [`allows ${changed ? exports + 100 : exports} exports`], url },
      { q: `When was ${name} Labs founded?`, answers: [String(1990 + i)], url },
    ],
  };
});

/** Each part is a project of its own, so parts can run side by side. All parts search the same web. */
const PARTS = 6;

async function worker(engine: string, part: number) {
  const load = (file: string) => import(pathToFileURL(join(engine, "server", file)).href);
  const { research, readGraph } = await load("research.ts");
  const { DIRECT, CallError, setTransport } = await load("cache.ts");
  process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-memory-bench-"));
  Object.assign(process.env, { QUACK_CACHE_MODE: "live", QUACK_MAX_LIVE_CALLS: "1000000", QUACK_SEMANTIC: "off" });
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T06:00:00Z") });

  const web = new Map<string, { title: string; paras: string[] }>();
  const real: { first: Ask[]; related: Ask[] } = { first: [], related: [] };
  const file = fileURLToPath(new URL(`../.cache/real/${process.argv.includes("--development") ? "development" : "sealed"}.json`, import.meta.url));
  if (!existsSync(file)) throw new Error("Run node bench/real/data.mjs first");
  for (const [n, a] of JSON.parse(readFileSync(file, "utf8")).entries()) {
    const url = `https://articles.example.org/${encodeURIComponent(a.title)}`;
    web.set(url, { title: a.title, paras: a.paras });
    if (n % PARTS !== part) continue;
    // Half of each kind is asked first. The other half asks something else about the same page later.
    a.qs.forEach((q: { q: string; answers: string[] }, i: number) => real[i % 2 ? "related" : "first"].push({ q: q.q, answers: q.answers, url }));
  }
  for (const p of PLANS) web.set(p.url, { title: `${p.name} plans`, paras: p.before });
  const mine = PLANS.filter((_, i) => i % PARTS === part);

  let paid = 0;
  let free = 0;
  const terms = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  setTransport(async (route: string, payload: any) => {
    if (route === DIRECT) {
      free++;
      const page = web.get(String(payload.query?.url));
      if (!page) throw new CallError("site", "failed", "gone", 404);
      return { status: 200, body: { html: html(page.title, page.paras) } };
    }
    paid++;
    if (!/search/.test(route)) throw new CallError("provider", "failed", "not part of this test");
    // Rare words count for more, and a word in the title most, so the page a question is about comes first.
    const pages = [...web].map(([url, p]) => ({ url, title: p.title, names: terms(p.title), has: terms(`${p.title} ${p.paras.join(" ")}`) }));
    const wanted = [...terms(String(payload.body?.query))].map((t) => ({ t, weight: Math.log(1 + pages.length / (1 + pages.filter((p) => p.has.has(t)).length)) }));
    const score = (p: (typeof pages)[number]) => wanted.reduce((n, { t, weight }) => n + (p.names.has(t) ? 3 : p.has.has(t) ? 1 : 0) * weight, 0);
    return { results: pages.sort((x, y) => score(y) - score(x)).slice(0, 4).map(({ url, title }) => ({ url, title })) };
  });

  const run = async (asks: Ask[]): Promise<Tally> => {
    const t: Tally = { asked: asks.length, paid: 0, free: 0, right: 0, wrong: 0, none: 0, tokens: 0 };
    for (const ask of asks) {
      [paid, free] = [0, 0];
      const map = await research({ query: ask.q });
      t.paid += paid;
      t.free += free;
      t.tokens += map.usage.mapTokens;
      const quotes = map.questions[0].candidates.flatMap((id: string) => map.evidence.filter((e: any) => e.id === id));
      const url = (e: any) => map.sources.find((s: any) => s.id === e.snapshot)?.url;
      if (!quotes.length) t.none++;
      else if (ask.answers.some((a) => quotes.some((e: any) => plain(e.quote).includes(plain(a)) && url(e) === ask.url))) t.right++;
      else t.wrong++;
      mock.timers.tick(1000);
    }
    return t;
  };
  const again = (a: Ask): Ask => ({ ...a, q: `Please tell me ${a.q[0].toLowerCase()}${a.q.slice(1).replace(/\?$/, "")}` });
  const out: Record<string, Tally> = {};
  out["Articles, new"] = await run(real.first);
  out["Articles, related"] = await run(real.related);
  out["Articles, repeated the same day"] = await run(real.first);
  out["Product pages, new"] = await run(mine.flatMap((p) => p.first));
  out["Product pages, related"] = await run(mine.flatMap((p) => p.related));

  mock.timers.setTime(Date.now() + 2 * DAY);
  for (const p of PLANS) p.after ? web.set(p.url, { title: `${p.name} plans`, paras: p.after }) : web.delete(p.url);
  out["Articles, repeated two days later"] = await run(real.first);
  mock.timers.setTime(Date.now() + 2 * DAY);
  out["Articles, related ones repeated after two more days"] = await run(real.related.map(again));
  out["Product pages two days later, some changed"] = await run(mine.flatMap((p) => p.later));

  // A new session a month on, with none of the earlier conversation and no web at all.
  mock.timers.setTime(Date.now() + 30 * DAY);
  web.clear();
  const retained = { single: 0, linked: 0, of: mine.length, text: 0, json: 0, nodes: 0 };
  if (readGraph) {
    [paid, free] = [0, 0];
    for (const p of mine) {
      const { questions } = await readGraph({ find: `${p.name} Labs founded`, format: "json" });
      const about = questions.find((q: any) => /founded/.test(q.label) && q.label.includes(p.name));
      const node = about && (await readGraph({ node: about.id, format: "json" }));
      if (node?.quotes?.some((q: any) => q.text.includes(p.first[1].answers[0]) && q.url === p.url)) retained.single++;
      // Asked about exports in one run and founding in another. The first leads to the second.
      const start = (await readGraph({ find: `${p.name} Free plan exports`, format: "json" })).questions[0];
      const from = start && (await readGraph({ node: start.id, format: "json" }));
      const link = from?.links.find((l: any) => /founded/.test(l.label) && l.by.startsWith("same page"));
      const there = link && (await readGraph({ node: link.id, format: "json" }));
      if (there?.quotes?.some((q: any) => q.text.includes(p.first[1].answers[0]))) retained.linked++;
    }
    if (paid + free) throw new Error("The graph went online");
    const { countTokens } = await load("slices.ts");
    for (const { id } of (await readGraph({ limit: 25, format: "json" })).questions) {
      retained.nodes++;
      retained.json += countTokens(JSON.stringify(await readGraph({ node: id, format: "json" })));
      retained.text += countTokens((await readGraph({ node: id })).text);
    }
  }
  console.log(JSON.stringify({ out, retained }));
}

async function main() {
  if (process.argv.includes("--worker")) return worker(value("--worker"), Number(value("--part")));
  if (!process.argv.includes("--base")) throw new Error("Usage: node --import tsx bench/memory.ts --base <checkout of main>");
  const self = fileURLToPath(import.meta.url);
  type Result = { out: Record<string, Tally>; retained: Record<string, number> };
  const add = <T extends object>(a: T, b: T) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v + b[k as keyof T]])) as T;
  const one = async (engine: string, part: number): Promise<Result> => {
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", self, "--worker", engine, "--part", String(part), ...(process.argv.includes("--development") ? ["--development"] : [])], { maxBuffer: 1e8 });
    return JSON.parse(stdout.trim().split("\n").at(-1)!);
  };
  const jobs = [resolve(value("--base")), resolve(fileURLToPath(new URL("..", import.meta.url)))].flatMap((engine, e) => Array.from({ length: PARTS }, (_, part) => ({ engine, e, part })));
  const results: Result[][] = [[], []];
  // Four at a time, to leave the computer usable.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) results[job.e].push(await one(job.engine, job.part));
  }));
  const [base, here] = results.map((parts) => parts.reduce((a, b) => ({ out: Object.fromEntries(Object.keys(a.out).map((k) => [k, add(a.out[k], b.out[k])])), retained: add(a.retained, b.retained) })));
  const cell = (t: Tally) => `${t.paid} + ${t.free} | ${t.right} / ${t.wrong} / ${t.none}`;
  const sum = (m: typeof here, k: keyof Tally) => Object.values(m.out).reduce((n, t) => n + t[k], 0);
  console.log("| Questions | Asked | Main: paid + free calls | Main: right / wrong / none | Graph: paid + free calls | Graph: right / wrong / none |\n| --- | --- | --- | --- | --- | --- |");
  for (const [name, t] of Object.entries(here.out)) console.log(`| ${name} | ${t.asked} | ${cell(base.out[name])} | ${cell(t)} |`);
  const total = (m: typeof here) => `${sum(m, "paid")} + ${sum(m, "free")} | ${sum(m, "right")} / ${sum(m, "wrong")} / ${sum(m, "none")}`;
  console.log(`| **All** | ${sum(here, "asked")} | ${total(base)} | ${total(here)} |`);
  const r = here.retained;
  console.log(`\nFresh session a month later, no web: ${r.single}/${r.of} facts found, ${r.linked}/${r.of} reached through a link from another run.`);
  console.log(`One node: ${Math.round(r.text / r.nodes)} tokens as text, ${Math.round(r.json / r.nodes)} as JSON, over ${r.nodes} nodes.`);
  const pass = sum(here, "paid") + sum(here, "free") < sum(base, "paid") + sum(base, "free") && Object.keys(here.out).every((k) => here.out[k].wrong <= base.out[k].wrong) && r.single === r.of && r.linked === r.of;
  console.log(`\nShip test: ${pass ? "PASS" : "FAIL"}`);
  process.exitCode = pass ? 0 : 1;
}
await main();
