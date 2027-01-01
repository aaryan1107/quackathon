import test from "node:test";
import assert from "node:assert/strict";
import { verify } from "../server/verdict.js";

const pairs = [
  ["Visitors must sign in.", "Visitors are required to sign in."],
  ["Members are permitted to park here.", "Members are allowed to park here."],
  ["Support is available at no cost.", "Support is available free of charge."],
  ["Team includes at most 20 seats.", "Team includes no more than 20 seats."],
  ["The fee is $90 per year.", "The fee is $90 per annum."],
];
for (const [a,b] of pairs) test(a, () => {
  for (const [claim,text] of [[a,b],[b,a]]) {
    const result = verify(claim, [{ text, source: "policy" }]);
    assert.equal(result.verdict, "SUPPORTED");
    assert.ok(JSON.stringify(result).includes(text));
  }
});
for (const [claim,text] of [
  ["Visitors must sign in.", "Visitors are not required to sign in."],
  ["Visitors must sign in.", "Visitors are required to sign in only on weekdays."],
  ["Visitors must sign in.", "Visitors must sign in?"],
  ["Visitors must sign in.", "Visitors might be required to sign in."],
  ["The change is 5%.", "The change is -5%."],
  ["The limit is 10.", "The limit is <10."],
  ["Team includes at most 20 seats.", "Team includes more than 20 seats."],
  ["The fee is $90 per year.", "The fee is €90 per annum."],
  ["Ari must notify Bo.", "Bo is required to notify Ari."],
  ["Parking is free of charge.", "Parking is at no cost for members."],
]) test(text, () => assert.notEqual(verify(claim,[{text,source:"policy"}]).verdict,"SUPPORTED"));

test("an explicit exemption conflicts with a requirement", () => {
  assert.equal(verify("Visitors must sign in.", [
    {source:"guide",text:"Visitors are required to sign in."},
    {source:"notice",text:"Visitors are not required to sign in."},
  ]).verdict,"CONFLICTING_EVIDENCE");
});

// A sentence with two statements is not turned round: the moved words would end up beside the wrong name.
for (const [claim, text] of [
  ["Tom stayed in D.C. Ann left.", "In D.C. Ann left and Tom stayed."],
  ["Cy beat Bo in D.C. Ann beat Tom.", "In D.C. Ann beat Tom, and Cy beat Bo."],
  ["From Oslo the A5 goes to Bergen, the A6 goes from Molde.", "From Molde, from Oslo the A5 goes to Bergen, the A6 goes."],
  ["With Ann Reed in Bergen, with Tom Hale in Oslo.", "In Bergen, with Tom Hale in Oslo with Ann Reed."],
]) test(claim, () => assert.notEqual(verify(claim, [{ text, source: "policy" }]).verdict, "SUPPORTED"));
test("a phrase at the front of one statement may still stand at its end", () => {
  for (const text of ["On public holidays the office is closed.", "On public holidays, the office is closed."])
    assert.equal(verify("The office is closed on public holidays.", [{ text, source: "policy" }]).verdict, "SUPPORTED");
});

// Off unless QUACK_REWORDED=on. The same words in the same order, with other small words, another spelling or the date elsewhere.
for (const [claim, text] of [
  ["The centre was founded in 1973 and was recognised by the board.", "The center was founded in 1973, and was recognized by the board."],
  ["In 1997 the bakery burned down.", "The bakery burned down in 1997."],
  ["The ferry sank on 12 May 1904 near Ostrava.", "The ferry sank on May 12, 1904 near Ostrava."],
]) test(claim, () => {
  process.env.QUACK_REWORDED = "on";
  assert.equal(verify(claim, [{ text, source: "policy" }]).verdict, "SUPPORTED");
  delete process.env.QUACK_REWORDED;
});
for (const [claim, text] of [
  ["Ann Reed was visited by Tom Hale in Oslo.", "Ann Reed was visited with Tom Hale in Oslo."],
  ["Tom Hale visited Ann Reed in Oslo.", "Ann Reed visited Tom Hale in Oslo."],
  ["Hale manages the Oslo ferry office.", "Hale managed the Oslo ferry office."],
  ["The plan covers dogs and cats at home.", "The plan covers dogs or cats at home."],
  ["Oslo beat Bergen 3-2 at home.", "Oslo beat Bergen 2-3 at home."],
  ["The link carries 5 MB each second.", "The link carries 5 Mb each second."],
  ["The office fee rose 5% last year.", "The office fee rose 5 last year."],
  ["The office opened by 1990 in Oslo.", "The office opened in 1990 in Oslo."],
  ["He left the club he joined in 1990.", "In 1990 he left the club that he joined."],
  ["The key is in the red box.", "The key is on the red box."],
  ["The board who approved the plans resigned.", "The board approved the plans and resigned."],
  ["The dam was built and opened in 1984.", "The dam was being built and opened in 1984."],
  ["Oslo is the capital of Norway.", "Is Oslo the capital of Norway"],
  ["Japan is home to the Shozen dam.", "Niigata Prefecture, Japan is home to the Shozen dam."],
]) test(`${claim} / ${text}`, () => {
  for (const on of ["on", "off"]) {
    process.env.QUACK_REWORDED = on;
    assert.notEqual(verify(claim, [{ text, source: "policy" }]).verdict, "SUPPORTED");
  }
  delete process.env.QUACK_REWORDED;
});
