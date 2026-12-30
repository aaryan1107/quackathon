// The real app with every outside call answered from a file, so attempts can be counted from outside.
//   PORT=3055 node --import tsx tests/stub-server.ts stubs.json attempts.jsonl
// stubs.json: [{ "route": "GET https://example.org/a", "html": "<html>..." },
//              { "route": "exa:post:/search", "response": { ... } },
//              { "route": "tavily:post:/search", "fail": "quota" }]
// "route" matches from the start of the attempt. The first unused match answers, and the last one repeats.
// "fail" is quota, outage or failed; "scope" is router, provider or site; "status" and "delayMs" are optional.
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.js";
import { CallError, DIRECT, setTransport } from "../server/cache.js";

interface Stub {
  route: string;
  html?: string;
  response?: unknown;
  fail?: "quota" | "outage" | "failed";
  scope?: "router" | "provider" | "site";
  status?: number;
  delayMs?: number;
}
const [stubFile, attemptsFile] = process.argv.slice(2);
if (!stubFile || !attemptsFile) {
  console.error("Usage: node --import tsx tests/stub-server.ts stubs.json attempts.jsonl");
  process.exit(2);
}
const stubs = JSON.parse(readFileSync(stubFile, "utf8")) as Stub[];
const used = new Set<Stub>();
writeFileSync(attemptsFile, "");
process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-stub-"));
process.env.QUACK_CACHE_MODE = "live";
process.env.QUACK_MAX_LIVE_CALLS ??= "1000";

setTransport(async (route, payload) => {
  const attempt = route === DIRECT ? `GET ${payload.query?.url}` : route;
  const matches = stubs.filter((s) => (s.route.startsWith("GET ") ? attempt === s.route : attempt.startsWith(s.route)));
  const stub = matches.find((s) => !used.has(s)) ?? matches.at(-1);
  appendFileSync(attemptsFile, `${JSON.stringify({ attempt, stubbed: !!stub })}\n`);
  // Nothing falls through to the network.
  if (!stub) throw new CallError(route === DIRECT ? "site" : "provider", "failed", `No stub for ${attempt}`, 404);
  used.add(stub);
  if (stub.delayMs) await new Promise((r) => setTimeout(r, stub.delayMs));
  if (stub.fail) throw new CallError(stub.scope ?? "provider", stub.fail, `Stubbed ${stub.fail}`, stub.status);
  return stub.html !== undefined ? { status: stub.status ?? 200, body: { html: stub.html } } : stub.response;
});
const port = Number(process.env.PORT || 3055);
createApp().listen(port, "127.0.0.1", () => console.log(`Stubbed QuackLens API on http://127.0.0.1:${port}`));
