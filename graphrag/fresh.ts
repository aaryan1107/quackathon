// New synthetic cases authored after the implementation. These are not independent labels.
// Each string in pages represents a separate page. The first N pages support a positive path.
import { resolveGraph } from "./graph.js";
type Case = [string, string[], string | null, number?];
const cases: Case[] = [
  [
    "Where is the publisher of Glass Stars headquartered?",
    [
      "Silver Press published Glass Stars.",
      "Silver Press is headquartered in Bergen.",
      "Gold Press is based in Oslo.",
    ],
    "Bergen",
    2,
  ],
  [
    "Who owns the employer of Arun Das?",
    ["Arun Das works for Delta Trains.", "Meridian Group owns Delta Trains.", "Aruna Das works for Arc."],
    "Meridian Group",
    2,
  ],
  [
    "What does the firm established by Lia Moss produce?",
    ["Elm Goods was established by Lia Moss.", "Elm Goods makes glass beads.", "Elm Labs produces dyes."],
    "glass beads",
    2,
  ],
  [
    "Who does the author of Night River work for?",
    ["Night River was written by Alia Rosa.", "Alia Rosa works for Coast Museum."],
    "Coast Museum",
    2,
  ],
  [
    "Who founded the publisher of Stone Path?",
    ["Stone Path was published by Dry Ink.", "Oren Flint established Dry Ink."],
    "Oren Flint",
    2,
  ],
  [
    "Where is the company founded by Ren Kim based?",
    ["Ren Kim founded Lunar Lab.", "Lunar Lab is based in Seoul."],
    "Seoul",
    2,
  ],
  [
    "Who owns the publisher of Wind Watch?",
    ["Sage published Wind Watch.", "Sage is owned by Arbor House."],
    "Arbor House",
    2,
  ],
  [
    "What is the capital of the country containing Porto?",
    ["Porto is located in Portugal.", "Lisbon is the capital of Portugal."],
    "Lisbon",
    2,
  ],
  [
    "Where is the employer of the author of Cold Dawn based?",
    ["Sun Li wrote Cold Dawn.", "Sun Li works for Lark University.", "Lark University is based in Kyoto."],
    "Kyoto",
    3,
  ],
  [
    "Who owns the company founded by the author of Lunar Lake?",
    ["Vijay Rao authored Lunar Lake.", "Vijay Rao founded Atlas Maps.", "Atlas Maps is owned by Stone Group."],
    "Stone Group",
    3,
  ],
  [
    "What is the capital of the country containing the city where Argent is headquartered?",
    ["Argent is based in Lyon.", "Lyon is in France.", "France has Paris as its capital."],
    "Paris",
    3,
  ],
  [
    "In which city is the publisher of Sea Salt based?",
    ["Fir Books published Sea Salt.", "Fir Books is based in Nantes."],
    "Nantes",
    2,
  ],
  [
    "What products are made by the company that Kai set up?",
    ["Kai founded Joy Textiles.", "Joy Textiles manufactures scarves."],
    "scarves",
    2,
  ],
  [
    "Who owns the company founded by Paul Reed?",
    ["Paul Reed founded Drift.", "Drift East is owned by Sun Holdings."],
    null,
  ],
  ["Who does the author of Orion work for?", ["Lia Greene wrote Orion.", "Lia Green works for City Bank."], null],
  [
    "Where is the employer of Yan Lu based?",
    ["Yan Lu works for Key Co.", "Key Co is based in Lima.", "Key Co is headquartered in Quito."],
    null,
  ],
  [
    "What does the firm founded by Eva Ross make?",
    ["Eva Ross founded Ivy Inc.", "Ivy Inc does not make films."],
    null,
  ],
  ["Who owns the publisher of Twin Fox?", ["Wave publishes Twin Fox.", "Ray owns Rose."], null],
  [
    "Where is the publisher of Dawn based?",
    ["Ocean Press published Dawn.", "Ocean Press was formerly based in Ghent."],
    null,
  ],
  ["Who founded the employer of Ben Day?", ["Ben Day works for Ten.", "Ten founded Ben Day."], null],
  [
    "What is the capital of the country containing Milan?",
    ["Milan is in Italy.", "Italy is the capital of Rome."],
    null,
  ],
  [
    "Where is the employer of the author of Red Bird based?",
    ["Otto wrote Red Bird.", "Omega is based in Lima."],
    null,
  ],
  [
    "Which country is the city where the company founded by Lani Cho is based in?",
    ["Lani Cho established Vox.", "Vox is based in Delft.", "Delft is not in Belgium."],
    null,
  ],
  [
    "Who owns the company founded by Ray Cole?",
    ["Ray Cole founded West.", "Ray Cole founded East.", "North owns West."],
    null,
  ],
];
for (const adaptive of [false, true]) {
  let right = 0,
    open = 0,
    wrong = 0,
    cited = 0,
    lookups = 0,
    positive = 0;
  const misses: number[] = [];
  for (const [index, [question, texts, answer, hops]] of cases.entries()) {
    const pages = texts.map((text, i) => ({ source: String(i), text }));
    const r = await resolveGraph(question, adaptive ? pages.slice(0, 1) : pages.slice().reverse(), {
      maxLookups: adaptive ? 2 : 0,
      retrieve: async ({ entity }) => pages.slice(1).filter((p) => p.text.includes(entity)),
    });
    lookups += r.lookups;
    if (answer !== null) positive++;
    if (r.answer === answer && answer !== null) {
      right++;
      if (r.path.length === hops && r.path.every((e, i) => e.source === String(i) && e.quote === texts[i]))
        cited++;
    } else if (answer === null && r.answer === null) open++;
    else {
      misses.push(index + 1);
      if (r.answer !== null) wrong++;
    }
  }
  console.log({
    adaptive,
    positive,
    right,
    cited,
    negative: cases.length - positive,
    open,
    wrong,
    lookups,
    misses,
  });
  if (wrong || right !== cited) process.exitCode = 1;
}
