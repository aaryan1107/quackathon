// Development controls only. All labels below are synthetic. No independent evaluation imports.
import { adaptive } from "../server/adaptive.js";
import { dense, linear, fuse, order, propose } from "../server/planning.js";
import { scorePairs } from "../server/neural.js";
import { operational } from "../server/corpus.js";
import { verify } from "../server/verdict.js";
import { countTokens } from "../server/slices.js";

const cases = [
  [
    "Which plan allows offline use?",
    "Offline access is available on Plus.",
    "Basic includes online access.",
    "Enterprise users get phone support.",
  ],
  ["Who founded Lark?", "Ada established Lark.", "Kai founded Kite.", "Lark is a music service."],
  [
    "When does the trial expire?",
    "The evaluation ends after seven days.",
    "Trial registration starts in January.",
    "A year has twelve months.",
  ],
  [
    "Can guests edit the archive?",
    "Guests cannot edit the archive.",
    "Members can edit the archive.",
    "Guests can edit their profiles.",
  ],
  [
    "How much is Premium?",
    "Premium costs $18 per month.",
    "Basic costs $5 per month.",
    "Premium supports multiple users.",
  ],
  [
    "Which documents can be downloaded?",
    "Only PDFs are available for download.",
    "All documents can be viewed.",
    "Your profile can be downloaded.",
  ],
];
const emit = (row: object) => console.log(JSON.stringify({ ...row, nodePeakKiB: process.resourceUsage().maxRSS }));
for (const arm of ["A", "B", "C", "D", "E"])
  for (const run of ["first", "repeat"]) {
    const start = performance.now();
    let correct = 0,
      tokens = 0,
      sources = 0;
    const signal = AbortSignal.timeout(90000);
    const meter = (_: string, n: number) => {
      tokens += n;
    };
    for (const [i, [query, ...docs]] of cases.entries()) {
      const target = docs[0];
      docs.push(...docs.splice(0, i % 3));
      sources += docs.reduce((sum, t) => sum + countTokens(t), 0);
      let list = linear(query, docs);
      if (arm === "E") {
        const result = await adaptive("search", {
          query,
          evidence: docs.map((text) => ({ source: "fixture", text })),
          neural: true,
        });
        if (result.trace.failures.length) throw Error(result.trace.failures.join());
        tokens += result.trace.modelTokens ?? 0;
        correct += Number(result.evidence[0].text === target);
        continue;
      }
      if (arm !== "A") {
        const semantic = await dense(query, docs, signal, meter);
        if (arm === "B") list = semantic;
        else {
          let question = query;
          if (arm === "D") {
            const context = await operational(query + " evidence retrieval");
            if (!context.length) throw Error("Import corpus first");
            const plan = await propose(
              query,
              context.map((r) => r.text),
              signal,
              meter,
            );
            question = plan.questions[0];
          }
          const scores = await scorePairs("rank", question, docs, signal, (n) => (tokens += n));
          list = fuse(list, semantic, order(scores));
        }
      }
      correct += Number(docs[list[0]] === target);
    }
    emit({
      arm,
      run,
      recallAt1: correct,
      total: cases.length,
      tokens,
      sources,
      ms: Math.round(performance.now() - start),
      calls: 0,
    });
  }
const claims = [
  ["Pro includes 20 exports.", "Pro includes 20 exports.", "SUPPORTED"],
  ["Pro includes 20 exports.", "Pro includes 20 exports unless suspended.", "PARTIALLY_SUPPORTED"],
  ["Pro includes 20 exports.", "Pro includes 10 exports.", "CONTRADICTED"],
  ["Pro includes 20 exports.", "Basic includes 20 exports.", "INSUFFICIENT_EVIDENCE"],
  ["Plan 1 includes downloads.", "Plan 2 includes downloads.", "INSUFFICIENT_EVIDENCE"],
  ["Lark was founded by Ada.", "Ada established Lark.", "SUPPORTED"],
];
const labels = claims.map(([a, b, want]) => ({ want, got: verify(a, [{ text: b, source: "fixture" }]).verdict }));
emit({ labels });
if (process.argv.includes("--live")) {
  process.env.QUACK_KNOWLEDGE_SCOPE = "trial-" + Date.now();
  for (const query of [
    "Who founded TerraPower?",
    "Who founded TerraPower?",
    "Who established TerraPower?",
    "Which companies did Bill Gates found?",
    "What industries are companies founded by Bill Gates in?",
  ]) {
    const result = await adaptive("integrated", {
      query,
      maxCalls: 1,
      neural: true,
      claims: query.startsWith("Who")
        ? ["TerraPower was founded by Bill Gates.", "TerraPower was founded in 1991."]
        : [],
    });
    emit({
      query,
      planner: result.planner,
      verdicts: result.verdicts.map((v) => v.verdict),
      evidence: result.evidence,
      gaps: result.gaps,
      trace: result.trace,
    });
  }
}
