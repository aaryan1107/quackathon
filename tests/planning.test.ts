import test from "node:test";
import assert from "node:assert/strict";
import { planSchema, fallback, fuse } from "../server/planning.js";
test("planner cannot grant calls or add executable fields", () => {
  const p = fallback("Who founded Microsoft?", 0);
  assert.equal(p.calls, 0);
  assert(!planSchema.safeParse({ ...p, url: "http://example.com" }).success);
  assert(!planSchema.safeParse({ ...p, calls: 3 }).success);
  assert(!planSchema.safeParse({ ...p, provider: "shell" }).success);
});
test("fusion promotes agreement", () => assert.equal(fuse([0, 1, 2], [2, 1, 0], [1, 2, 0])[0], 1));
