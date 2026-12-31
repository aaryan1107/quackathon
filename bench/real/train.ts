// Trains the passage ranker, and the doubt about weak candidates, on the "train" parts and writes server/weights.json. Takes under a minute on one core.
// It never opens the sealed parts.
//   node --import tsx bench/real/train.ts [wiki,slack] [--dry]
import { readFileSync, writeFileSync } from "node:fs";
import { Pool } from "../../server/evidence.js";
import { FEATURES } from "../../server/learned.js";
import { fromUpload } from "../../server/sources.js";

const sets = (process.argv[2]?.startsWith("--") ? undefined : process.argv[2])?.split(",") ?? ["wiki", "slack"];
const plain = (s: string) => s.toLowerCase().replace(/[|*`#>_]/g, " ").replace(/\s+/g, " ").trim();
type Row = { x: number[]; right: boolean; strong: boolean };
type Sample = { rows: Row[]; weight: number; answerable: boolean };

function load(set: string, part: string): Sample[] {
  const pages = JSON.parse(readFileSync(new URL(`../../.cache/tune/${set}-${part}.json`, import.meta.url), "utf8"));
  const samples: Sample[] = [];
  for (const [i, a] of pages.entries()) {
    const asked = a.qs;
    const doc = fromUpload({ kind: "markdown", url: `https://pages.example/${i}`, title: a.title, content: a.content, tool: "bench" });
    const pool = new Pool([doc], { query: a.title, questions: asked.map((q: any, n: number) => ({ id: `q${n}`, text: q.q })), version: null, publishedAfter: null });
    pool.observe = (question, seen) => {
      const q = asked[Number(question.id.slice(1))];
      const passage = q.answers.length ? plain(a.paras[q.para]) : "";
      const rows = seen.map(({ unit, features, strong }) => {
        const text = plain(unit.text);
        return { x: features, strong: strong && !unit.columns, right: passage.includes(text) && q.answers.some((s: string) => text.includes(plain(s))) };
      });
      samples.push({ rows, weight: 1, answerable: rows.some((r) => r.right) });
    };
    pool.rank();
  }
  const answerable = samples.filter((s) => s.answerable).length;
  return samples.map((s) => ({ ...s, weight: 1 / answerable })); // each dataset counts the same
}

/** Softmax over the passages of one page: raise the share that goes to those holding the answer. */
function train(samples: Sample[], steps = 400, rate = 0.1, decay = 0.0005): number[] {
  const n = FEATURES.length;
  const [w, m, v] = [new Array(n).fill(0), new Array(n).fill(0), new Array(n).fill(0)];
  for (let step = 1; step <= steps; step++) {
    const g = w.map((x) => 2 * decay * x);
    for (const { rows, weight } of samples) {
      const s = rows.map((r) => r.x.reduce((t, x, i) => t + x * w[i], 0));
      const top = s.reduce((a, b) => Math.max(a, b), -Infinity);
      const e = s.map((x) => Math.exp(x - top));
      const all = e.reduce((a, b) => a + b, 0);
      const right = e.reduce((a, b, i) => a + (rows[i].right ? b : 0), 0);
      rows.forEach((r, k) => {
        const d = weight * (e[k] / all - (r.right ? e[k] / right : 0));
        for (let i = 0; i < n; i++) g[i] += d * r.x[i];
      });
    }
    for (let i = 0; i < n; i++) {
      m[i] = 0.9 * m[i] + 0.1 * g[i];
      v[i] = 0.999 * v[i] + 0.001 * g[i] * g[i];
      w[i] -= (rate * (m[i] / (1 - 0.9 ** step))) / (Math.sqrt(v[i] / (1 - 0.999 ** step)) + 1e-8);
    }
  }
  return w;
}
/** Logistic regression over the candidates the rules let through: does this one hold the answer? */
function trainDoubt(datasets: Sample[][], steps = 6000, rate = 0.5, decay = 0.002) {
  const rows = datasets.flatMap((samples) => {
    const list = samples.flatMap((s) => s.rows.filter((r) => r.strong));
    return list.map((r) => ({ x: [...r.x, 1], y: +r.right, weight: 1 / list.length }));
  });
  const w = new Array(FEATURES.length + 1).fill(0);
  for (let step = 0; step < steps; step++) {
    const g = w.map((x, i) => (i < FEATURES.length ? 2 * decay * x : 0));
    for (const { x, y, weight } of rows) {
      const d = weight * (1 / (1 + Math.exp(-x.reduce((t, v, i) => t + v * w[i], 0))) - y);
      for (let i = 0; i < w.length; i++) g[i] += d * x[i];
    }
    for (let i = 0; i < w.length; i++) w[i] -= rate * g[i];
  }
  return w.map((x) => Number(x.toFixed(3)));
}
const within = (samples: Sample[], w: number[], k: number) =>
  samples.filter(({ rows }) => rows.map((r) => ({ ...r, s: r.x.reduce((t, x, i) => t + x * w[i], 0) })).sort((a, b) => b.s - a.s).slice(0, k).some((r) => r.right)).length;

const before = FEATURES.map((f) => +(f === "relative")); // the word ranking used until now
const training = sets.map((s) => load(s, "train"));
const weights = train(training.flat().filter((s) => s.answerable)).map((x) => Number(x.toFixed(3)));
for (const part of ["train", "check"])
  for (const set of sets) {
    const samples = load(set, part).filter((s) => s.answerable);
    const row = (w: number[]) => [1, 3, 5].map((k) => `${Math.round((100 * within(samples, w, k)) / samples.length)}%`).join(" / ");
    console.log(`${set} ${part}: answer first / in the top 3 / in the top 5. Before ${row(before)}. Trained ${row(weights)}. (${samples.length} questions)`);
  }
console.log("rank:", FEATURES.map((f, i) => `${f} ${weights[i]}`).join(", "));
const doubt = trainDoubt(training);
console.log("sure:", [...FEATURES, "bias"].map((f, i) => `${f} ${doubt[i]}`).join(", "));
// 0.2 was chosen on the train part: it removes 29% of the false candidates there and 14% of the right ones.
const doubtFrom = Math.min(...training.flat().map((s) => s.rows.length));
const file = { trainedOn: sets.map((s) => `${s} train`), features: FEATURES, rank: weights, sure: doubt.slice(0, -1), sureBias: doubt.at(-1), doubtBelow: 0.2, doubtFrom };
if (!process.argv.includes("--dry")) writeFileSync(new URL("../../server/weights.json", import.meta.url), JSON.stringify(file, null, 2) + "\n");
