import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "quack-connections-"));
process.env.QUACK_CACHE_DIR = dir;
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = process.env.QUACK_SEARCH = "off";
delete process.env.QUACK_NEO4J_PASSWORD;
after(() => rmSync(dir, { recursive: true, force: true }));
const { adaptive } = await import("../server/adaptive.js");
const { deleteJoined, joinPages, researchJoined } = await import("../server/connections.js");
const { knowledge } = await import("../server/knowledge.js");
const { setReader } = await import("../server/neural.js");

const row = (source: string, text: string) => ({ source: `https://${source}.example/`, text });
const A = row("a", "Mira Chen founded Lumen Works."), B = row("b", "Lumen Works manufactures solar panels."), C = row("c", "River Labs manufactures wind turbines.");
const query = "What does the company founded by Mira Chen manufacture?";
const next = "What does Lumen Works manufacture?";

// ---- both readers together

test("three steps are joined, with every page cited", async () => {
  const c = await joinPages("Which country is the city where the company founded by Mira Chen is based in?", [A, row("b", "Lumen Works is based in Osaka."), row("c", "Osaka is in Japan.")]);
  assert.equal(c?.status, "connected");
  assert.equal(c?.answer, "Japan");
  assert.deepEqual(c?.steps.map((s) => s.index), [0, 1, 2]);
});
test("a three-step question with the last page missing says which step is missing", async () => {
  const c = await joinPages("What is the capital of the country containing the city where North Jet is based?", [row("a", "North Jet is based in Bergen."), row("b", "Bergen is in Norway.")]);
  assert.equal(c?.status, "missing");
  assert.equal(c?.via, "Norway");
  assert.equal(c?.next, "What is the capital of Norway?");
});
test("a disagreement that either reader finds keeps the question open", async () => {
  const c = await joinPages(query, [A, B, row("d", "Lumen Works does not manufacture solar panels.")]);
  assert.equal(c?.status, "conflicting");
});
for (const text of [
  "Lumen Works manufactures no solar panels.",
  "Lumen Works manufactures nothing.",
  "Lumen Works manufactures fewer solar panels than River Labs.",
  "Lumen Works makes sense.",
  "Lumen Works makes its debut tomorrow.",
  "Lumen Works hardly manufactures solar panels.",
  "Lumen Works manufactures solar panels no more.",
  "Lumen Works manufactures solar panels. This is a common myth.",
  "Lumen Works manufactures solar panels. That ended in 2019.",
])
  test("not an answer: " + text, async () => {
    const c = await joinPages(query, [A, row("b", text)]);
    assert.equal(c?.status, "missing", JSON.stringify(c));
    assert.equal(c?.next, next);
  });

test("odd punctuation in a page does no harm", async () => {
  for (const text of ['The sign says "', '"', 'the "', "Lumen Works '", "(", "Lumen Works (", ",", "and", 'Mira Chen founded "', "Mira Chen , and", "— ”"])
    assert.equal((await joinPages(query, [row("x", text), A, B]))?.status, "connected", text);
});
test("earlier findings of the same project fill the missing step without a call", async () => {
  const { factKey, remember } = await import("../server/memory.js");
  const { namespaceOf, research } = await import("../server/research.js");
  const quote = { url: "https://b.example/page", title: "Products", version: null, publishedAt: null, readAt: new Date(Date.now() - 1000).toISOString(), text: B.text, passage: { kind: "section", title: "Products", path: [], text: B.text } };
  await remember(namespaceOf("kept"), { key: factKey(next, next, null), task: "earlier", question: next, query: next, topics: [], version: null, stability: "stable", quotes: [quote] } as never);
  // The first page is public and given by its address. Reading it again must not hide what the project already knows.
  const ask = (project: string) => {
    const body = { query, scope: "web", inputs: [{ kind: "url", url: A.source + "page" }], project, budget: offline };
    const given = (b: any) => research(b.inputs ? { ...b, inputs: [md(A)] } : b);
    return researchJoined(body, given) as any;
  };
  const c = (await ask("kept")).connections[0];
  assert.equal(c.status, "connected", JSON.stringify(c));
  assert.equal(c.steps[1].url, "https://b.example/page");
  assert.equal((await ask("other")).connections[0].status, "missing");
  // A name from an upload is not looked up, since the lookup would save the question with the name in it.
  const upload: any = await researchJoined({ query, scope: "web", inputs: [md(A)], project: "kept", budget: offline });
  assert.equal(upload.connections[0].status, "missing");
});
test("QUACK_CONNECT=off turns it off", async () => {
  process.env.QUACK_CONNECT = "off";
  try {
    assert.equal("connections" in (await adaptive("search", { query, evidence: [A, B] })), false);
    assert.equal("connections" in (await researchJoined({ query, inputs: [md(A), md(B)], budget: offline })), false);
  } finally {
    delete process.env.QUACK_CONNECT;
  }
});

