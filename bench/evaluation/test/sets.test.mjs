import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { payloads } from "../lib/client.mjs";
import { loadFixtures } from "../lib/fixtures.mjs";
import { scoreLeftOut, summarizeLeftOut } from "../lib/left-out.mjs";
import { quoteIsVerbatim, scoreCase } from "../lib/score.mjs";

const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const saved = (name) => JSON.parse(readFileSync(file(`responses/left-out-${name}.json`), "utf8"));
const near = loadFixtures("near-miss");
const left = loadFixtures("left-out");
const score = (responses) => left.cases.map((c) => scoreLeftOut(c, left.keys[c.id], responses[c.id]));
const failures = (results) => results.filter((r) => !r.pass).map((r) => [r.id, r.failures.map((f) => f.reason)]);

test("each near-miss page has one supported and one unsupported question", () => {
  assert.equal(near.cases.length, 12);
  for (const c of near.cases) {
    const key = near.keys[c.id], input = c.steps[0].inputs[0];
    assert.deepEqual(key.questions.map((q) => q.text), c.steps[0].questions);
    assert.deepEqual(key.questions.map((q) => Boolean(q.answer)).sort(), [false, true]);
    for (const spec of key.questions.flatMap((q) => (q.answer ?? []).flat())) assert(quoteIsVerbatim(spec.spans[0], input.content));
  }
});

test("offering the near miss as an answer fails, and leaving it open passes", () => {
  const c = near.cases[1], key = near.keys[c.id], input = c.steps[0].inputs[0];
  const body = (candidates) => ({
    status: "partial",
    questions: [{ id: "q1", text: key.questions[0].text, candidates: ["e1"] }, { id: "q2", text: key.questions[1].text, candidates }],
    evidence: [{ id: "e1", snapshot: "s1", quote: key.questions[0].answer[0][0].spans[0] }, { id: "e2", snapshot: "s1", quote: "The Studio plan keeps version history for 90 days." }],
    sources: [{ id: "s1", url: input.url }], gaps: [{ question: "q2", reason: "missing_evidence" }], usage: { outboundAttempts: 0 },
  });
  assert.equal(scoreCase(c, key, [{ status: 200, body: body([]) }]).pass, true);
  const wrong = scoreCase(c, key, [{ status: 200, body: body(["e2"]) }]);
  assert.deepEqual(wrong.questions[1].failures.map((f) => f.reason), ["unsupported_candidate"]);
});

test("the local model option changes only the budget", () => {
  const [sent] = payloads(near.cases[0], { localModel: true });
  assert.deepEqual(sent.budget, { maxCalls: 0, localModel: true });
  assert.deepEqual(near.cases[0].steps[0].budget, { maxCalls: 0 });
  assert.equal(payloads({ steps: [{ project: "eval-a-1" }] })[0].project, "eval-a-1");
});

test("the left-out set has the agreed mix, and each expected sentence is on its page but not in the draft", () => {
  const kinds = Object.values(left.keys).map((k) => k.kind);
  assert.deepEqual(["exception", "conflict", "gap", "complete"].map((k) => kinds.filter((x) => x === k).length), [5, 2, 2, 3]);
  for (const c of left.cases)
    for (const want of left.keys[c.id].missing) {
      if (want.type === "gap") {
        assert(c.draft.includes(want.claim));
        assert(c.pages.every((p) => !p.content.includes(want.claim)));
      } else {
        const page = c.pages.find((p) => p.url === want.source);
        assert(page.content.includes(want.quote) && page.content.includes(`# ${want.section}\n`));
        assert(!c.draft.includes(want.quote));
      }
    }
});

test("the scorer accepts the good response and rejects a miss, a false warning and an altered quote", () => {
  const good = score(saved("good"));
  assert.deepEqual(failures(good), []);
  assert.deepEqual(summarizeLeftOut(good)["Left-out facts caught"], "9/9");
  assert.deepEqual(failures(score(saved("missed"))), [["l01-cancel-order", ["left_out_fact_missed"]]]);
  assert.deepEqual(failures(score(saved("false-warning"))), [["l10-room-booking", ["false_warning"]]]);
  const altered = score(saved("altered-quote"));
  assert.deepEqual(failures(altered), [["l05-purge-command", ["quote_not_in_source", "left_out_fact_missed"]]]);
  assert.equal(summarizeLeftOut(altered)["Quotes exact"], "6/7");
});

test("wrong pages, wrong types, whole pages, wrong claims and failed requests do not count as caught", () => {
  const one = (id, body, extra = {}) => {
    const c = left.cases.find((x) => x.id === id);
    return scoreLeftOut(c, left.keys[id], { status: 200, body, ...extra });
  };
  const reasons = (r) => r.failures.map((f) => f.reason);
  const terms = "Refunds are paid within 14 working days of the return.";
  const wrongPage = one("l06-refund-time", { missing: [{ type: "conflict", quote: terms, source: "s1" }], sources: [{ id: "s1", url: "https://help.wrenbooks.example/refunds" }] });
  assert.deepEqual(reasons(wrongPage), ["quote_not_in_source", "left_out_fact_missed"]);
  assert.deepEqual(reasons(one("l06-refund-time", { missing: [{ type: "exception", quote: terms }] })), ["wrong_type"]);
  assert.deepEqual(reasons(one("l09-lisbon-office", { missing: [{ type: "gap", quote: "", claim: "opened in March 2021" }] })), ["left_out_fact_missed"]);
  const page = left.cases[2].pages[0].content;
  assert.deepEqual(reasons(one("l03-delivery-time", { missing: [{ type: "exception", quote: page.padEnd(401, "\n ") }] })), ["quote_too_long", "left_out_fact_missed"]);
  assert.deepEqual(reasons(one("l10-room-booking", {}, { status: 500 })), ["http_error"]);
  assert.deepEqual(reasons(one("l10-room-booking", {})), ["schema"]);
  const unnamed = one("l08-webhook-retries", { missing: [{ type: "gap", quote: "" }] });
  assert.deepEqual([unnamed.pass, unnamed.unnamedGaps], [true, 1]);
});

test("the left-out command exits 0 for the good file and 1 for each bad one", async () => {
  const run = (...args) => promisify(execFile)(process.execPath, [file("left-out.mjs"), ...args]).then(() => 0, (e) => e.code);
  const codes = await Promise.all(["good", "missed", "false-warning", "altered-quote"].map((n) => run("--responses", file(`responses/left-out-${n}.json`))));
  assert.deepEqual(codes, [0, 1, 1, 1]);
  assert.equal(await run(), 2);
});

test("a line handed back to be reread counts as returned, and is not a false warning", () => {
  const c = left.cases[0], want = left.keys[c.id].missing[0];
  const r = scoreLeftOut(c, left.keys[c.id], { status: 200, body: { missing: [], reread: [{ quote: want.quote, source: "s1" }], sources: [{ id: "s1", url: want.source }] } });
  assert.deepEqual([r.pass, r.caught, r.reread], [true, 1, 1]);
  const done = left.cases.find((x) => left.keys[x.id].kind === "complete");
  const quote = done.pages[0].content.split("\n\n")[1];
  assert.equal(scoreLeftOut(done, left.keys[done.id], { status: 200, body: { missing: [], reread: [{ quote }] } }).pass, true);
});
