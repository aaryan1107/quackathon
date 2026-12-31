// Compares main's result with one whose conditions were picked by a model, on ConditionalQA training pages.
// Real pipeline; only the choice of conditions differs. Tune the limits on check, then run held once.
//   node --import tsx bench/real/conditions-score.ts check|held SCORES.json|main|marked LEAST MOST [LEAST MOST ...]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "../../server/evidence.js";
import { countTokens } from "../../server/slices.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-cq-"));
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = "off";
const { research } = await import("../../server/research.js");
const json = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const [part, source, ...limits] = process.argv.slice(2);
const rows: any[] = json(`../../.cache/tune/cq-${part}.json`);
const docs = new Map<string, any>(json("../../.cache/agent/ConditionalQA/v1_0/documents.json").map((d: any) => [d.url, d]));
const marked = new Map<string, any>(json("../../.cache/agent/ConditionalQA/v1_0/train.json").map((q: any) => [q.id, q]));
const scores: number[][] | null = source === "main" || source === "marked" ? null : JSON.parse(readFileSync(source, "utf8"));
const plain = (s: string) => s.replace(/<[^>]+>/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

let pick: ((i: number) => number) | null = null;
let least = 0, most = 0;
const rank = Pool.prototype.rank;
Pool.prototype.rank = function (this: Pool, similarity) {
  const ranking = rank.call(this, similarity);
  if (pick) for (const r of ranking.questions.values()) {
    // SECTIONS=n lets the model pick only inside the n sections main ranks highest.
    const first = [...r.candidates, ...r.near, ...r.qualifiers].map((u) => u.slice);
    const near = new Set([...new Set(first)].slice(0, Number(process.env.SECTIONS ?? 999)));
    const best = this.units.map((unit, i) => ({ unit, s: pick!(i) })).filter((x) => x.s >= least && (!process.env.SECTIONS || near.has(x.unit.slice)) && !r.candidates.slice(0, 2).includes(x.unit)).sort((a, b) => b.s - a.s).slice(0, most).map((x) => x.unit);
    // KEEP=1 adds the model's picks after main's own exceptions and conditions, and keeps its unconfirmed passages.
    if (process.env.KEEP) {
      r.conditions = [...new Set([...best, ...r.conditions])].filter((u) => !r.qualifiers.includes(u));
      r.near = r.near.filter((u) => !best.includes(u));
      continue;
    }
    r.qualifiers = [];
    r.conditions = best;
    // NEAR=n keeps only n of main's unconfirmed passages once the model has picked, to save tokens.
    r.near = r.near.filter((u) => !best.includes(u)).slice(0, best.length ? Number(process.env.NEAR ?? 3) : 3);
  }
  return ranking;
};
async function run(label: string) {
  const each: Array<[boolean, number]> = [];
  const t = { conditions: 0, of: 0, sets: 0, ofSets: 0, evidence: 0, answerable: 0, tokens: 0, open: 0, unanswerable: 0 };
  for (const [n, row] of rows.entries()) {
    const [q, doc] = [marked.get(row.id), docs.get(row.url)];
    const gold = new Set<number>(row.conditions.flatMap((c: any) => c.units));
    if (source !== "main") pick = scores ? (i) => scores[n][i] : (i) => (gold.has(i) ? 1 : -1);
    const map: any = await research({ project: q.id, query: q.question, questions: [q.question], inputs: [{ kind: "html", url: q.url, title: doc.title, content: doc.contents.join("\n") }], budget: { maxCalls: 0 } } as any);
    const parts: string[] = map.evidence.flatMap((e: any) => [e.before, e.quote, e.after].filter(Boolean).map(plain));
    const shown = (html: string) => { const g = plain(html); return parts.some((p) => p.includes(g) || (p.length >= 25 && g.includes(p))); };
    t.tokens += countTokens(JSON.stringify(map));
    if (q.not_answerable) { t.unanswerable++; t.open += +(map.status !== "found"); continue; }
    t.answerable++;
    t.evidence += +q.evidences.some(shown);
    const wanted = [...new Set<string>(q.answers.flatMap((a: any) => a[1]))];
    t.of += wanted.length; t.conditions += wanted.filter(shown).length;
    if (wanted.length) { t.ofSets++; t.sets += +wanted.every(shown); }
    each.push([q.evidences.some(shown), wanted.filter(shown).length]);
  }
  console.log(`${label}: conditions ${t.conditions}/${t.of}, every condition ${t.sets}/${t.ofSets}, evidence ${t.evidence}/${t.answerable}, left open ${t.open}/${t.unanswerable}, ${Math.round(t.tokens / rows.length)} tokens`);
  if (process.env.EACH) writeFileSync(process.env.EACH, JSON.stringify(each));
}
if (source === "main") await run("main");
else for (let i = 0; i < limits.length; i += 2) { [least, most] = [Number(limits[i]), Number(limits[i + 1])]; await run(`${source === "marked" ? "perfect picks" : "model"}, at least ${least}, at most ${most}`); }
