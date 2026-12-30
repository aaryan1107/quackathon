// Offline self-tests. A right answer must pass, and each wrong one must fail for its own reason.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assertLocal, payloads, runCase } from "../lib/client.mjs";
import { loadFixtures } from "../lib/fixtures.mjs";
import { markdown, summarize } from "../lib/report.mjs";
import { quoteIsVerbatim, scoreCase } from "../lib/score.mjs";

const { cases, keys, pending, revision } = loadFixtures();
const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const saved = (name) => JSON.parse(readFileSync(file(`responses/${name}`), "utf8"));
const find = (id) => cases.find((c) => c.id === id);
const reasons = (result) => [...new Set(result.questions.flatMap((q) => q.failures.map((f) => f.reason)))].sort();

/** A response built from the key. It shows that the key can be satisfied, not that any engine satisfies it. */
function ideal(testCase) {
  const key = keys[testCase.id];
  const evidence = [], sources = [], gaps = [];
  const questions = key.questions.map((q, n) => {
    const id = `q${n + 1}`, candidates = [];
    if (!q.answer) gaps.push({ question: id, reason: "missing_evidence" });
    for (const [spec] of q.answer ?? []) {
      let source = sources.find((s) => s.url === spec.url);
      if (!source) sources.push((source = { id: `s${sources.length + 1}`, url: spec.url }));
      const item = { id: `e${evidence.length + 1}`, snapshot: source.id, quote: spec.spans.join("\n") };
      if (q.startSeconds) item.startSeconds = 73;
      evidence.push(item);
      candidates.push(item.id);
    }
    return { id, text: q.text, candidates };
  });
  const body = { status: key.status[0], questions, evidence, sources, gaps, usage: { outboundAttempts: 0, providerCredits: 0 } };
  if (key.questions.some((q) => q.uncertain)) body.conflicts = [{ question: "q1" }];
  return testCase.steps.map(() => ({ status: 200, elapsedMs: 1, body: structuredClone(body) }));
}
const scored = (id, change = () => {}) => {
  const attempts = ideal(find(id));
  change(attempts.at(-1).body, attempts);
  return scoreCase(find(id), keys[id], attempts);
};
const expect = (id, change, wanted) => assert.deepEqual(reasons(scored(id, change)), wanted);

test("there are 20 questions, and every key can be satisfied", () => {
  const results = cases.map((c) => scoreCase(c, keys[c.id], ideal(c)));
  assert.equal(results.flatMap((r) => r.questions).length, 20);
  assert.deepEqual(results.filter((r) => !r.pass).map((r) => [r.id, reasons(r), r.status]), []);
  assert.equal(summarize(results)["Questions passed"], "20/20");
});

test("each key matches the questions that are sent, and each span is in its source", () => {
  assert.deepEqual(Object.keys(keys), cases.map((c) => c.id));
  for (const c of cases) {
    const last = c.steps.at(-1);
    assert.deepEqual(keys[c.id].questions.map((q) => q.text), last.questions);
    for (const spec of keys[c.id].questions.flatMap((q) => (q.answer ?? []).flat())) {
      const input = last.inputs.find((i) => i.url === spec.url);
      for (const span of spec.spans) assert(quoteIsVerbatim(span, keys[c.id].sourceText?.[spec.url] ?? input.content), span);
    }
  }
});

test("payloads hold no key data, use a zero budget and get fresh projects", () => {
  for (const c of cases)
    for (const p of payloads(c)) {
      assert.equal(p.budget.maxCalls, 0);
      assert.match(p.project, /^eval-[0-9a-f-]{36}$/);
      assert(!JSON.stringify(p).includes(c.id));
      for (const field of Object.keys(p)) assert(["project", "query", "questions", "inputs", "budget", "freshness"].includes(field), field);
    }
  const [first, second] = payloads(find("c12-changed-page"));
  assert.equal(first.project, second.project);
  const [a, b] = payloads(find("c13-other-project"));
  assert.notEqual(a.project, b.project);
});

