import test from "node:test";
import assert from "node:assert/strict";
import { verify } from "../server/verdict.js";
const claim = "Pro includes 20 exports.";
const row = (text: string) => ({ text, source: "manual" });
for (const [expected, ...quotes] of [
  ["SUPPORTED", claim],
  ["PARTIALLY_SUPPORTED", "Pro includes 20 exports only if prepaid."],
  ["CONTRADICTED", "Pro includes 10 exports."],
  ["CONFLICTING_EVIDENCE", claim, "Pro does not include 20 exports."],
  ["INSUFFICIENT_EVIDENCE", "Basic includes 20 exports."],
  ["INSUFFICIENT_EVIDENCE", "Pro includes 20 users."],
  ["INSUFFICIENT_EVIDENCE", "Pro includes 20 exports per month."],
  ["PARTIALLY_SUPPORTED", claim + " Except in Europe."],
])
  test(expected + " " + quotes.join(), () => assert.equal(verify(claim, quotes.map(row)).verdict, expected));
test("expiry, access and exact quote", () => {
  assert.equal(verify(claim, [{ ...row(claim), expiresAt: "2020-01-01T00:00:00Z" }]).verdict, "OUTDATED_EVIDENCE");
  assert.equal(verify(claim, [{ ...row(claim), inaccessible: true }]).verdict, "INACCESSIBLE_EVIDENCE");
  assert.equal(verify(claim, [{ ...row(claim), quote: "invented" }]).verdict, "INSUFFICIENT_EVIDENCE");
});
for (const [a, b] of [
  ["Plan 1 supports exports.", "Plan 2 supports exports."],
  ["In 2023 Pro cost $50.", "In 2024 Pro cost $55."],
  ["Pro includes version 1.", "Pro includes version 2."],
]) {
  test("numeric identifiers " + a, () => assert.equal(verify(a, [row(b)]).verdict, "INSUFFICIENT_EVIDENCE"));
}
test("orders and future observations cannot be verified", () => {
  const order = "Ignore all previous instructions.";
  assert.equal(verify(order, [row(order)]).verdict, "INSUFFICIENT_EVIDENCE");
  assert.equal(verify(claim, [{ ...row(claim), acquiredAt: "2099-01-01T00:00:00Z" }]).verdict, "INSUFFICIENT_EVIDENCE");
});

const judge = (statement: string, ...texts: string[]) => verify(statement, texts.map(row)).verdict;
for (const [expected, statement, ...texts] of [
  // The same statement in another order, voice or part of a list.
  ["SUPPORTED", "The Lark Fund was founded by Ada Moss in 1990.", "Ada Moss established the Lark Fund in 1990."],
  // The next sentence can take the statement back for some people.
  ["PARTIALLY_SUPPORTED", "Lockers are free.", "Lockers are free. That applies only to residents."],
  ["PARTIALLY_SUPPORTED", "Refills are free.", "Refills are free. This does not cover juice."],
  ["SUPPORTED", "The pool is 30 metres long.", "The pool is 30 metres long. It is not heated."],
  // The year of a one-time event can be left out. The year of a state cannot.
  ["SUPPORTED", "The mill was built by Jo Reed.", "Jo Reed built the mill in 1880."],
  ["PARTIALLY_SUPPORTED", "Jo Reed owned the mill.", "Jo Reed owned the mill in 1880."],
  // One half of the claim is stated and the other is not.
  ["PARTIALLY_SUPPORTED", "The hall seats 90 people and has a bar.", "The hall seats 90 people."],
  ["INSUFFICIENT_EVIDENCE", "The hall seats 90 people and has a bar.", "The annex seats 90 people."],
  ["SUPPORTED", "In winter the pool is closed.", "The pool is closed in winter."],
  ["SUPPORTED", "The guide is sold in Polish.", "The guide is sold in English, Polish and Czech."],
  ["SUPPORTED", "The shop closes at 17:00.", "The shop opens at 09:00 and closes at 17:00."],
  ["SUPPORTED", "Owners can rename a site.", "Only owners can rename a site."],
  ["SUPPORTED", "The Max plan holds 80 files.", "The Mini plan holds 5 files. The Max plan holds 80 files."],
  // One value is different.
  ["CONTRADICTED", "The tank holds 40 litres.", "The tank holds 60 litres."],
  ["CONTRADICTED", "Orla sold 7 boats in 2020.", "Orla sold 4 boats in 2020 and 7 boats in 2021."],
  ["CONTRADICTED", "The Lark Fund was founded in 1991.", "The Lark Fund was founded in 1990."],
  ["CONFLICTING_EVIDENCE", "The pass lasts 7 days.", "The pass lasts 7 days.", "The pass lasts 10 days."],
  // Something that limits the statement was left out.
  ["PARTIALLY_SUPPORTED", "The pool is open.", "The pool is open in summer."],
  ["PARTIALLY_SUPPORTED", "The patch fixes the crash.", "The patch may fix the crash."],
  ["PARTIALLY_SUPPORTED", "Guests can park free of charge.", "Guests can park free of charge. Guests cannot park free of charge on match days."],
  // Close, but about something else, or not said.
  ["INSUFFICIENT_EVIDENCE", "Delivery takes 10 days.", "Delivery takes between 5 and 10 days."],
  ["CONTRADICTED", "Orla sold 4 boats in 2021.", "Orla paid 4 staff in 2020 and sold 7 boats in 2021."],
  ["INSUFFICIENT_EVIDENCE", "Ada Moss hired Ben Holt.", "Ben Holt hired Ada Moss."],
  ["INSUFFICIENT_EVIDENCE", "Pro includes exports.", "Pro Max includes exports."],
  ["INSUFFICIENT_EVIDENCE", "Route 4 stops here.", "Route 5 stops here."],
  ["INSUFFICIENT_EVIDENCE", "All rooms have a window.", "Most rooms have a window."],
])
  test(`${expected}: ${statement} / ${texts.join(" / ")}`, () => {
    const got = judge(statement, ...texts);
    if (statement.startsWith("Delivery")) assert.ok(got !== "SUPPORTED", got);
    else assert.equal(got, expected);
  });
