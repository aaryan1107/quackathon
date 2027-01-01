import test from "node:test";
import assert from "node:assert/strict";
import { bearing, differs } from "../server/meaning.js";
import { readMeaning, verify } from "../server/verdict.js";

const sure = { support: 0.99, against: 0 };
const signal = AbortSignal.timeout(20_000);
const rows = (...texts: string[]) => texts.map((text, n) => ({ text, source: `https://p${n}.example` }));

for (const [claim, sentence] of [
  ["Ostrava Lines bought the ferry company from Tamsin Vale.", "Tamsin Vale sold the ferry company to Ostrava Lines."],
  ["A child younger than twelve has to be with an adult.", "Children under 12 must be accompanied by an adult."],
  ["On weekdays, a member can take one guest along at no cost.", "Members may bring one guest free of charge on weekdays."],
])
  test(`other wording passes the fixed checks: ${claim}`, () => assert.equal(differs(claim, sentence), undefined));

for (const [claim, sentence, what] of [
  ["Exports are limited to 500 rows.", "Exports are limited to 500 rows unless the workspace is on the Team plan.", "condition"],
  ["The drug reduces the risk of stroke.", "Doctors believe the drug may reduce the risk of stroke.", "certainty"],
  ["The lake is 40 feet deep.", "The lake is 40 metres deep.", "unit"],
  ["Refunds take five calendar days.", "Refunds take five working days.", "unit"],
  ["The archive holds 900 letters.", "The archive holds 9,000 letters.", "number"],
  ["All volunteers were trained.", "Most volunteers were trained.", "how many"],
  ["No office handles returns.", "Neither the Oslo office nor the Bergen office handles returns.", "how many"],
  ["Registered nurses must sign the form.", "Only registered nurses can sign the form.", "only"],
  ["Members must bring a guest.", "Members may bring a guest.", "obligation"],
  ["Users can extend the expiry.", "Administrators can extend the expiry.", "who it is about"],
  ["The road flooded because it was closed.", "The road closed because of flooding.", "cause"],
  ["The survey was led by Orla Finch.", "The survey was led by Orla Marsh.", "name"],
])
  test(`a sure model does not get past the ${what}: ${claim}`, () => {
    assert.equal(differs(claim, sentence), what);
    assert.deepEqual(bearing(claim, sentence, "", sure), { relation: "unclear", held: what });
  });

test("an unsure model settles nothing, and a contradiction has to be about the same thing", () => {
  const [claim, sentence] = ["The council approved the plan.", "The council rejected the plan."];
  assert.equal(bearing(claim, sentence, "", { support: 0.9, against: 0.05 }).relation, "unclear");
  assert.equal(bearing(claim, sentence, "", { support: 0, against: 0.99 }).relation, "contradicts");
  assert.equal(bearing(claim, "The weather was mild all week.", "", { support: 0, against: 0.99 }).relation, "unclear");
});

test("the reading quotes its sentence, never changes the verdict, and stays unclear when sources disagree", async () => {
  const claim = "Tamsin Vale let the ferry company go to Ostrava Lines.";
  const says = rows("The harbour is old. Tamsin Vale sold the ferry company to Ostrava Lines.");
  const model = async (_c: string, list: string[]) => list.map((s) => (/ sold /.test(s) ? sure : / kept /.test(s) ? { support: 0, against: 0.99 } : { support: 0, against: 0 }));
  assert.equal(verify(claim, says).verdict, "INSUFFICIENT_EVIDENCE");
  assert.deepEqual(await readMeaning(claim, says, model, signal), { index: 0, quote: "Tamsin Vale sold the ferry company to Ostrava Lines.", relation: "supports" });
  const both = rows("Tamsin Vale sold the ferry company to Ostrava Lines.", "Tamsin Vale kept the ferry company from Ostrava Lines, which never bought it.");
  assert.equal((await readMeaning(claim, both, model, signal)).relation, "unclear");
  const myth = rows("It is a myth that Tamsin Vale sold the ferry company to Ostrava Lines.");
  assert.equal((await readMeaning(claim, myth, model, signal)).held, "whose view it is");
  const old = [{ ...says[0], expiresAt: "2020-01-01T00:00:00Z" }];
  assert.equal((await readMeaning(claim, old, model, signal)).relation, "unclear");
});

test("a sentence with the names the other way round stays unclear, however sure the model is", () => {
  assert.equal(bearing("Ostrava Lines sued Tamsin Vale.", "Tamsin Vale sued Ostrava Lines.", "", sure).held, "word order");
  assert.equal(bearing("In 2019 Ostrava Lines took Tamsin Vale to court.", "Ostrava Lines brought Tamsin Vale to court in 2019.", "", sure).relation, "supports");
});