// ---- /api/adaptive

test("Search gives the path, and every index points at the evidence it returns", async () => {
  const r = await adaptive("search", { query, evidence: [C, B, A] });
  const [c] = r.connections!;
  assert.equal(c.status, "connected");
  assert.deepEqual(c.steps.map((s) => r.evidence[s.index!].source), [A.source, B.source]);
  assert.equal(r.trace.calls, 0);
});
test("a missing link becomes a gap that says what to look for", async () => {
  const r = await adaptive("search", { query, evidence: [A, C] });
  assert.equal(r.connections![0].next, next);
  assert.ok(r.gaps.some((g) => g.includes(next)), r.gaps.join("\n"));
  assert.equal(r.connections![0].near, undefined); // River Labs is not offered for a question about Lumen Works
});
test("a passage about the linked name in other words is pointed out, not used as a link", async () => {
  const r = await adaptive("search", { query: "Which countries does the company founded by Mira Chen export to?", evidence: [A, row("d", "Exports from Lumen Works go to Chile and Peru, two countries."), C] });
  const [c] = r.connections!;
  assert.equal(c.status, "missing");
  assert.deepEqual(c.near?.map((i) => r.evidence[i].source), ["https://d.example/"]);
});
test("a local reader is asked the one-step question", async () => {
  const seen: string[] = [];
  setReader(async (q, p) => (seen.push(q), p.map(() => 5)));
  try {
    await adaptive("search", { query, evidence: [A, C, row("d", "Solar panels are what Lumen Works is known to manufacture.")], neural: true });
  } finally {
    setReader(null);
  }
  assert.ok(seen.includes(next), seen.join("\n"));
});
test("ordinary questions get no connections field", async () => {
  const r = await adaptive("search", { query: "Who founded Lumen Works?", evidence: [A, B] });
  assert.equal("connections" in r, false);
  assert.equal("derived" in r, false);
});
test("Verify keeps its verdict and shows the two-page check beside it", async () => {
  const claims = ["The company founded by Mira Chen manufactures solar panels.", "The company founded by Mira Chen manufactures wind turbines."];
  const r = await adaptive("verify", { query, claims, evidence: [A, B, C] });
  assert.deepEqual(r.verdicts.map((v) => v.verdict), ["INSUFFICIENT_EVIDENCE", "INSUFFICIENT_EVIDENCE"]);
  assert.deepEqual(r.derived!.map((d) => [d.claimIndex, d.verdict]), [[0, "SUPPORTED"], [1, "INSUFFICIENT_EVIDENCE"]]);
});
test("a stored public fact can supply the missing step, without a call", async () => {
  const base = "http://dbpedia.org/", key = base + "resource/Halden_Foundry";
  const text = JSON.stringify({ [key]: { [base + "ontology/foundingDate"]: [{ type: "literal", value: "1971-03-02" }] } });
  const read = async () => ({ status: 200, body: { text, type: "application/json", truncated: false } });
  const asked = await knowledge("When was Halden Foundry founded?", 1, AbortSignal.timeout(5000), read as never);
  assert.equal(asked.evidence.length, 1, JSON.stringify(asked));
  const r = await adaptive("search", { query: "When was the company that acquired Nimbus Soft founded?", evidence: [row("n", "Halden Foundry acquired Nimbus Soft."), C] });
  const [c] = r.connections!;
  assert.equal(c.status, "connected", JSON.stringify(r.connections));
  assert.equal(c.recalled, true);
  assert.match(r.evidence[c.steps[1].index!].source, /dbpedia/);
  assert.equal(r.trace.calls, 0);
});

// ---- /api/research

