// A question about a phone number, an address, a version or a measured property needs a passage that states one. No network.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { research } from "../server/research.js";

const cache = mkdtempSync(join(tmpdir(), "quack-kinds-"));
process.env.QUACK_CACHE_DIR = cache;
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = "off";
after(() => rmSync(cache, { recursive: true, force: true }));

async function candidates(question: string, content: string) {
  const map = await research({ project: "kinds", query: "guide", questions: [question], inputs: [{ kind: "markdown", url: "https://guide.example/", content }], budget: { maxCalls: 0 } });
  return map.questions[0].candidates.length;
}
const cases: Array<[string, string, string]> = [
  ["What phone number reaches the harbour permit office?", "Call the harbour permit office on 020 7946 0018.", "Call the harbour permit office if your permit number has expired."],
  ["What number do I call to reach the harbour permit office?", "To reach the harbour permit office, call 311.", "To reach the harbour permit office, call before noon."],
  ["What is the email address of the harbour permit office?", "The email address of the harbour permit office is permits@harbour.example.", "The harbour permit office has an email address for late requests."],
  ["At what altitude does the survey drone fly?", "The survey drone flies at an altitude of 120 metres.", "The survey drone flies at a low altitude over the harbour."],
  ["What percentage of harbour permits are refused?", "About 12% of harbour permits are refused.", "A percentage of harbour permits are refused."],
  ["Which version of Anchor added tide alerts?", "Tide alerts were added in Anchor version 4.2.", "A later version of Anchor added tide alerts."],
];
for (const [question, states, near] of cases)
  test(question, async () => {
    assert.ok(await candidates(question, states), "a passage that states it is a candidate");
    assert.equal(await candidates(question, near), 0, "a passage that only mentions it is not");
  });

test("a date is not a phone number, and other questions about a number or a version are untouched", async () => {
  assert.equal(await candidates("What phone number reaches the harbour permit office?", "The harbour permit office phone number changed on 2026-12-31."), 0);
  assert.ok(await candidates("Is the new version of Anchor free?", "The new version of Anchor is free."));
});
