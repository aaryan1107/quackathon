// Local stdio -> loopback HTTP -> Verify. Fixed fixtures, no external calls or inference.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createApp } from "../server/app.js";
import { countTokens } from "../server/slices.js";

process.env.QUACK_OUTCOMES = "0";
const cases = [
  ["Visitors must sign in.", "Visitors must sign in.", "SUPPORTED"],
  ["Visitors must sign in.", "Visitors are required to sign in.", "SUPPORTED"],
  ["Visitors must sign in.", "Visitors can park outside.", "INSUFFICIENT_EVIDENCE"],
  ["Pro includes exports.", "Pro includes exports only if prepaid.", "PARTIALLY_SUPPORTED"],
];
const api = createApp().listen(0, "127.0.0.1");
await once(api, "listening");
const client = new Client({ name: "local-bench", version: "1" });
try {
  const start = performance.now();
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", "tsx", "server/mcp.ts"],
    env: { PATH: process.env.PATH!, QUACK_API_ORIGIN: "http://127.0.0.1:" + (api.address() as AddressInfo).port },
  }));
  const tools = (await client.listTools()).tools;
  const times: number[] = [];
  let tokens = 0, correct = 0;
  for (let i = -1; i < 100; i++) {
    const [query, text, expected] = cases[Math.max(i, 0) % cases.length];
    const before = performance.now();
    const r = await client.callTool({ name: "quacklens_verify", arguments: { query, evidence: [{source:"guide",text}] } });
    const ms = performance.now() - before;
    assert(!r.isError);
    const raw = (r.content as {text:string}[])[0].text;
    const data = JSON.parse(raw);
    assert.equal(data.calls, 0);
    if (i < 0) {
      console.log({ connectListFirstMs: performance.now() - start, tools: tools.length, toolTokens: countTokens(JSON.stringify(tools)) });
      continue;
    }
    times.push(ms);
    tokens += countTokens(raw);
    if (data.verdicts[0].verdict === expected) correct++;
  }
  times.sort((a,b) => a-b);
  console.log({ cases: cases.length, repeats: 25, correct, p50ms: times[49], p95ms: times[94], meanReplyTokens: tokens / times.length });
} finally {
  await client.close();
  api.close();
}