const md = (p: { source: string; text: string }) => ({ kind: "markdown", url: p.source + "page", content: p.text });
const offline = { maxCalls: 0, localModel: false };
test("Research looks up the missing step by itself and cites both pages", async () => {
  const map: any = await researchJoined({ query, inputs: [md(A), md(B), md(C)], budget: offline });
  const [c] = map.connections;
  assert.equal(c.status, "connected", JSON.stringify(map));
  assert.deepEqual(c.steps.map((s: any) => [s.quote, s.url]), [[A.text, A.source + "page"], [B.text, B.source + "page"]]);
  assert.ok(c.steps.every((s: any) => s.trace && s.evidence));
  assert.equal(map.usage.outboundAttempts, 0);
});
test("Research never says found when only the first half was", async () => {
  const map: any = await researchJoined({ query, inputs: [md(A), md(C)], budget: offline });
  assert.equal(map.connections[0].status, "missing");
  assert.equal(map.status, "partial");
  assert.ok(map.gaps.some((g: any) => g.reason === "step_missing" && g.missing === next), JSON.stringify(map.gaps));
});
test("Research points out a passage that may answer in other words", async () => {
  const other = row("d", "Lumen Works, a maker of panels, sells them in Chile.");
  const map: any = await researchJoined({ query, inputs: [md(A), md(other)], budget: offline });
  assert.equal(map.connections[0].status, "missing");
  assert.deepEqual(map.connections[0].near?.map((n: any) => n.quote), [other.text]);
});
test("a page that answers the whole question by itself is not called half an answer", async () => {
  const whole = row("d", "The company founded by Mira Chen manufactures solar panels in two plants.");
  const map: any = await researchJoined({ query, inputs: [md(A), md(whole)], budget: offline });
  assert.equal(map.status, "found", JSON.stringify(map));
  assert.ok(!map.gaps.some((g: any) => g.reason === "step_missing"));
});
test("pages that disagree on a step leave the question open", async () => {
  const map: any = await researchJoined({ query, inputs: [md(A), md(B), md(row("d", "Lumen Works does not manufacture solar panels."))], budget: offline });
  assert.equal(map.connections[0].status, "conflicting");
  assert.ok(map.gaps.some((g: any) => g.reason === "step_disputed"));
});
test("a one-step question is passed through untouched", async () => {
  const map: any = await researchJoined({ query: "Who founded Lumen Works?", inputs: [md(A), md(B)], budget: offline });
  assert.equal("connections" in map, false);
  assert.equal(map.status, "found");
});
test("the second look spends only what the first left", async () => {
  const seen: any[] = [];
  const fake = async (body: any) => {
    seen.push(body);
    return {
      status: "found", trace: "run_" + seen.length, questions: [{ id: "q1", text: query, candidates: ["e1"] }], gaps: [], omitted: {},
      evidence: [{ id: "e1", snapshot: "s1", quote: seen.length === 1 ? A.text : B.text }],
      sources: [{ id: "s1", url: "https://x.example/" + seen.length }], usage: { outboundAttempts: 3, modelCalls: 0, sourceTokens: 1, mapTokens: 1, elapsedMs: 10 },
    } as never;
  };
  const map: any = await researchJoined({ query, budget: { maxCalls: 4, deadlineMs: 1000 } }, fake);
  assert.equal(seen[1].budget.maxCalls, 1);
  assert.deepEqual(seen[1].questions, [next]);
  assert.ok(seen[1].budget.deadlineMs <= 1000);
  assert.equal(map.usage.outboundAttempts, 6);
  assert.equal(map.connections[0].status, "connected");
});
test("a name found in an upload is not searched for on the web", async () => {
  const seen: any[] = [];
  const fake = async (body: any) => (seen.push(body), { status: "found", trace: "run_u" + seen.length, questions: [{ id: "q1", text: query, candidates: ["e1"] }], gaps: [], omitted: {},
    evidence: [{ id: "e1", snapshot: "s1", quote: A.text }], sources: [{ id: "s1", url: "https://x.example/" }], usage: { outboundAttempts: 1, mapTokens: 1 } }) as never;
  await researchJoined({ query, scope: "web", inputs: [md(A)] }, fake);
  assert.equal(seen[1].budget.maxCalls, 0);
});
test("deleting a task deletes the further looks made for it", async () => {
  const { openEvidence } = await import("../server/research.js");
  const map: any = await researchJoined({ query, inputs: [md(A), md(B)], project: "gone", budget: offline });
  const second = map.connections[0].steps[1];
  const open = () => openEvidence({ task: second.trace, id: second.evidence, project: "gone" });
  await open();
  await deleteJoined({ task: map.trace, project: "gone" });
  await assert.rejects(open);
});
test("a page read for one project is not used in another", async () => {
  await researchJoined({ query: next, inputs: [md(B)], project: "one", budget: offline });
  const map: any = await researchJoined({ query, inputs: [md(A)], project: "two", budget: offline });
  assert.equal(map.connections[0].status, "missing");
});

test("the warning about related lines leaves out a question that its pages answer together", async () => {
  const warned = /do not state it/;
  const ask = async (inputs: any[], more: string[] = [], detail = "full") => (await researchJoined({ query, questions: [query, ...more], inputs, budget: offline, detail })) as any;
  for (const detail of ["full", "brief"]) {
    const both = await ask([md(A), md(B)], [], detail);
    assert.equal(both.connections[0].status, "connected");
    assert.doesNotMatch(both.notice, warned);
  }
  const mixed = await ask([md(A), md(B)], ["Who audits the accounts of Lumen Works every spring?"]);
  assert.match(mixed.notice, /do not state it\. A question with a connected entry/);
});
