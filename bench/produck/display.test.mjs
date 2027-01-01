import assert from "node:assert/strict";
import test from "node:test";
import { fields } from "./discovery.mjs";
import { liveTables, labelOnly, cells, hasBlankAnswer } from "../../src/liveTables.ts";

const url = "produck-app:FX";
const quote = "| SGD | 71 | 72 |";
const columns = "| currency | bid price | ask price |";
const source = { id: "s1", live: true, url };
const row = { id: "e1", snapshot: "s1", columns: "| currency | bid price", quote };
const map = { trace: "run", questions: [{ candidates: ["e1"] }], sources: [source], evidence: [row] };

test("recover a clipped column from this exact opened row without changing the map", async () => {
  let calls = 0;
  const view = await liveTables(map, async id => {
    calls++;
    assert.equal(id, "e1");
    return { url, quote, content: columns + "\n| --- | --- | --- |\n" + quote };
  });
  assert.equal(calls, 1);
  assert.equal(view.evidence[0].columns, columns);
  assert.equal(map.evidence[0].columns, "| currency | bid price");
  await liveTables(view, async () => calls++);
  assert.equal(calls, 1);
});

test("keep the original evidence on a failed or mismatched local open", async () => {
  const opened = { url, quote, content: columns + "\n" + quote };
  for (const read of [async () => { throw Error("offline"); }, async () => ({ ...opened, url: "elsewhere" }),
    async () => ({ ...opened, quote: "other" }), async () => ({ ...opened, content: "| x |\n" + quote })]) {
    assert.deepEqual(await liveTables(map, read), map);
  }
});

test("show positions in order only for a single live search result set", async () => {
  const evidence = [2, 1].map(n => ({ id: "e" + n, snapshot: "s1", columns: "| link | position |", quote: "| https://example.org/" + n + " | " + n + " |" }));
  const questions = [{ candidates: ["e2", "e1"] }];
  let opened = 0;
  for (const [sources, expected] of [[[source], ["e1", "e2"]], [[{ ...source, live: false }], ["e2", "e1"]]]) {
    const view = await liveTables({ sources, evidence, questions }, async () => opened++);
    assert.deepEqual(view.questions[0].candidates, expected);
  }
  assert.equal(opened, 0);
  assert.deepEqual(questions[0].candidates, ["e2", "e1"]);
});

test("mixed sources and clipped values retain the engine's order", async () => {
  const evidence = ["s1", "s2"].map((snapshot, n) => ({
    id: "e" + n, snapshot, columns: "| link | position |", quote: "| https://example.org | " + (2 - n) + " |",
  }));
  const questions = [{ candidates: ["e0", "e1"] }];
  const sources = [source, { ...source, id: "s2", url: "produck-app:OTHER" }];
  const mixed = { sources, evidence, questions };
  assert.deepEqual(await liveTables(mixed, assert.fail), mixed);
  const clipped = { ...map, evidence: [{ ...row, truncated: true }] };
  assert.deepEqual(await liveTables(clipped, assert.fail), clipped);
});

test("a year label alone cannot supply a missing chart value, but zero is a value", () => {
  const base = { columns: "| Year | Progress |", quote: "| 2019 |  |" };
  assert.equal(labelOnly(base), true);
  assert.equal(labelOnly({ ...base, quote: "| 2019 | 0 |" }), false);
  assert.equal(labelOnly({ ...base, quote: "| 2019 | (nothing read) |" }), true);
  assert.equal(labelOnly({ ...base, quote: "| 2019 |  | 12 |" }), false);
  assert.equal(labelOnly({ quote: "2019" }), false);
});

test("a pipe in a search title does not move the position into another column", async () => {
  const columns = "| title | position | link |";
  const quote = "| SQLite \\| Planning | 1 | https://example.org |";
  assert.deepEqual(cells(quote), ["SQLite | Planning", "1", "https://example.org"]);
  assert.equal(fields({ quote, content: columns + "\n| --- | --- | --- |\n" + quote }).position, "1");
});

test("flag a question supported only by blank rows, even alongside another answered question", () => {
  const empty = { id: "empty", columns: "| Year | Progress |", quote: "| 2019 |  |" };
  const view = { ...map, evidence: [empty, row] };
  assert(hasBlankAnswer({ ...view, questions: [...map.questions, { candidates: ["empty"] }] }));
  assert(!hasBlankAnswer({ ...view, questions: [{ candidates: ["empty", "e1"] }] }));
  assert(!hasBlankAnswer({ ...view, questions: [{ candidates: [] }] }));
});
