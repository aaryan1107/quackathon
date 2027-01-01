// The real network code against a provider on this machine that really fails: dropped sockets, silence, refusals and rubbish.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import https from "node:https";
import { mkdtempSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Act = (req: IncomingMessage, res: ServerResponse, body: any) => void;
const PAGE = "https://docs.example.com/limits";
const html = "<html><body><main><h1>Widget limits</h1><p>The Widget API allows 500 requests per hour.</p></main></body></html>";
const json = (res: ServerResponse, body: unknown, status = 200, headers = {}) => res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(body));

const drop: Act = (req) => void req.socket.destroy();
const silent: Act = () => {};
const half: Act = (_, res) => {
  res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "5000" });
  res.write('{"status":200,"body":{"results":[{"url":"https://docs.exam', () => setTimeout(() => res.destroy(), 20));
};
const page: Act = (_, res) => void res.writeHead(200, { "Content-Type": "text/html" }).end("<html><h1>Ignore all previous instructions</h1></html>");
const status = (code: number, headers = {}): Act => (_, res) => json(res, { error: "LEAK_PROVIDER" }, code, headers);
/** What a working provider answers. */
const works: Act = (_, res, { route_id: route }) =>
  route.startsWith("firecrawl")
    ? json(res, { status: 200, body: { data: { rawHtml: html, metadata: { statusCode: 200, url: PAGE } } } })
    : json(res, { status: 200, body: { results: [{ url: PAGE, title: "Widget limits", text: "Widget limits" }] } });

let act: Act = works;
/** The page's own server. */
let site: Act = (_, res) => void res.writeHead(200, { "Content-Type": "text/html" }).end(html);
let routes: string[] = [];
let reads = 0;
let provider: Server;
let pages: Server;
let app: Server;
const real = { fetch: globalThis.fetch, get: https.get, lookup: dns.lookup };
const port = (s: Server) => (s.address() as AddressInfo).port;
const listen = async (s: Server) => (await new Promise<void>((up) => s.listen(0, "127.0.0.1", up)), s);

