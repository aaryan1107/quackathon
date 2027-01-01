import test from "node:test";
import assert from "node:assert/strict";
import { countTokens } from "../server/slices.js";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createApp } from "../server/app.js";

test("MCP: an agent gets the same map over stdio and opens a quote; the project is fixed by the host", async () => {
  process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-mcp-"));
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "server/mcp.ts"],
        env: { PATH: process.env.PATH!, QUACK_API_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, QUACK_PROJECT: "mcp-test" },
      }),
    );
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["check_answer", "find", "inspect", "memory", "open", "open_evidence", "quacklens_integrated", "quacklens_intelligence", "quacklens_search", "quacklens_verify", "research", "save_findings"]);
    assert(!JSON.stringify(tools).includes('"project"'));
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      return { isError: r.isError, data: JSON.parse(r.content[0].text) };
    };
    for (const mode of ["integrated","intelligence","search","verify"]) {
      const result = await call("quacklens_"+mode, {
        query:"What does Pro include?",claims:["Pro includes exports."],
        evidence:[{source:"sample",text:"Pro includes exports only if prepaid."}],
      });
      assert.equal(result.data.calls, 0);
      assert.ok(result.data.evidence.length && !("plan" in result.data) && !("trace" in result.data), "internal notes stay out of the agent's reply");
      if (["integrated","verify"].includes(mode)) assert.equal(result.data.verdicts[0].verdict,"PARTIALLY_SUPPORTED");
    }
    // Connecting costs an agent these tokens before it asks anything, so they may not creep back up.
    assert.ok(countTokens(JSON.stringify(tools)) < 2750, `the tool list stays short: ${countTokens(JSON.stringify(tools))}`);
    const held = await call("research", { query: "Export", questions: ["Where is the export button?", "How many seats does Team have?"], budget: { maxCalls: 0 }, inputs: [
      { kind: "transcript", url: "https://example.org/tour", content: "WEBVTT\n\n00:01:13.000 --> 00:01:19.000\nUse the export button at the top right.\n" },
      { kind: "structured", url: "https://example.org/plans.json", data: [{ plan: "Team", seats: 25 }] },
    ] });
    assert.ok(JSON.stringify(held.data.evidence).includes("top right") && JSON.stringify(held.data.evidence).includes("25"), "every kind still gets through");
    assert.equal((await call("research", { query: "Export", inputs: [{ kind: "snapshot" }], budget: { maxCalls: 0 } })).isError, true);
    const map = await call("research", {
      query: "Can Free export?",
      inputs: [{ kind: "markdown", url: "https://example.org/plans", content: "# Plans\n\nThe free plan does not include exports." }],
      budget: { maxCalls: 0 },
    });
    assert.equal(map.data.evidence[0].quote, "The free plan does not include exports.");
    const opened = await call("open_evidence", { task: map.data.trace, id: "e1" });
    assert(opened.data.content.includes("does not include exports"));
    assert.equal((await call("open_evidence", { task: map.data.trace, id: "e9" })).isError, true);
    const checked = await call("check_answer", { task: map.data.trace, draft: "Free allows 30 exports per month." });
    assert.deepEqual(checked.data.missing.map((m: any) => m.type), ["gap"]);
  } finally {
    await client.close();
    server.close();
  }
});
