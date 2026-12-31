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
