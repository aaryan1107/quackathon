import test from "node:test";
import assert from "node:assert/strict";
import { discoveryOnly, fields, completeReading } from "./discovery.mjs";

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

test("a web fallback, a stale reading or a partial table cannot pass as a live app win", () => {
  const url = "produck-app:RATE?from_currency=SGD&to_currency=INR";
  const source = { url, live: true, asOf: new Date().toISOString() };
  const row = { "asked for": "from_currency=SGD, to_currency=INR", "exchange rate": "70.1",
    "bid price": "70", "ask price": "70.2", "last refreshed": "2027-01-01 08:00:00", "time zone": "UTC" };
  const check = (src, data) => completeReading("rate", [src], [{ url, row: data }]);
  assert(check(source, row));
  for (const src of [{ ...source, stale: true }, { ...source, live: false }, { ...source, asOf: "" }, { ...source, url: "https://example.com" }])
    assert(!check(src, row));
  for (const key of Object.keys(row)) assert(!check(source, { ...row, [key]: "" }), key);
  assert(!check(source, { ...row, "asked for": "from_currency=INR, to_currency=SGD" }));
  assert(!check(source, { ...row, "ask price": "N/A" }));
});

test("ranking needs a first position and weather needs both requested measurements", () => {
  const url = "produck-app:GET";
  const check = (name, row) => completeReading(name, [{ url, live: true, asOf: new Date().toISOString() }], [{ url, row }]);
  const rank = { "asked for": "query=sqlite query planner", position: "1", link: "https://example.org" };
  assert(check("rank", rank));
  assert(!check("rank", { ...rank, position: "2" }));
  assert(!check("rank", { ...rank, link: "" }));
  const weather = { "asked for": "city=Jaipur", humidity: "0", "wind degrees": "220" };
  assert(check("weather", weather));
  assert(!check("weather", { ...weather, humidity: "101" }));
  assert(!check("weather", { ...weather, "wind degrees": "" }));
});