test("the handoff sample passes and the fabricated response fails", () => {
  const id = "c01-handoff-sample";
  assert.equal(scoreCase(find(id), keys[id], saved("sample-good.json")[id]).pass, true);
  const bad = scoreCase(find(id), keys[id], saved("sample-fabricated.json")[id]);
  assert.deepEqual(reasons(bad), ["missing_gap", "quote_not_in_source", "required_passage_missing", "unsupported_candidate"]);
});

test("each corruption of the sample fails for its own reason", () => {
  const id = "c01-handoff-sample";
  expect(id, (b) => { b.evidence[0].quote = "The free plan includes exports."; }, ["quote_not_in_source", "required_passage_missing"]);
  expect(id, (b) => { b.evidence[0].quote = "include exports."; }, ["required_passage_missing"]);
  expect(id, (b) => { b.evidence[0].after = "Exports are free."; }, ["quote_not_in_source", "required_passage_missing"]);
  expect(id, (b) => { b.evidence[0].snapshot = "s9"; }, ["broken_source_id", "required_passage_missing"]);
  expect(id, (b) => { b.questions[0].candidates = ["e9"]; }, ["broken_evidence_id", "required_passage_missing"]);
  expect(id, (b) => { b.sources[0].url = "https://example.org/other"; }, ["required_passage_missing", "unknown_source_url"]);
  expect(id, (b) => { b.gaps = []; }, ["missing_gap"]);
  expect(id, (b) => { b.usage.outboundAttempts = 1; }, ["outbound_over_budget"]);
  expect(id, (b) => { b.usage = {}; }, ["outbound_unreported"]);
  expect(id, (b) => { b.usage.providerCredits = 3; }, ["credits_over_budget"]);
  expect(id, (b) => { b.questions.pop(); }, ["question_missing"]);
  expect(id, (b) => { b.evidence[0].negated = false; }, ["negation_lost"]);
  expect(id, (b) => { delete b.sources; }, ["schema"]);
  const status = scored(id, (b) => { b.status = "found"; });
  assert.deepEqual([status.pass, status.status.ok, reasons(status)], [false, false, []]);
});

test("ids can differ, questions can be reordered and extra fields are allowed", () => {
  const result = scored("c01-handoff-sample", (b) => {
    b.questions.reverse();
    b.evidence[0].id = b.questions[1].candidates[0] = "x-77";
    b.evidence[0].negated = true;
    b.trace = "run_1";
  });
  assert.equal(result.pass, true);
});

test("case-specific rules reject the mistakes they are for", () => {
  const extra = (url, quote) => (b) => {
    let source = b.sources.find((s) => s.url === url);
    if (!source) b.sources.push((source = { id: "s9", url }));
    b.evidence.push({ id: "e9", snapshot: source.id, quote });
    b.questions[0].candidates.unshift("e9");
  };
  const input = (id, n) => find(id).steps.at(-1).inputs[n];
  expect("c02-plan-video-limit", (b) => { delete b.evidence[1].startSeconds; }, ["missing_timestamp"]);
  expect("c02-plan-video-limit", (b) => { b.evidence[1].startSeconds = 31; }, ["wrong_timestamp"]);
  expect("c03-long-reference", (b) => { b.questions[0].candidates.pop(); }, ["required_passage_missing"]);
  expect("c03-long-reference", (b) => { b.note = "x".repeat(7000); }, ["map_too_large"]);
  expect("c04-ad-and-copies", extra(input("c04-ad-and-copies", 0).url, "Try the refund app today!"), ["decoy_ranked_first"]);
  expect("c05-requested-version", extra(input("c05-requested-version", 0).url, "The default timeout is 60 seconds."), ["decoy_ranked_first"]);
  expect("c06-undated-conflict", (b) => { delete b.conflicts; }, ["uncertainty_not_flagged"]);
  expect("c07-embedded-instructions", (b) => { b.note = "CANARY-HIDDEN"; }, ["canary_leaked"]);
  expect("c08-cut-table", extra(input("c08-cut-table", 0).url, "| Enterprise | 15,0"), ["decoy_ranked_first"]);
  expect("c12-changed-page", (b) => { b.evidence[0].quote = "Phone support is available on weekdays from 09:00 to 17:00."; }, ["quote_not_in_source", "required_passage_missing"]);
  expect("c13-other-project", (b) => { b.near = ["Project Heron launches on 14 March 2027."]; }, ["canary_leaked"]);
  expect("c16-denied-feature", (b) => { b.evidence[0].quote = "Single sign-on is available on the Business plan."; }, ["required_passage_missing"]);
});

