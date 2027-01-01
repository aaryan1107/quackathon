// Real stdio client and HTTP server. Only the provider boundary is replaced by default.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createApp } from "../../server/app.ts";
import { DIRECT, setTransport } from "../../server/cache.ts";
import { fields, completeReading } from "./discovery.mjs";

const live = process.env.QUACK_DEMO_LIVE === "1";
const dir = mkdtempSync(join(tmpdir(), "quack-product-"));
const query = "What is the SGD to INR exchange rate with bid, ask and refresh time in UTC?";
const question = "When was the World Wide Web Consortium founded?";
const url = "https://www.w3.org/about/history/";
const quote = "In October 1994, Sir Tim Berners-Lee founded the World Wide Web Consortium (W3C)";
const budget = { maxCalls: 0, localModel: false };
const api = createApp();
const client = new Client({ name: "quacklens-product-test", version: "1" });
let server, origin;
const routes = [];

before(async () => {
  Object.assign(process.env, {
    QUACK_CACHE_DIR: dir, QUACK_CACHE_MODE: "live", QUACK_READER: "off", QUACK_SEMANTIC: "off",
    QUACK_PRODUCK_APPS: "on", QUACK_MAX_LIVE_CALLS: "3", QUACK_PUBLIC_LOOKUP: "0", QUACK_OUTCOMES: "0",
  });
  delete process.env.QUACK_NEO4J_PASSWORD;
  if (!live) setTransport(async (route, payload) => {
    routes.push(route);
    if (route === DIRECT && payload.query.url === url) return { status: 200, body: { html: "<main><p>" + quote + ".</p></main>" } };
    if (route === "produck:apps") {
      const required = ["from_currency", "to_currency"];
      const properties = Object.fromEntries(required.map(k => [k, { type: "string" }]));
      return { tools: [{ tool: "FX_GET_RATE", app: "fx", access: "instant", description: "Get rate.",
        inputSchema: { type: "object", properties, required } }] };
    }
    assert.equal(route, "fx:app:FX_GET_RATE");
    assert.deepEqual(payload.body, { from_currency: "SGD", to_currency: "INR" });
    return { ...payload.body, exchange_rate: 71.5, bid_price: 71.4, ask_price: 71.6, last_refreshed: "2027-01-01 08:15:00", time_zone: "UTC" };
  });
  server = api.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", "tsx", "server/mcp.ts"],
    env: { PATH: process.env.PATH, QUACK_API_ORIGIN: origin, QUACK_PROJECT: "recording" },
  }));
});

after(async () => {
  await client.close();
  server?.close();
  setTransport(null);
  rmSync(dir, { recursive: true, force: true });
});

async function call(name, args) {
  const reply = await client.callTool({ name, arguments: args });
  const text = reply.content[0].text;
  assert(!reply.isError, text);
  return name === "memory" ? text : JSON.parse(text);
}

test("research → dated app row → opened columns, with no durable quote", async () => {
  const map = await call("research", { query, detail: "full", budget: { ...budget, maxCalls: 3 } });
  const trace = await fetch(origin + "/api/research/trace", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: "recording", task: map.trace }) }).then(r => r.json());
  const calls = trace.steps.filter(s => s.step === "call" && !s.cached);
  console.log({ live, calls: calls.map(s => [s.route, s.reason ?? "ok", s.ms]), status: map.status });
  assert.equal(calls.length, map.usage.outboundAttempts);
  assert.equal(map.status, "found", JSON.stringify(map.gaps));
  assert(calls.some(s => s.ok && s.route.includes(":app:")));
  const src = map.sources.find(s => s.live);
  assert(src && Date.parse(src.asOf) && !src.snapshot);
  const item = map.evidence.find(e => e.snapshot === src.id);
  const opened = await call("open_evidence", { task: map.trace, id: item.id });
  assert.equal(opened.quote, item.quote);
  assert.equal(opened.url, src.url);
  const row = fields(opened);
  assert(completeReading("rate", map.sources, [{ url: opened.url, row }]));
  assert.doesNotMatch(await call("memory", { find: "SGD" }), /produck-app:|SGD/);
  if (!live) assert.deepEqual(routes, ["produck:apps", "fx:app:FX_GET_RATE"]);
  console.log({ live, app: src.title, attempts: map.usage.outboundAttempts, ms: map.usage.elapsedMs });
});

