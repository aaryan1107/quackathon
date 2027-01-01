// Additional synthetic prose cases after freezing 63ba9ed. No changes to the resolver based on these scores.
import { localLookup, resolveGraph } from "./graph.js";
const checks: [string, string | null, string[]][] = [
  [
    "Who owns the employer of Noor Ali?",
    "Beacon Trust",
    [
      "The gallery reopened. Noor Ali works for River Gallery.",
      "Beacon Trust owns River Gallery. The collection is on tour.",
      "Noor Ali founded East Bank.",
    ],
  ],
  [
    "Where is the company established by Ira Holt headquartered?",
    "Bristol",
    [
      "In other news, sales grew. North Loom was established by Ira Holt.",
      "North Loom is headquartered in Bristol. It has six staff.",
    ],
  ],
  [
    "What does the company founded by Nia Park make?",
    "bicycles",
    [
      "Nia Park founded Oak Trail. Tia Park founded Oak Tree.",
      "Oak Tree manufactures bells.",
      "Oak Trail produces bicycles.",
    ],
  ],
  [
    "Who is the owner of the business started by Jon Sims?",
    "Axel Wood",
    ["Jon Sims founded Cove.", "Axel Wood owns Cove."],
  ],
  [
    "What is the capital of the country containing the city where North Jet is based?",
    "Oslo",
    ["North Jet is based in Bergen.", "Bergen is in Norway.", "Norway has Oslo as its capital."],
  ],
  [
    "Who founded the employer of the author of Grey Skies?",
    "June Hill",
    ["Pat Snow wrote Grey Skies.", "Pat Snow works for Sky Radio.", "June Hill founded Sky Radio."],
  ],
  ["Who owns the employer of Mal Tran?", null, ["Mal Tran works for Loop.", "Frost owns Loop East."]],
  [
    "Who owns the employer of Sami Kim?",
    null,
    ["Sami Kim works for Amber.", "Ruby owns Amber.", "Opal owns Amber."],
  ],
  ["Who founded the company founded by Ivo Bell?", null, ["Ivo Bell founded Bright.", "Tai Hill founded Bright."]],
  [
    "What does the company founded by Hal Gene produce?",
    null,
    ["Hal Gene established Iron Way.", "Iron Way produces screws only if requested."],
  ],
  [
    "Where is the publisher of Blue Days based?",
    null,
    ["Chill published Blue Days.", "Chill is based in Denver.", "Chill is not based in Denver."],
  ],
  [
    "Where is the employer of the author of Star Fish based?",
    null,
    ["Len Day authored Star Fish.", "Sea Press is headquartered in Rome.", "Tim Day works for Sea Press."],
  ],
];
let correct = 0,
  falseAnswers = 0,
  refused = 0;
const missed: number[] = [];
for (const [i, [question, answer, texts]] of checks.entries()) {
  const pages = texts.map((text, n) => ({ text, source: String(n) }));
  const r = await resolveGraph(question, pages.slice(0, 1), {
    maxLookups: 2,
    retrieve: localLookup(pages.slice(1)),
  });
  if (r.answer === null && answer === null) refused++;
  else if (
    r.answer === answer &&
    r.path.length >= 2 &&
    r.path.every((e) => texts[Number(e.source)].includes(e.quote))
  )
    correct++;
  else {
    missed.push(i + 1);
    if (r.answer !== null) falseAnswers++;
  }
}
console.log({ correct, refused, falseAnswers, missed });
if (falseAnswers || refused !== 6 || correct < 4) process.exitCode = 1;
