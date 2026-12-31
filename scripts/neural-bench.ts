import { pairHealth, scorePairs } from "../server/neural.js";

// Synthetic development smoke checks. The first text is the positive example.
const examples = {
  rank: { query: "Which city is the capital of France?", texts: ["Paris is the capital of France.", "Orchids thrive in humid forests."] },
  verify: { query: "The cat is sleeping.", texts: ["A cat is asleep on the rug.", "The cat is awake and running.", "A bird sang outside."] },
};
for (const task of ["rank", "verify"] as const) {
  const { query, texts } = examples[task];
  for (const run of ["cold", "warm"]) {
    const start = performance.now();
    let tokens = 0;
    const scores = await scorePairs(task, query, texts, AbortSignal.timeout(30000), n => tokens += n);
    console.log(JSON.stringify({
      task, model: pairHealth()[task].model, run, ms: Math.round(performance.now() - start),
      tokens, scores, ordered: scores.slice(1).every(s => s < scores[0]),
    }));
  }
}
