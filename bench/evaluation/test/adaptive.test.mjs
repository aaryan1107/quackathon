import assert from "node:assert/strict";
import test from "node:test";
import { loadAdaptive, scoreAdaptive } from "../lib/adaptive.mjs";

const set = loadAdaptive();
/** A response built from the key: what a correct engine would return. */
function ideal(testCase, key) {
  const rows = testCase.body.evidence;
  const evidence = key.top ? [rows[key.top[0]], ...rows.filter((_, i) => i !== key.top[0])] : rows;
  const verdicts = (key.claims ?? []).map(({ accept, cite }, i) => ({
    claim: testCase.body.claims[i], verdict: accept[0],
    matches: accept[0] === "SUPPORTED" ? [{ index: evidence.indexOf(rows[cite?.[0] ?? rows.findIndex((r) => r.text === testCase.body.claims[i])]), relation: "support" }] : [],
  }));
  return { status: 200, body: { evidence, verdicts, gaps: key.gap ? [{ question: testCase.body.query, reason: "missing" }] : [], trace: { calls: 0, models: [], failures: key.noModels ? ["model"] : [] } } };
}
const run = (id, change = () => {}) => {
  const testCase = set.cases.find((c) => c.id === id);
  const attempt = ideal(testCase, set.keys[id]);
  change(attempt.body, attempt);
  return scoreAdaptive(testCase, set.keys[id], attempt);
};
const failed = (result) => result.checks.filter((c) => !c.pass).map((c) => c.kind);

test("every case has a key, and a correct response passes every case", () => {
  for (const { cases, keys } of [set, loadAdaptive(true)]) assert.deepEqual(cases.map((c) => c.id).sort(), Object.keys(keys).sort());
  for (const { id } of set.cases) assert.deepEqual(failed(run(id)), [], id);
});
test("passing an unsupported claim fails", () => {
  assert.ok(failed(run("v05-negation", (b) => { b.verdicts[0].verdict = "SUPPORTED"; b.verdicts[0].matches = [{ index: 0, relation: "support" }]; })).includes("unsupported claim not passed"));
});
test("flagging a true claim fails", () => {
  assert.ok(failed(run("v12-correct-draft", (b) => { b.verdicts[0].verdict = "INSUFFICIENT_EVIDENCE"; })).includes("true claim not flagged"));
});
test("a citation that points nowhere, or at the wrong row, fails", () => {
  for (const index of [9, 1]) assert.deepEqual(failed(run("v12-correct-draft", (b) => { b.verdicts[0].matches[0].index = index; })), ["citation resolves"]);
});
test("a missing gap, an outside call, an altered row and a wrong first passage each fail", () => {
  assert.deepEqual(failed(run("s07-no-value", (b) => { b.gaps = []; })), ["open question has a gap"]);
  assert.deepEqual(failed(run("s07-no-value", (b) => { b.trace.calls = 1; })), ["outside calls"]);
  assert.deepEqual(failed(run("s07-no-value", (b) => { b.evidence = [{ ...b.evidence[0], text: "made up" }]; })), ["evidence is what was supplied"]);
  assert.deepEqual(failed(run("s01-units", (b) => { b.evidence.reverse(); })), ["right passage first"]);
});
test("a model that was not available must not be claimed", () => {
  assert.deepEqual(failed(run("i06-no-model", (b) => { b.trace.models = ["qwen3:4b"]; })), ["no model claimed"]);
});
test("an error or a timeout is a failed case", () => {
  assert.deepEqual(failed(run("s01-units", (_, a) => { a.status = 500; })), ["answered"]);
  assert.equal(scoreAdaptive(set.cases[0], set.keys[set.cases[0].id], { error: "timeout" }).pass, false);
});
