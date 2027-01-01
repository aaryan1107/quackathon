import test from "node:test";
import assert from "node:assert/strict";
import { discoveryOnly, fields } from "./discovery.mjs";

test("only a successful catalogue lookup for this request can cross runs", () => {
  const lookup = { route: "produck:apps", ok: true, payload: { body: { query: "currency exchange rate" } } };
  assert.equal(discoveryOnly(lookup, "currency exchange rate"), true);
  assert.equal(discoveryOnly(lookup, "weather"), false);
  assert.equal(discoveryOnly({ ...lookup, ok: false }, "currency exchange rate"), false);
  for (const route of ["alpha_vantage:app:QUOTE", "http:get", "exa:post:/search"]) {
    assert.equal(discoveryOnly({ ...lookup, route }, "currency exchange rate"), false);
  }
});

test("show the entire opened row with its actual column labels", () => {
  const quote = "| 1 | 2 |";
  assert.deepEqual(fields({ quote, content: "| bid | ask |\n| --- | --- |\n" + quote }), { bid: "1", ask: "2" });
  assert.equal(fields({ quote, content: "| bid |\n| --- |\n" + quote }), null);
  assert.equal(fields({ quote: "sentence", content: "sentence" }), null);
});
