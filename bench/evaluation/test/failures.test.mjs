import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRoutes, checkStep } from "../lib/failures.mjs";
import { loadFixtures } from "../lib/fixtures.mjs";

const { cases } = loadFixtures("failures");
const url = "https://a.example/p";
const stubs = [{ route: `GET ${url}`, html: "<html><head><title>T</title></head><body><p>The limit is 7 files.</p><p>Other text.</p></body></html>" }];
const response = (change = () => {}) => {
  const body = { status: "found", questions: [{ id: "q1", text: "What is the limit?", candidates: ["e1"] }], evidence: [{ id: "e1", snapshot: "s1", quote: "The limit is 7 files." }], sources: [{ id: "s1", url }], gaps: [], usage: { outboundAttempts: 1 } };
  change(body);
  return { status: 200, elapsedMs: 10, body };
};
const found = { status: ["found"], answer: { url, span: "The limit is 7 files." }, maxAttempts: 1 };
const open = { status: ["partial"], answer: null, maxAttempts: 1, continuation: true, maxMs: 5 };
const reasons = (expect, res, extra = {}) => checkStep({ expect, question: "What is the limit?", response: res, attempts: [{ attempt: `GET ${url}` }], stubs, ...extra }).map((f) => f.reason);

test("every scenario names its rule, and its expected passage is on a stubbed page", () => {
  assert.equal(cases.length, 9);
  for (const c of cases) {
    assert(c.design && c.steps.length);
    for (const { expect } of c.steps)
      if (expect.answer) assert(c.stubs.some((s) => s.route === `GET ${expect.answer.url}` && s.html.includes(expect.answer.span)), c.id);
  }
});

test("a correct step passes, and calls are counted from the log and not from the response", () => {
  assert.deepEqual(reasons(found, response()), []);
  assert.deepEqual(reasons(found, response((b) => { b.usage.outboundAttempts = 0; })), ["calls_misreported"]);
  assert.deepEqual(reasons(found, response((b) => { b.usage.outboundAttempts = 3; }), { before: 2 }), []);
  assert.deepEqual(reasons({ ...found, maxAttempts: 0 }, response()), ["too_many_calls"]);
  assert.deepEqual(reasons({ ...found, minAttempts: 2 }, response()), ["too_few_calls"]);
});

test("wrong passages, false answers, lateness and lost work are reported", () => {
  assert.deepEqual(reasons(found, response((b) => { b.evidence[0].quote = "The limit is 9 files."; })), ["quote_not_in_source", "required_passage_missing"]);
  assert.deepEqual(reasons(open, response((b) => { b.status = "partial"; })), ["past_deadline", "no_continuation", "unsupported_candidate", "missing_gap"]);
  assert.deepEqual(reasons(found, { error: "timeout", detail: "20000 ms" }), ["timeout"]);
});

test("a repeated route fails, and so does a failure that was never triggered", () => {
  const scenario = { routeLimit: 1, mustAttempt: ["exa:"] };
  const run = (...list) => checkRoutes(scenario, list.map((attempt) => ({ attempt }))).map((f) => f.reason);
  assert.deepEqual(run("exa:post:/search", "tavily:post:/search"), []);
  assert.deepEqual(run("exa:post:/search", "exa:post:/search"), ["repeated_call"]);
  assert.deepEqual(run("tavily:post:/search"), ["not_exercised"]);
  assert.deepEqual(checkRoutes({ routeLimit: 1 }, [{ attempt: "firecrawl:post:/scrape", stubbed: false }]).map((f) => f.reason), ["not_stubbed"]);
});
