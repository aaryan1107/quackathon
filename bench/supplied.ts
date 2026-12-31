// Which passage comes first when the caller supplies them? SQuAD 2.0 development articles, one right paragraph among eight.
//   node --import tsx bench/supplied.ts [--neural]   (reads QUACK_REAL, default .cache/real/development.json)
import { readFileSync } from "node:fs";
import { fuse, likeness, linear, order } from "../server/planning.js";
import { rankSupplied } from "../server/supplied.js";
import { scorePairs } from "../server/neural.js";

const neural = process.argv.includes("--neural");
const articles = JSON.parse(readFileSync(process.env.QUACK_REAL ?? ".cache/real/development.json", "utf8"));
const signal = AbortSignal.timeout(1_800_000);
const first: Record<string, number> = {}, open: Record<string, number> = {}, wrong: Record<string, number> = {};
let answerable = 0, unanswerable = 0;
const add = (o: Record<string, number>, k: string, hit: boolean) => (o[k] = (o[k] ?? 0) + +hit);

async function main() {
  for (const a of articles)
    for (const [n, q] of a.qs.entries()) {
      const others = a.paras.map((_: string, i: number) => i).filter((i: number) => i !== q.para);
      const picks = others.filter((_: number, i: number) => i % Math.max(1, Math.floor(others.length / 7)) === 0).slice(0, 7);
      const at = n % (picks.length + 1);
      picks.splice(at, 0, q.para);
      const texts: string[] = picks.map((i: number) => a.paras[i].slice(0, 2000));
      const rows = texts.map((text, i) => ({ text, source: `https://articles.example/${i}` }));
      const words = linear(q.q, texts);
      const lists: Record<string, number[]> = { "words, before": words };
      const pool = rankSupplied([q.q], rows)[0];
      const full = (p: typeof pool, rest: number[]) => [...new Set([...p.candidates, ...p.near, ...rest])];
      lists["words, now"] = full(pool, words);
      const gaps: Record<string, boolean> = { "words, now": !pool.candidates.length };
      if (neural) {
        const near = await likeness(q.q, texts, signal, () => {});
        const meaning = order(near);
        lists["meaning alone"] = meaning;
        lists["fused, before"] = fuse(words, meaning);
        const both = rankSupplied([q.q], rows, [near])[0];
        lists["words and meaning"] = full(both, meaning);
        gaps["words and meaning"] = !both.candidates.length;
        const pairs = async (list: number[]) => order(await scorePairs("rank", q.q, list.map((i) => texts[i]), signal, () => {})).map((i) => list[i]);
        lists["fused then reranked, before"] = await pairs(lists["fused, before"]);
      }
      if (q.answers.length) {
        answerable++;
        for (const [k, l] of Object.entries(lists)) add(first, k, l[0] === at);
        for (const [k, g] of Object.entries(gaps)) add(wrong, k, g);
      } else {
        unanswerable++;
        for (const [k, g] of Object.entries(gaps)) add(open, k, g);
      }
    }
  console.log(`${answerable} answerable, ${unanswerable} unanswerable`);
  for (const [k, v] of Object.entries(first)) console.log(`right passage first  ${k.padEnd(30)} ${v}/${answerable}`);
  for (const k of Object.keys(open)) console.log(`left open: unanswerable ${open[k]}/${unanswerable}, answerable by mistake ${wrong[k]}/${answerable}  ${k}`);
}
main();
