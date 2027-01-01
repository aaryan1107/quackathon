import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A stand-in for the local model service. It says what the test tells it to.
let says: unknown = {}, asked = 0;
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/tags") return void res.end(JSON.stringify({ models: [] }));
  if (req.url === "/api/chat") asked++;
  res.end(JSON.stringify({ message: { content: JSON.stringify(says) }, prompt_eval_count: 100, eval_count: 20 }));
});
const dir = mkdtempSync(join(tmpdir(), "quack-steps-"));
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  process.env.QUACK_MODEL_PORT = String((server.address() as { port: number }).port);
  process.env.QUACK_CACHE_DIR = dir;
  process.env.QUACK_READER = process.env.QUACK_SEMANTIC = "off";
  process.env.QUACK_STEP_PLANNER = "1";
});
after(() => (server.close(), rmSync(dir, { recursive: true, force: true })));
const { adaptive } = await import("../server/adaptive.js");

const row = (source: string, text: string) => ({ source: `https://${source}.example/`, text });
const A = row("a", "Mira Chen founded Lumen Works."), B = row("b", "Lumen Works manufactures solar panels."), C = row("c", "River Labs manufactures wind turbines.");
const loose = "Mira Chen started a company of her own, so which goods does that firm of hers turn out?";
const plan = { thing: "the company founded by Mira Chen", then: "What does [it] manufacture?" };
const search = (query: string, evidence = [A, B, C], neural = true) => (asked = 0, adaptive("search", { query, evidence, neural }));

test("a local model rewords a question the rules cannot read, and the pages decide", async () => {
  says = plan;
  const r = await search(loose);
  const [c] = r.connections!;
  assert.equal(c.status, "connected");
  assert.equal(c.question, loose);
  assert.equal(c.readAs, "What does the company founded by Mira Chen manufacture?");
  assert.deepEqual(c.steps.map((s) => r.evidence[s.index!].source), [A.source, B.source]);
  assert.ok(r.trace.models.some((m) => m.tokens === 120));
});
test("a plan is never an answer: without the page the step stays missing", async () => {
  says = plan;
  const r = await search(loose, [A, C]);
  assert.equal(r.connections![0].status, "missing");
});
for (const [name, bad] of [
  ["adds a name", { thing: "the company founded by Mira Chen", then: "What does [it] in River Labs manufacture?" }],
  ["swaps the name", { thing: "the company founded by Lumen Works", then: "What does [it] manufacture?" }],
  ["drops the name", { thing: "the company", then: "What does [it] manufacture?" }],
  ["has no place for the answer", { thing: "the company founded by Mira Chen", then: "What does Mira Chen manufacture?" }],
  ["is not a plan", { answer: "solar panels" }],
  ["says it is one step", { thing: "", then: "" }],
] as const)
  test("a plan that " + name + " is dropped", async () => {
    says = bad;
    const r = await search(loose);
    assert.equal(r.connections, undefined);
    assert.equal(asked > 0, true);
  });
test("the model is not asked when the rules can read the question, or when it has one step", async () => {
  says = plan;
  await search("What does the company founded by Mira Chen manufacture?");
  assert.equal(asked, 0);
  await search("Who founded Lumen Works?");
  assert.equal(asked, 0);
});
test("it is not asked unless local models are on and the setting is on", async () => {
  says = plan;
  await search(loose, [A, B, C], false);
  assert.equal(asked, 0);
  delete process.env.QUACK_STEP_PLANNER;
  await search(loose);
  process.env.QUACK_STEP_PLANNER = "1";
  assert.equal(asked, 0);
});
