import { rankSupplied } from "../server/supplied.js";
import test from "node:test";
import assert from "node:assert/strict";
import { adaptive } from "../server/adaptive.js";

for (const [query,wrong,right] of [
  ["How much does a visitor pay at Lake park?", "How much does a visitor pay at Lake park?", "Lake park charges visitors $16."],
  ["How many litres can the Aqua tank hold?", "The Aqua tank pumps 30 litres per minute.", "The Aqua tank holds 85 litres."],
  ["When did Cedar school open?", "Cedar West school opened in 2015.", "Cedar school opened in 2017."],
  ["How long does Elm retain backups?", "Elm creates backups every 30 minutes.", "Elm keeps backups for 20 days."],
]) test(query, async () => {
  const evidence = [wrong,right].map((text,i) => ({source:"doc"+i,text}));
  const result = await adaptive("search",{query,evidence});
  assert.equal(result.evidence[0].text,right);
  const absent = await adaptive("search",{query,evidence:evidence.slice(0,1)});
  assert.deepEqual(absent.questions[0].candidates, []);
});

for (const [query,wrong,right] of [
  ["When does Birch cafe close?", "Birch cafe opens at 07:00.", "Birch cafe shuts at 18:30."],
  ["Who manages Oak gardens?", "Oak gardens are open to visitors.", "Oak gardens are managed by city staff."],
]) test(query, async () => {
  const evidence = [wrong,right].map((text,i) => ({source:"doc"+i,text}));
  const r = await adaptive("search",{query,evidence});
  assert.equal(r.evidence[0].text,right);
  assert.deepEqual(r.questions[0].candidates,[0]);
});

test("an unnamed price clue is worth reading, never proof of the named service", async () => {
  const r = await adaptive("search",{query:"How much does it cost to join the Vale choir?",evidence:[
    {source:"a",text:"The Vale choir practises in May."},
    {source:"b",text:"Membership costs £35 annually."},
  ]});
  assert.equal(r.evidence[0].source,"b");
  assert.deepEqual(r.questions[0].candidates,[]);
  assert.ok(r.gaps.length);
});

test("similarity alone cannot transfer a date between two sites with a shared name", () => {
  const [r] = rankSupplied(["When did Cedar harbour open?"], [
    {source:"a",text:"Cedar airport opened in 1998."},
    {source:"b",text:"Cedar harbour is on the coast."},
  ], [[0.92,0.85]]);
  assert.deepEqual(r.candidates,[]);
});
