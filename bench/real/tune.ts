// Scores one part of the tuning data: does the answer reach the agent, and is a question without one left open?
// No answering model and no network.
//   node --import tsx bench/real/tune.ts wiki|slack train|check|sealed [--misses] [--readers]
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { research } from "../../server/research.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-tune-"));
process.env.QUACK_SEMANTIC = "off";
const [set, part] = process.argv.slice(2);
const pages = JSON.parse(readFileSync(new URL(`../../.cache/tune/${set}-${part}.json`, import.meta.url), "utf8"));
const plain = (s: string) => s.toLowerCase().replace(/[|*`#>_]/g, " ").replace(/\s+/g, " ").trim();
const n = { answerable: 0, shown: 0, candidate: 0, written: 0, writtenOpen: 0, borrowed: 0, borrowedOpen: 0, map: 0, page: 0 };

async function main() {
  for (const [i, a] of pages.entries())
    for (const q of a.qs) {
      const map = await research({
        project: `tune-${i}`, query: a.title, questions: [q.q],
        inputs: [{ kind: "markdown", url: `https://pages.example/${i}`, content: a.content }], budget: { maxCalls: 0, ...(process.argv.includes("--readers") ? { localModel: true } : {}) },
      });
      n.map += map.usage.mapTokens;
      n.page += map.usage.sourceTokens;
      const { candidates } = map.questions[0];
      if (!q.answers.length) {
        n[q.borrowed ? "borrowed" : "written"]++;
        n[q.borrowed ? "borrowedOpen" : "writtenOpen"] += +!candidates.length;
        continue;
      }
      const passage = plain(a.paras[q.para]);
      const states = (t?: string) => !!t && passage.includes(plain(t)) && q.answers.some((x: string) => plain(t).includes(plain(x)));
      n.answerable++;
      n.candidate += +map.evidence.some((e) => candidates.includes(e.id) && states(e.quote));
      const shown = map.evidence.some((e) => [e.quote, e.before, e.after].some(states));
      n.shown += +shown;
      if (!shown && process.argv.includes("--misses")) console.log(JSON.stringify({ q: q.q, answers: q.answers, got: map.evidence.map((e) => [candidates.includes(e.id) ? "candidate" : "near", e.quote.slice(0, 160)]) }));
    }
  const asked = n.answerable + n.written + n.borrowed;
  const share = (a: number, b: number) => `${a}/${b} (${b ? Math.round((100 * a) / b) : 0}%)`;
  console.log(`${set} ${part}, ${pages.length} pages, ${asked} questions
Answer reaches the agent:          ${share(n.shown, n.answerable)}
Answer among the candidates:       ${share(n.candidate, n.answerable)}
Written to have no answer, open:   ${share(n.writtenOpen, n.written)}
Borrowed from another page, open:  ${share(n.borrowedOpen, n.borrowed)}
Tokens per question:               ${Math.round(n.map / asked)} returned, ${Math.round(n.page / asked)} in the page`);
}
main().then(() => process.exit());