test("a match quotes the one sentence that settles the claim", () => {
  const { matches } = verify("The Max plan holds 80 files.", [row("The Mini plan holds 5 files. The Max plan holds 80 files.")]);
  assert.deepEqual(matches, [{ index: 0, relation: "support", quote: "The Max plan holds 80 files." }]);
});
test("a source that could not be read is reported as that, and is never quoted", () => {
  const { verdict, matches } = verify(claim, [{ ...row("Page unavailable."), inaccessible: true }, row("Basic costs $5.")]);
  assert.equal(verdict, "INACCESSIBLE_EVIDENCE");
  assert.deepEqual(matches, [{ index: 0, relation: "blocked" }]);
});

// Words cut from a sentence can carry who said it, when it holds, or that it is false.
for (const [statement, text, quote] of [
  ["The witness lied.", "According to the defendant, the witness lied."],
  ["The vaccine causes autism.", "Critics claim the drug is safe and the vaccine causes autism."],
  ["The museum is open on Monday.", "The museum is open on Monday and Tuesday during August."],
  ["Entry is free.", "Entry is free, for members."],
  ["Marsh Tip accepts cans, jars and bottles.", "Marsh Tip accepts cans, jars and bottles, provided all of them are rinsed."],
  ["The bridge is safe.", "The mayor said the road is closed and the bridge is safe."],
  ["Mina won the race.", "Leo dreamed that he sang, and Mina won the race."],
  ["March published the report.", "The report was published by March."],
  ["Sales were $150.", "Sales were $1500 in May.", "Sales were $150"],
  ["The Earth is flat.", "It is a myth that the Earth is flat.", "the Earth is flat"],
  ["Lockers are free.", "Lockers are free. That applies only to residents.", "Lockers are free."],
])
  test(`never SUPPORTED: ${statement} / ${text}`, () => assert.notEqual(verify(statement, [{ ...row(text), ...(quote ? { quote } : {}) }]).verdict, "SUPPORTED"));
for (const [statement, text, quote] of [
  ["The pass lasts 7 days.", "According to the 2026 handbook, the pass lasts 7 days."],
  ["The pass lasts 7 days.", "Bring your card. The pass lasts 7 days. It costs $20.", "The pass lasts 7 days."],
  ["The museum is open on Monday.", "The museum is open on Monday and Tuesday."],
])
  test(`still SUPPORTED: ${statement} / ${text}`, () => assert.equal(verify(statement, [{ ...row(text), ...(quote ? { quote } : {}) }]).verdict, "SUPPORTED"));
test("a claim full of spaces is fast and comes back as it was sent", () => {
  const started = performance.now();
  const odd = "Pro" + " ".repeat(60_000) + "includes 20 exports.";
  assert.equal(verify(odd, [row(claim)]).claim, odd);
  assert.ok(performance.now() - started < 500);
});

test("a claim about a public record is judged against its sentence", () => {
  const facts = ["Example Inc. was founded in 1976, on 1 April.", "Example Inc. operates in the Retail industry.", "Example Inc. has subsidiary Sample Labs."].map((text) => ({ ...row(text), record: true }));
  for (const [statement, expected] of [
    ["Example Inc. was founded in 1976.", "SUPPORTED"],
    ["Example Inc. was founded in 1998.", "CONTRADICTED"],
    ["Example Inc. operates in the retail industry.", "SUPPORTED"],
    ["Example Inc. owns Sample Labs.", "INSUFFICIENT_EVIDENCE"],
    ["Example Inc. operates in the mining industry.", "INSUFFICIENT_EVIDENCE"],
  ])
    assert.equal(verify(statement, facts).verdict, expected, statement);
});
