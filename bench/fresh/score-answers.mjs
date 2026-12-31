// Grades saved answers by word overlap, with the same rule as bench/real/answers.ts.
//   node bench/fresh/score-answers.mjs FILE [FILE ...] [--set FILE]     FILE is a name in .cache/fresh1/answers
import { readFileSync } from "node:fs";

export const plain = (s) => String(s).toLowerCase().replace(/\b(a|an|the)\b/g, " ").replace(/[^\p{L}\p{N}. ]/gu, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
/** A model may type another kind of hyphen, quote mark or space than the page. That is not another quote. */
const typed = (s) => s.normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"');
export const text = (s) => s.toLowerCase().replace(/[|*`#>]/g, " ").replace(/\s+/g, " ").trim();
function overlap(a, b) {
  const x = plain(a).split(" "), rest = plain(b).split(" "), total = x.length + rest.length;
  let shared = 0;
  for (const t of x) { const i = rest.indexOf(t); if (i >= 0) shared++, rest.splice(i, 1); }
  return (2 * shared) / total;
}
const same = (given, g) => overlap(given, g) >= 0.5 || (plain(given) && (plain(given).includes(plain(g)) || plain(g).includes(plain(given))));
const mean = (l) => Math.round(l.reduce((a, b) => a + b, 0) / (l.length || 1));

/** right, wrong, refused (an answer was there), open (rightly refused), invented (nothing was there), failed */
export function grade(q, a) {
  if (!a || a.failed) return "failed";
  const said = a.status === "answered" && plain(a.answer);
  if (!q.answers.length) return said ? "invented" : "open";
  return !said ? "refused" : q.answers.some((g) => same(a.answer, g)) ? "right" : "wrong";
}
if (import.meta.main) {
const args = process.argv.slice(2);
const at = args.indexOf("--set");
const set = at < 0 ? ".cache/fresh1/set.json" : args.splice(at, 2)[1];
const { docs } = JSON.parse(readFileSync(set, "utf8"));
for (const name of args) {
  const run = JSON.parse(readFileSync(`.cache/fresh1/answers/${name}.json`, "utf8"));
  console.log(`${run.model} from ${run.arm}${run.commit ? ` at ${run.commit}` : ""}`);
  for (const kind of ["", ...new Set(docs.map((d) => d.kind))]) {
    const n = { right: 0, wrong: 0, refused: 0, open: 0, invented: 0, failed: 0 };
    let cited = 0, near = 0, answered = 0;
    const got = [];
    for (const d of docs) for (const q of d.qs) {
      if (kind && d.kind !== kind) continue;
      const a = run.answers[q.id], g = grade(q, a);
      n[g]++;
      if (g === "failed") continue;
      got.push(a);
      if (["right", "wrong", "invented"].includes(g)) answered++, (cited += +(!!a.quote && text(d.content).includes(text(a.quote)))), (near += +(!!a.quote && text(typed(d.content)).includes(text(typed(a.quote)))));
    }
    console.log(`  [${kind || "all"}] right ${n.right}/${n.right + n.wrong + n.refused} · wrong ${n.wrong} · refused though stated ${n.refused} · answered though not stated ${n.invented}/${n.invented + n.open} · failed ${n.failed} · quote is in the source ${cited}/${answered} (${near} if hyphens and quote marks may differ) · prompt tokens ${mean(got.map((a) => a.promptTokens))} · output tokens ${mean(got.map((a) => a.outputTokens))} · seconds ${(mean(got.map((a) => a.ms)) / 1000).toFixed(1)}`);
  }
}
}
