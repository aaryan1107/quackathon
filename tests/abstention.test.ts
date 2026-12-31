import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { research } from "../server/research.js";

const cache = mkdtempSync(join(tmpdir(), "quack-abstention-"));
process.env.QUACK_CACHE_DIR = cache;
after(() => rmSync(cache, { recursive: true, force: true }));

async function candidates(question: string, content: string) {
  const map = await research({
    project: "abstention", query: "guide", questions: [question],
    inputs: [{ kind: "markdown", url: "https://guide.example/", content }],
    budget: { maxCalls: 0 },
  });
  return map.questions[0].candidates.length;
}

test("a pronoun supplies no measurement", async () => {
  const question = "How large is the marble sculpture?";
  assert.ok(await candidates(question, "The marble sculpture is one metre tall."));
  assert.ok(await candidates("How much paint is needed?", "One can of paint is needed."));
  assert.equal(await candidates(question, "The marble sculpture is an exhibit one can see from the street."), 0);
});

test("ordered symbols retain their identity", async () => {
  const question = "What is the X-Y-Z configuration?";
  assert.ok(await candidates(question, "The X-Y-Z configuration is a low power setting."));
  assert.equal(await candidates(question, "The Z-Y-X configuration is a low power setting."), 0);
});

test("distant list items cannot supply a missing relation", async () => {
  const question = "What is the router installed inside?";
  assert.ok(await candidates(question, "The router is mounted inside a cabinet; the screens are on a stand; the drive is locked."));
  assert.equal(await candidates(question, "The router is offline; the screens are on a stand; the drive is inside a cabinet."), 0);
});