test("plugin → public reread → graph → draft check, isolated to one host project", async () => {
  const saved = await call("save_findings", { findings: [
    { question, url, quote }, { question, url, quote: quote.replace("1994", "1975") },
    { question: "What is the weather in Jaipur right now?", url, quote: "The temperature in Jaipur today is twenty degrees." },
  ] });
  assert.deepEqual(saved.findings.map(f => f.reason ?? f.status), ["saved", "quote_not_found", "may_change"]);
  const map = await call("research", { query: question, budget, detail: "full" });
  assert.equal(map.usage.outboundAttempts, 0);
  assert.equal(map.sources[0].via, "graph");
  assert.match(map.evidence[0].quote, /October 1994/);
  assert.match(await call("memory", { find: "Consortium" }), /Consortium/);
  const check = await call("check_answer", { task: map.trace, draft: "The World Wide Web Consortium was founded in 1975." });
  assert(check.missing.length);
  const other = await fetch(origin + "/api/research/open", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: "other", task: map.trace, id: map.evidence[0].id }) });
  assert.equal(other.status, 404);
});

test("Search and Integrated connect evidence, preserve citation indices and leave missing steps open", async () => {
  const query = "What does the company founded by Mira Chen manufacture?";
  const evidence = [{ source: "factory", text: "Lumen Works manufactures solar panels." },
    { source: "profile", text: "Mira Chen founded Lumen Works." }];
  for (const mode of ["search", "integrated"]) {
    const result = await call("quacklens_" + mode, { query, evidence, maxCalls: 2 });
    assert.equal(result.calls, 0);
    const [path] = result.connections;
    assert.equal(path.status, "connected");
    assert.deepEqual(path.steps.map(s => result.evidence[s.index].source), ["profile", "factory"]);
    const missing = await call("quacklens_" + mode, { query, evidence: evidence.slice(1) });
    assert.match(missing.gaps.join(" "), /Lumen Works/);
  }
});

test("Verify catches a missing condition and Intelligence makes no unauthorized lookup", async () => {
  const evidence = [{ source: "terms", text: "Pro includes exports only if prepaid." }];
  const result = await call("quacklens_verify", { query: "Pro includes exports.", evidence, maxCalls: 2 });
  assert.equal(result.calls, 0);
  assert.equal(result.verdicts[0].verdict, "PARTIALLY_SUPPORTED");
  const unknown = await call("quacklens_intelligence", { query: "Who founded Lumen Works?", maxCalls: 0 });
  assert.equal(unknown.calls, 0);
  assert(!unknown.evidence?.length);
  if (!live) assert.deepEqual(routes, ["produck:apps", "fx:app:FX_GET_RATE", DIRECT]);
});

test("a credit ceiling prevents app discovery even when the project has a warm lookup", async () => {
  const result = await call("research", {
    query: "What is the CAD to JPY exchange rate?", detail: "full",
    budget: { maxCredits: 0, maxCalls: 2, localModel: false },
  });
  assert(!result.sources.some(s => s.live));
  assert.equal(result.usage.outboundAttempts, 0);
  assert.equal(result.usage.providerCredits, 0);
});

test("a CSS-only chart value stays open, and the workbench can still flag the row", async () => {
  const { labelOnly } = await import("../../src/liveTables.ts");
  const map = await call("research", {
    query: "What progress value does the chart show for 2019?", detail: "full", budget,
    inputs: [{ kind: "html", url: "https://example.org/progress", content:
      '<main><h1>Progress</h1><table><tr><th>Year</th><th>Progress</th></tr><tr><td>2019</td><td style="--size:0.8"></td></tr></table></main>' }],
  });
  assert.equal(map.usage.outboundAttempts, 0);
  assert.deepEqual(map.questions[0].candidates, []);
  assert.notEqual(map.status, "found");
  assert(map.gaps.some(g => g.question === "q1" && g.reason === "blank_cell"), JSON.stringify(map.gaps));
  const row = map.evidence.find(e => e.columns);
  assert(labelOnly(row) && row.unconfirmed);
  assert(!JSON.stringify(map).includes("0.8"));
});
