import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { cacheKey, setTransport } from "../server/cache.js";
import { find, inspect, open, type AgentRole } from "../server/engine.js";
import { watch } from "../server/watch.js";
import { fixtures, fixtureUrl, reference } from "./fixtures.js";
import { urls as recorded } from "./public.js";
import { hash } from "../server/slices.js";

const urls = recorded.map((u) => (u.includes("brandur") ? "https://brandur.org/http-transactions" : u));
const source = resolve(process.env.QUACK_CACHE_DIR || ".cache/produck");
await mkdir(".cache", { recursive: true });
const temp = await mkdtemp(".cache/bench-");
process.env.QUACK_CACHE_DIR = temp;
delete process.env.QUACK_MAX_LIVE_CALLS;
const publicData = new Map();
for (const url of urls) {
  try {
    const r = JSON.parse(await readFile(".cache/public/" + hash(url) + ".json", "utf8"));
    if (r.url === url && r.rawHtml) {
      publicData.set(url, {
        source: "public HTML",
        fetchedAt: r.fetchedAt,
        response: { body: { data: { rawHtml: r.rawHtml } } },
      });
      continue;
    }
  } catch {}
  const key = cacheKey("firecrawl:post:/scrape", {
    body: { url, formats: ["rawHtml", "markdown"], onlyMainContent: false },
  });
  try {
    const r = JSON.parse(await readFile(join(source, key + ".json"), "utf8"));
    if (r.ok) publicData.set(url, r);
  } catch {}
}
let loads = 0;
setTransport(async (route, payload) => {
  loads++;
  const url = String(payload.body?.url);
  if (route.startsWith("firecrawl")) {
    if (publicData.has(url)) return publicData.get(url).response;
    if (!url.startsWith(fixtureUrl(""))) throw Error("Snapshot missing");
    const key = new URL(url).pathname.slice(1);
    return {
      body: {
        data: { rawHtml: key === "edit" ? reference.replace("100 a minute", "125 a minute") : fixtures[key] },
      },
    };
  }
  // Frozen candidate lists, identical for each role. No live provider in this suite.
  const q = String(payload.body?.query);
  const results = q.startsWith("Express")
    ? [1, 0].map((i) => ({ url: urls[i], title: "Express API", publishedDate: i ? "2023-01-01" : "2025-01-01" }))
    : q.startsWith("latency")
      ? ["affiliate1", "affiliate2", "affiliate3", "original"].map((key) => ({
          url: fixtureUrl(key),
          title: key === "original" ? "Latency measurements" : "Top 10 tools",
        }))
      : ["pricing", "security", "api"].map((k) => ({
          url: fixtureUrl("vendor") + "?topic=" + k,
          title: "Northwind " + k,
        }));
  return { body: { results } };
});
const percentile = (arr: number[], p: number) =>
  [...arr].sort((a, b) => a - b)[Math.ceil(arr.length * p) - 1] ?? null;