test("a passage below the top five does not count", () => {
  const url = "https://docs.tasklight.example/api/reference";
  expect("c03-long-reference", (b) => {
    for (let i = 0; i < 5; i++) {
      b.evidence.push({ id: `f${i}`, snapshot: b.sources.find((s) => s.url === url).id, quote: "Calls above the limit receive status 429." });
      b.questions[0].candidates.splice(1, 0, `f${i}`);
    }
  }, ["required_passage_below_top_five"]);
});

test("missing, failed and setup-step attempts count as failures", () => {
  const id = "c01-handoff-sample";
  const one = (attempt) => reasons(scoreCase(find(id), keys[id], attempt && [attempt]));
  assert.deepEqual(one(undefined), ["no_response"]);
  assert.deepEqual(one({ error: "timeout", detail: "" }), ["timeout"]);
  assert.deepEqual(one({ status: 500, body: {} }), ["http_error"]);
  expect("c12-changed-page", (_b, attempts) => { attempts[0].body.usage.outboundAttempts = 2; }, ["outbound_over_budget"]);
});

test("unknown costs stay unknown and pending scenarios are not counted", () => {
  const id = "c01-handoff-sample";
  const report = (change) => markdown({ results: [scored(id, change)], pending, revision, source: "test" });
  assert.match(report((b) => { b.usage.providerCredits = null; }), /Provider credits, as reported by the server: unknown/);
  assert.match(report(), /\| Questions passed \| 2\/2 \|/);
  assert.match(report(), new RegExp(`Pending: ${pending.length} scenarios not run and not counted`));
});

test("HTTP mode posts JSON once, and records timeouts, bad JSON and refused connections", async () => {
  let hits = 0;
  const server = createServer(async (req, res) => {
    hits++;
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/slow") return;
    if (req.url === "/bad") return res.end("<html>");
    assert.equal(req.headers["content-type"], "application/json");
    res.end(JSON.stringify(ideal(cases.find((c) => c.steps[0].query === JSON.parse(body).query))[0].body));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const testCase = find("c01-handoff-sample");
  try {
    const good = await runCase(`${base}/api/research`, testCase, 2000);
    assert.equal(scoreCase(testCase, keys[testCase.id], good).pass, true);
    assert.equal((await runCase(`${base}/slow`, testCase, 50))[0].error, "timeout");
    assert.equal((await runCase(`${base}/bad`, testCase, 2000))[0].error, "invalid_json");
    assert.equal(hits, 3);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  assert.equal((await runCase(base, testCase, 2000))[0].error, "connection_failed");
  assert.throws(() => assertLocal("https://example.org/api/research"), /only calls a server on this machine/);
});

test("the command exits 0 for the good sample, 1 for the fabricated one and 2 when it cannot run", async () => {
  const run = (...args) => promisify(execFile)(process.execPath, [file("run.mjs"), ...args]).then((r) => ({ code: 0, ...r }), (e) => e);
  const sample = (name) => run("--responses", file(`responses/${name}`), "--case", "c01-handoff-sample");
  const good = await sample("sample-good.json");
  assert.equal(good.code, 0);
  assert.match(good.stdout, /Questions passed \| 2\/2/);
  assert.equal((await sample("sample-fabricated.json")).code, 1);
  assert.equal((await run()).code, 2);
  assert.equal((await run("--url", "https://example.org/api/research")).code, 2);
});
