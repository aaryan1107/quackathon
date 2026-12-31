import assert from "node:assert/strict";
import { test } from "node:test";
import { fixed, parse } from "./questions.mjs";
import { median, report, signTest, ungraded } from "./score.mjs";

test("sign test matches known values", () => {
  assert.equal(signTest(0, 0), 1);
  assert.equal(signTest(0, 5), 0.0625);
  assert.equal(signTest(5, 0), signTest(0, 5));
  assert.equal(signTest(3, 3), 1);
});

test("median of odd, even and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([null]), null);
});

test("quoted separators, quotes and line breaks survive parsing", () => {
  const rows = parse('note\nq,a\n"one, ""two""\nthree",4\n', ",", "q");
  assert.deepEqual(rows, [{ q: 'one, "two"\nthree', a: "4" }]);
});

test("only facts that cannot expire are kept", () => {
  assert.equal(fixed({ fact_type: "never-changing", false_premise: "FALSE" }), true);
  assert.equal(fixed({ fact_type: "slow-changing", false_premise: "FALSE" }), false);
  assert.equal(fixed({ fact_type: "never-changing", false_premise: "TRUE" }), false);
});

test("a failed run is not an honest abstention", () => {
  assert.equal(ungraded({ finished: false, parsed: false, answer: null }), "FAILED");
  assert.equal(ungraded({ finished: true, parsed: true, answer: null }), "NOT_ATTEMPTED");
  assert.equal(ungraded({ finished: true, parsed: true, answer: "x" }), null);
});

test("direct page reads are not counted as Produck calls", () => {
  const row = { id: "a", grade: "CORRECT", tokens: 1, usd: 0, ms: 1, turns: 1, tools: [], provider: { "http:get": 5, "exa:post:/search": 2 } };
  const table = report([{ ...row, arm: "ordinary", provider: {} }, { ...row, arm: "quacklens" }], new Set(["a"]));
  assert.match(table, /Calls through Produck, total \| 0 \| 2 \|/);
});
