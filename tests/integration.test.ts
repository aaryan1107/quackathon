import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { inspect, open, find } from "../server/engine.js";
import { setTransport } from "../server/cache.js";
process.env.QUACK_CACHE_DIR = mkdtempSync(tmpdir() + "/quack-");
process.env.QUACK_CACHE_MODE = "live";
process.env.QUACK_MAX_LIVE_CALLS = "64";
const url = "https://example.org/";
test("open across processes, exact digest, no fallback, no hidden evidence", async () => {
  setTransport(async () => ({
    body: {
      data: { rawHtml: "<h1>First</h1><p hidden>PRIVATE</p><h5>Limits</h5><p>API limits are 100 a minute.</p>" },
    },
  }));
  const page = await inspect({ url, query: "API limits" });
  assert.equal(page.outline[0].title, "Limits");
  assert(!JSON.stringify(page).includes("PRIVATE"));
  const slice_id = page.outline[0].slice_id;
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        'import {open} from "./server/engine.ts"; console.log(JSON.stringify(await open(' +
          JSON.stringify({ url, slice_id, query: "API limits" }) +
          ")))",
      ],
      { encoding: "utf8", env: { ...process.env, QUACK_CACHE_MODE: "replay" } },
    ),
  );
  assert.equal(result.content, "Limits\nAPI limits are 100 a minute.");
  assert(result.provenance.verified);
  assert(!(await open({ url, slice_id, query: "limits 500" })).provenance.verified);
  await assert.rejects(open({ url, slice_id: "../bad" }), { status: 404 });
  await assert.rejects(inspect({ url: "file:///etc" }), { status: 400 });
});
test("media transcript offsets, unavailable metadata, queue and provider failures", async () => {
  async function media(id: string) {
    const url = "https://www.instagram.com/reel/" + id + "/";
    const page = await inspect({ url });
    return open({ url, slice_id: page.outline[0].slice_id, query: "spoken" });
  }
  setTransport(async () => ({ body: { content: [{ text: "spoken words", offset: 300 }] } }));
  assert.equal((await media("one")).videoMeta?.segments?.[0].offsetMs, 300);
  setTransport(async (r) =>
    r.startsWith("supadata") ? { status: 502 } : { body: { markdown: "spoken metadata" } },
  );
  const fallback = await media("two");
  assert(!fallback.provenance.verified);
  assert.equal(fallback.warnings[0].code, "video_unextracted");
  setTransport(async () => ({ body: { jobId: "pending" } }));
  await assert.rejects(media("three"), { status: 503 });
  setTransport(async () => {
    throw Error("offline");
  });
  await assert.rejects(media("four"));
  await assert.rejects(find({ query: "offline" }));
});

test("complete Markdown survives truncated HTML, partial Markdown fails closed", async () => {
  const body = JSON.stringify({
    data: {
      markdown: "# Test\n| Run | Score |\n|---|---|\n| B | 8 |",
      metadata: { statusCode: 200 },
      rawHtml: "cut",
    },
  }).slice(0, -4);
  setTransport(async () => ({ body, body_truncated: true }));
  const url = "https://example.org/report.pdf";
  const page = await inspect({ url });
  assert(page.warnings.some((w) => w.code === "limited_source"));
  const slice_id = page.outline.find((s) => s.kind === "table")!.slice_id;
  assert.deepEqual((await open({ url, slice_id })).structuredTable?.rows, [["B", "8"]]);
  setTransport(async () => ({ body: body.slice(0, 30), body_truncated: true }));
  await assert.rejects(inspect({ url: url + "?cut" }));
});

test("discovery only calls the expected public route and tolerates a failing search source", async () => {
  const calls: string[] = [];
  setTransport(async (route) => {
    calls.push(route);
    if (route === "produck:search")
      return {
        candidates: [
          { routeId: "unrelated:post:/create", auth_status: "public" },
          { routeId: "github:get:/search/repositories", auth_status: "public" },
          { routeId: "gleif:get:/lei-records", auth_status: "connect_required" },
        ],
      };
    if (route.startsWith("tavily")) throw Error("timeout");
    if (route.startsWith("github"))
      return { body: { items: [{ html_url: "https://github.com/org/demo", full_name: "org/demo" }] } };
    return { body: { results: [] } };
  });
  const r = await find({ query: "example project", role: "engineering", discover: true });
  assert.deepEqual(r.results[0].engines, ["github"]);
  const denied = await find({ query: "example vendor", role: "sales", discover: true });
  assert.equal(denied.sources[0].error, "Skipped unavailable route");
  assert(!calls.some((c) => /^(unrelated|gleif):/.test(c)));
});

test("embedded video can poll a connected job and replay the finished transcript", async () => {
  process.env.QUACK_CACHE_DIR = mkdtempSync(tmpdir() + "/quack-");
  const url = "https://example.org/embed";
  const calls: string[] = [];
  setTransport(async (route) => {
    calls.push(route);
    if (route.startsWith("firecrawl"))
      return {
        body: { data: { rawHtml: '<h1>Video</h1><iframe src="https://www.youtube.com/embed/example"></iframe>' } },
      };
    if (route === "produck:search")
      return { candidates: [{ routeId: "supadata:get:/transcript/{jobId}", auth_status: "connected" }] };
    return { body: route.includes("{jobId}") ? { content: "The lecture starts now." } : { jobId: "job" } };
  });
  const page = await inspect({ url });
  const slice_id = page.outline.find((o) => o.kind === "video")!.slice_id;
  const result = await open({ url, slice_id });
  assert.equal(result.content, "The lecture starts now.");
  process.env.QUACK_CACHE_MODE = "replay";
  assert.deepEqual(await open({ url, slice_id }), result);
  assert.equal(calls.length, 4);
  process.env.QUACK_CACHE_MODE = "live";
});

test("a zero call budget fails closed before invoking transport", async () => {
  let attempts = 0;
  setTransport(async () => {
    attempts++;
    return {};
  });
  process.env.QUACK_MAX_LIVE_CALLS = "0";
  await assert.rejects(find({ query: "uncached zero cap" }));
  assert.equal(attempts, 0);
});