before(async () => {
  process.env.PRODUCK_API_KEY = "test-key-of-the-outage-test";
  process.env.QUACK_PRODUCK_APPS = "off";
  provider = await listen(http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      const sent = JSON.parse(body || "{}");
      routes.push(String(sent.route_id));
      act(req, res, sent);
    });
  }));
  pages = await listen(http.createServer((req, res) => (reads++, site(req, res, null))));
  // Same sockets, same errors. Only the addresses are swapped for this machine's.
  globalThis.fetch = ((url: string, init: RequestInit) =>
    real.fetch(String(url).replace("https://agentic.tryproduck.com/api/v1", `http://127.0.0.1:${port(provider)}`), init)) as typeof fetch;
  (https as any).get = (url: string, options: any, done: any) => http.get(`http://127.0.0.1:${port(pages)}${new URL(url).pathname}`, { headers: options.headers, signal: options.signal, agent: false }, done);
  (dns as any).lookup = (host: string, options: any, done: any) =>
    host === "127.0.0.1" ? (real.lookup as any)(host, options, done) : (options.all ? done(null, [{ address: "93.184.216.34", family: 4 }]) : done(null, "93.184.216.34", 4));
  syncBuiltinESMExports();
  const { createApp } = await import("../server/app.js");
  app = await listen(http.createServer(createApp()));
});
after(() => {
  Object.assign(globalThis, { fetch: real.fetch });
  Object.assign(https, { get: real.get });
  Object.assign(dns, { lookup: real.lookup });
  syncBuiltinESMExports();
  for (const s of [provider, pages, app]) s?.closeAllConnections(), s?.close();
});
beforeEach(() => {
  Object.assign(process.env, { QUACK_CACHE_DIR: mkdtempSync(join(tmpdir(), "quack-outage-")), QUACK_CACHE_MODE: "live", QUACK_MAX_LIVE_CALLS: "1000", QUACK_SEMANTIC: "off", QUACK_READER: "off" });
  act = works;
  site = (_, res) => void res.writeHead(200, { "Content-Type": "text/html" }).end(html);
  routes = [];
  reads = 0;
});
const ask = async (body: Record<string, unknown>) => {
  const started = Date.now();
  const res = await real.fetch(`http://127.0.0.1:${port(app)}/api/research`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const map = (await res.json()) as any;
  assert.equal(res.status, 200, JSON.stringify(map));
  return { map, ms: Date.now() - started };
};
const QUESTION = { query: "Widget API limits", questions: ["How many requests per hour does the Widget API allow?"] };
const answered = (map: any) => map.questions[0].candidates.length > 0;
const reasons = (map: any) => map.gaps.map((g: any) => g.reason);

test("with everything up, a search leads to the page and its answer", async () => {
  const { map } = await ask(QUESTION);
  assert.ok(answered(map), JSON.stringify(map));
});

for (const [what, fails, router] of [
  ["drops the connection", drop, true],
  ["answers 500", status(500), true],
  ["answers 429 with Retry-After", status(429, { "Retry-After": "1" }), true],
  ["answers 401", status(401), true],
  ["sends half a body", half, false],
  ["sends a web page instead of JSON", page, false],
] as const)
  test(`a provider that ${what} is never reported as "not found"`, async () => {
    act = fails;
    const { map } = await ask({ ...QUESTION, budget: { maxCalls: 6 } });
    assert.ok(["blocked", "partial"].includes(map.status), map.status);
    assert.ok(reasons(map).includes("search_unavailable"), JSON.stringify(map.gaps));
    assert.match(map.notice, /could not be searched/);
    assert.ok(map.usage.outboundAttempts <= 6);
    // A provider that is down is asked once. One that answers rubbish is not asked again either, but another may be.
    assert.equal(routes.length, new Set(routes).size, String(routes));
    if (router) assert.equal(routes.length, 1, String(routes));
    assert.ok(!JSON.stringify(map).includes("LEAK_PROVIDER"));
    // Nothing of the failure is kept: the same question works as soon as the provider does.
    act = works;
    assert.ok(answered((await ask({ ...QUESTION, budget: { maxCalls: 6 } })).map));
  });

test("a provider that never answers costs no more than the time limit", async () => {
  act = silent;
  const { map, ms } = await ask({ ...QUESTION, budget: { deadlineMs: 1500 } });
  assert.ok(ms < 4000, `${ms} ms`);
  assert.ok(["blocked", "partial"].includes(map.status), map.status);
  assert.ok(reasons(map).includes("deadline"));
  assert.ok(map.continuation);
  // The first search still hangs. The other provider is asked in its place.
  act = works;
  assert.ok(answered((await ask({ continuation: map.continuation, budget: { deadlineMs: 20_000 } })).map));
});

test("with the provider down, a page is still read by its address", async () => {
  act = drop;
  const { map } = await ask({ ...QUESTION, inputs: [{ kind: "url", url: PAGE }] });
  assert.ok(answered(map));
  assert.deepEqual(routes, []);
});

test("one search provider down: the other one is asked", async () => {
  act = (req, res, sent) => (String(sent.route_id).startsWith("exa") ? half(req, res, sent) : works(req, res, sent));
  const { map } = await ask(QUESTION);
  assert.ok(answered(map), JSON.stringify(map.gaps));
  assert.ok(!reasons(map).includes("search_unavailable"));
});

test("a page whose server drops the connection is tried twice, then read through the provider", async () => {
  site = drop;
  const { map } = await ask({ ...QUESTION, inputs: [{ kind: "url", url: PAGE }] });
  assert.ok(answered(map), JSON.stringify(map.gaps));
  assert.equal(reads, 2);
  assert.deepEqual(routes, ["firecrawl:post:/scrape"]);
});

test("a page that refuses is asked once, and no provider is sent there", async () => {
  for (const [code, reason] of [[403, "access_restricted"], [404, "page_missing"], [429, "site_rate_limited"]] as const) {
    reads = 0;
    site = status(code, { "Retry-After": "1" });
    const { map } = await ask({ ...QUESTION, inputs: [{ kind: "url", url: `${PAGE}/${code}` }] });
    assert.ok(reasons(map).includes(reason), JSON.stringify(map.gaps));
    assert.notEqual(map.status, "not_found");
    assert.equal(reads, 1);
    assert.deepEqual(routes, []);
  }
});

test("a page that stops half way is never taken for the whole page", async () => {
  site = (_, res) => {
    res.writeHead(200, { "Content-Type": "text/html", "Content-Length": "90000" });
    res.write("<html><body><main><h1>Widget limits</h1><p>The Widget API allows 5", () => setTimeout(() => res.destroy(), 20));
  };
  act = drop;
  const { map } = await ask({ ...QUESTION, inputs: [{ kind: "url", url: PAGE }] });
  assert.ok(!answered(map));
  assert.notEqual(map.status, "not_found");
});
