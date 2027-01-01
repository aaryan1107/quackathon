// Scores the match between questions in other words. No network, no model.
//   node --import tsx bench/rewording/run.ts seen|sealed
//   node --import tsx bench/rewording/run.ts real <questions.jsonl>...   lines with "question", "answer" and "steps"
import { readFile } from "node:fs/promises";
import { readQuestion, sameQuestion } from "../../server/rewording.js";

interface Item {
  p: string;
  q: string;
  a: string;
  same: string[];
  diff: Array<[string, string | null]>;
}
const asked = (question: string) => ({ query: question, question });
const lines = async <T>(file: string | URL) => (await readFile(file, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
const words = (q: string) => new Set(q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

async function written(set: string) {
  const items = await lines<Item>(new URL(`./${set}.jsonl`, import.meta.url));
  const counts = { rewordings: 0, reused: 0, nearMisses: 0, falseMatches: 0 };
  for (const { p, q, same, diff } of items) {
    const match = (other: string) => sameQuestion(asked(q), asked(other), [{ text: p }]);
    for (const other of same) {
      counts.rewordings++;
      if (match(other)) counts.reused++;
      else console.log(`  searched again: ${q} | ${other}`);
    }
    for (const [other] of diff) {
      counts.nearMisses++;
      if (!match(other)) continue;
      counts.falseMatches++;
      console.log(`  FALSE MATCH: ${q} | ${other}`);
    }
  }
  console.log(JSON.stringify({ set, ...counts }));
}

/** The question with one thing changed: a number, a name, two names swapped, a qualifier, or what it asks. */
function changed(q: string, i: number, all: string[]): string[] {
  const list = q.split(" ");
  const names = list.flatMap((w, at) => (at && /^\p{Lu}[\p{L}]+[?,]?$/u.test(w) ? [at] : []));
  const put = (at: number, w: string) => list.map((old, j) => (j === at ? w : old)).join(" ");
  const out: string[] = [];
  list.forEach((w, at) => { if (/\d/.test(w)) out.push(put(at, w.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10)))); });
  const stranger = all[(i * 7919 + 1) % all.length].split(" ").slice(1).find((w) => /^\p{Lu}\p{L}{3,}$/u.test(w));
  for (const at of names) {
    if (stranger && !q.includes(stranger)) out.push(put(at, stranger));
    out.push(list.filter((_, j) => j !== at).join(" "));
  }
  if (names.length > 1 && list[names[0]] !== list[names.at(-1)!]) out.push(list.map((w, j) => (j === names[0] ? list[names.at(-1)!] : j === names.at(-1) ? list[names[0]] : w)).join(" "));
  const be = list.findIndex((w) => /^(?:is|was|were|are|did|the)$/i.test(w));
  if (be >= 0) for (const w of ["first", "last", "second", "not", "former"]) out.push([...list.slice(0, be + 1), w, ...list.slice(be + 1)].join(" "));
  for (const [from, to] of [["When", "Where"], ["Where", "When"], ["Who", "When"], ["born", "buried"], ["father", "mother"], ["largest", "smallest"], ["director", "producer"]])
    if (list.includes(from)) out.push(put(list.indexOf(from), to));
  // Moving a comma, or "the" at the start, changes nothing.
  const bare = (t: string) => t.replace(/[?,]/g, "").replace(/^\s*the /i, "").replace(/\bThe (?=[a-z])/g, "").trim();
  return [...new Set(out)].filter((o) => bare(o) !== bare(q));
}

/** Every pair of different real questions. A match whose answers differ would have given a wrong answer from memory. */
async function real(files: string[]) {
  const answers = new Map<string, string>();
  for (const file of files)
    for (const row of await lines<{ question: string; answer: string; steps?: Array<{ ask: string; answer: string }> }>(file))
      for (const [q, a] of [[row.question, row.answer], ...(row.steps ?? []).map((s) => [s.ask, s.answer])])
        if (q && a && !/#\d|>>/.test(q)) answers.set(q, a.toLowerCase().trim());
  const all = [...answers.keys()];
  const sets = all.map(words);
  const readings = all.map((q) => readQuestion(q));
  const at = new Map<string, number[]>();
  sets.forEach((s, i) => s.forEach((w) => at.set(w, [...(at.get(w) ?? []), i])));
  const counts = { questions: all.length, readByARule: readings.filter((r) => r && r.kind !== "other").length, pairs: (all.length * (all.length - 1)) / 2, closePairs: 0, closeWithOtherAnswer: 0, matched: 0, matchedWithOtherAnswer: 0, oneThingChanged: 0, changedButMatched: 0 };
  all.forEach((q, i) => {
    for (const other of changed(q, i, all)) {
      counts.oneThingChanged++;
      if (!sameQuestion(asked(q), asked(other), [{ text: `${other} 4 March 1900` }])) continue;
      counts.changedButMatched++;
      console.log(`  CHANGED BUT MATCHED: ${q} | ${other}`);
    }
  });
  for (let i = 0; i < all.length; i++) {
    const shared = new Map<number, number>();
    for (const w of sets[i]) for (const j of at.get(w)!) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    for (const [j, n] of shared) {
      const other = answers.get(all[i]) !== answers.get(all[j]);
      const close = n / (sets[i].size + sets[j].size - n) >= 0.6;
      if (close) counts.closePairs++;
      if (close && other) counts.closeWithOtherAnswer++;
      // No page is at hand, so a finer date is taken as held. That can only add matches.
      if (readings[i]?.rest !== readings[j]?.rest || !sameQuestion(asked(all[i]), asked(all[j]), [{ text: `${all[j]} 4 March 1900` }])) continue;
      counts.matched++;
      if (other) counts.matchedWithOtherAnswer++;
      console.log(`  ${other ? "OTHER ANSWER" : "same answer"}: ${all[i]} (${answers.get(all[i])}) | ${all[j]} (${answers.get(all[j])})`);
    }
  }
  console.log(JSON.stringify(counts));
}

const [set, ...files] = process.argv.slice(2);
if (set === "real" && files.length) await real(files);
else if (set === "seen" || set === "sealed") await written(set);
else throw new Error("Use: seen | sealed | real <file>...");