async function run(mode: "live" | "replay") {
  process.env.QUACK_CACHE_MODE = mode;
  const start = performance.now(),
    initial = loads;
  const manifest = [],
    checks: Record<string, boolean> = {},
    times: number[] = [],
    reads: number[] = [],
    baselines: number[] = [];
  const pages = new Map<string, Awaited<ReturnType<typeof inspect>>>();
  for (const url of [...urls, ...Object.keys(fixtures).map(fixtureUrl)]) {
    const r = publicData.get(url);
    const t = performance.now();
    const page = await inspect({ url, query: "API rate limit" }).catch(() => null);
    const ms = +(performance.now() - t).toFixed(2);
    if (page) {
      pages.set(url, page);
      times.push(ms);
    }
    manifest.push({
      url,
      source: r?.source ?? (r ? "Firecrawl" : "fixture or missing"),
      synthetic: url.startsWith(fixtureUrl("")),
      fetched_at: r?.fetchedAt ?? null,
      recordedNetworkMs: r?.latencyMs ?? null,
      inspectMs: ms,
      status: page?.status ?? (urls.includes(url) && !r ? "missing" : "error"),
      tokens: page?.fullPageTokens ?? null,
      outlineDigest: page ? hash(JSON.stringify(page.outline)) : null,
    });
  }
  const page = (key: string) => pages.get(fixtureUrl(key))!;
  const ref = page("reference"),
    id = ref.outline[0].slice_id;
  const result = await open({ url: ref.url, slice_id: id, query: "API rate limit" });
  checks.slicing = result.sliceTokens < 0.3 * ref.fullPageTokens && result.content.includes("100 a minute");
  checks.provenance =
    result.provenance.backingSentences[0] === "The API rate limit is 100 a minute." &&
    !(await open({ url: ref.url, slice_id: id, query: "500 a minute" })).provenance.verified;
  const kettle = page("kettle");
  const output = JSON.stringify([kettle, await open({ url: kettle.url, slice_id: kettle.outline[0].slice_id })]);
  const removed = ["WHITE", "ZERO", "OFFSCREEN"].filter((w) => !output.includes(w)).length;
  checks.hidden = removed === 3 && output.includes("steel kettle") && output.includes("3 hidden");
  checks.wall = page("wall").status === "blocked" && !page("wall").outline.length;
  const current = await find({ query: "Express current command" });
  checks.version =
    current.results[0]?.url === urls[0] &&
    current.results[1]?.whyItFits.includes("superseded") &&
    current.results.every((r) => !!r.date);
  checks.spam = (await find({ query: "latency" })).results[0]?.url === fixtureUrl("original");
  const vendor = page("vendor");
  const table = await open({
    url: vendor.url,
    slice_id: vendor.outline.find((o) => o.kind === "table")!.slice_id,
  });
  const pdf = pages.get(urls[4])?.outline.find((o) => o.kind === "table");
  const pdfTable = pdf && (await open({ url: urls[4], slice_id: pdf.slice_id }));
  const chart = await open({
    url: vendor.url,
    slice_id: vendor.outline.find((o) => o.title === "Requests")!.slice_id,
  });
  checks.structure =
    table.structuredTable?.rows.some((r) => r[0] === "Team" && r[1] === "500") === true &&
    !!pdfTable?.structuredTable?.rows.length &&
    chart.content.includes("742");
  const diff = await watch(ref.url, fixtureUrl("edit"));
  checks.watch =
    diff.length === 1 &&
    !!diff[0].before?.content.includes("100 a minute") &&
    !!diff[0].after?.content.includes("125 a minute");
  const tops = await Promise.all(
    (["sales", "security", "engineering"] as AgentRole[]).map(async (role) =>
      (await find({ query: "Northwind", role })).results.map((r) => r.url),
    ),
  );
  const pairs = [
    [0, 1],
    [0, 2],
    [1, 2],
  ].filter(([i, j]) => tops[i].filter((v, k) => tops[j][k] !== v).length >= 2).length;
  checks.roles = pairs === 3;
  checks.invalid = await open({ url: ref.url, slice_id: "missing" }).then(
    () => false,
    (e) => e.status === 404 && e.available.length === 3,
  );
  checks.empty = page("empty").status === "empty" && !pages.has(fixtureUrl("broken"));
  for (const p of pages.values()) {
    if (!p.outline.length) continue;
    const a = await open({ url: p.url, slice_id: p.outline[0].slice_id });
    reads.push(a.sliceTokens);
    baselines.push(a.fullPageTokens);
  }
  checks.publicCoverage = urls.every((url) => pages.get(url)?.status === "ok");
  return {
    checks,
    pass: Object.values(checks).filter(Boolean).length,
    total: Object.keys(checks).length,
    fixtureLoads: loads - initial,
    wallMs: Math.round(performance.now() - start),
    inspectP50: percentile(times, 0.5),
    inspectP95: percentile(times, 0.95),
    medianRead: percentile(reads, 0.5),
    medianPage: percentile(baselines, 0.5),
    referenceTokens: [result.sliceTokens, ref.fullPageTokens],
    hiddenRemoved: removed,
    rolePairs: pairs,
    manifest,
  };
}
const cold = await run("live"),
  replay = await run("replay");
const stable = cold.manifest.every((row, i) => row.outlineDigest === replay.manifest[i].outlineDigest);
const report = {
  scope:
    "Frozen inputs, simulated search and version dates, fresh local cache then disk replay. No workflow replay.",
  stable,
  cold,
  replay,
};
await rm(temp, { recursive: true, force: true });
await writeFile(
  process.env.QUACK_BENCH_UI ? ".cache/results.json" : "bench/results.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.table([cold, replay].map(({ manifest, checks, ...rest }) => rest));
console.table(replay.checks);
if (
  !stable ||
  replay.fixtureLoads ||
  (!process.env.QUACK_BENCH_UI && [cold, replay].some((r) => r.pass !== r.total))
)
  process.exitCode = 1;
