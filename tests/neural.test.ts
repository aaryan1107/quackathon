import test from "node:test";
import assert from "node:assert/strict";
import { pairHealth, scorePairs } from "../server/neural.js";

test("pair models never run an empty, oversized or cancelled job", async () => {
  const signal = AbortSignal.timeout(500);
  assert.deepEqual(await scorePairs("rank", "query", [], signal), []);
  await assert.rejects(scorePairs("verify", "claim", Array(9).fill("text"), signal), /limit/);
  await assert.rejects(scorePairs("rank", "query", ["x".repeat(4097)], signal), /limit/);
  await assert.rejects(scorePairs("rank", "query", ["text"], AbortSignal.abort()), { name: "AbortError" });
  assert.equal(typeof pairHealth().rank.installed, "boolean");
});
