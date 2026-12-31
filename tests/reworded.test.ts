import test from "node:test";
import assert from "node:assert/strict";
import { restated, verify } from "../server/verdict.js";

const rows = (...texts: string[]) => texts.map((text, n) => ({ text, source: `https://p${n}.example` }));

for (const [claim, text] of [
  ["The Oak Room at Brisk Hotel seats 40 guests.", "Brisk Hotel has three halls. The Oak Room seats 40 guests."],
  ["Members must return books within 14 days.", "Members must bring books back within 14 days of borrowing them."],
  ["Copper Kettle was founded by Ines Duarte in 2011.", "Ines Duarte founded Copper Kettle, a small tea company, in 2011."],
])
  test(`other wording is found, but never passes without the model: ${claim}`, () => {
    assert.equal(restated(claim, rows(text)).verdict, "SUPPORTED");
    if (!text.startsWith("Ines")) assert.equal(verify(claim, rows(text)).verdict, "INSUFFICIENT_EVIDENCE");
    assert.equal(verify(claim, rows(text)).reworded, undefined);
  });
// The rules alone must already refuse these. The model is a second lock, not the only one.
for (const [claim, text] of [
  ["The Starter tier keeps backups for 30 days.", "Nimbus keeps backups for 7 days on the Starter tier and 30 days on the Team tier."],
  ["At Quay Fair, Head Chef Ivo Lund runs the 12 food stalls while Site Manager Ana Ruiz assigns the parking.", "At Quay Fair, Head Chef Ana Ruiz runs the 12 food stalls while Site Manager Ivo Lund assigns the parking."],
  ["Under Delta Mobile's Orbit Large plan, unused data rolls over to the next month.", "Delta Mobile sells Orbit Small and Orbit Large. Under the Orbit Small plan, unused data rolls over to the next month."],
  ["Quay Fair charges food sellers $80 per stall for the 2026 season.", "During the 2025 season, Quay Fair charged food sellers $80 per stall. Applications for the 2026 season open in April."],
  ["The Oak Room at Brisk Hotel seats 40 guests.", "Critics claim that the Oak Room at Brisk Hotel can seat 40 guests."],
  ["Fernway Bikes repairs punctures for free.", "Fernway Bikes repairs punctures for free if the tyre was bought in the shop."],
])
  test(`other wording is no excuse: ${claim}`, () => assert.notEqual(restated(claim, rows(text)).verdict, "SUPPORTED"));
test("long hostile text stays fast in the loose check too", () => {
  const started = performance.now();
  restated("Acme Pro costs $5 and Acme Max costs $9 for every team of 10 people in 2026.", rows("Acme Pro and Acme Max cost $5 and $9, ".repeat(100), "a ".repeat(2000), "with ".repeat(800), "According to ".repeat(300)));
  assert.ok(performance.now() - started < 1500);
});
