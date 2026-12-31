// Does the answer reach the agent, and at what size? No answering model and no network.
//   node --import tsx bench/real/retrieval.ts [sealed|development] [--local-model] [--no-embedding]
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { research } from "../../server/research.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-real-"));
const localModel = process.argv.includes("--local-model");
const name = process.argv.includes("development") ? "development" : "sealed";
const articles = JSON.parse(readFileSync(new URL(`../../.cache/real/${name}.json`, import.meta.url), "utf8"));
const plain = (s: string) => s.toLowerCase().replace(/[|*`#>]/g, " ").replace(/\s+/g, " ").trim();
if (process.argv.includes("--no-embedding")) process.env.QUACK_SEMANTIC = "off"; // leaves only the local readers
const n = { answerable: 0, candidate: 0, shown: 0, unanswerable: 0, open: 0, map: 0, page: 0 };

async function main() {
  for (const [i, a] of articles.entries())
    for (const q of a.qs) {
      const map = await research({
        project: `real-${i}`, query: a.title, questions: [q.q],
        inputs: [{ kind: "markdown", url: `https://articles.example/${i}`, content: a.content }],
        budget: { maxCalls: 0, ...(localModel ? { localModel } : {}) },
      });
      n.map += map.usage.mapTokens;
      n.page += map.usage.sourceTokens;
      const { candidates } = map.questions[0];
      if (!q.answers.length) {
        n.unanswerable++;
        n.open += +!candidates.length;
        continue;
      }
      const paragraph = plain(a.paras[q.para]);
      const states = (t?: string) => !!t && paragraph.includes(plain(t)) && q.answers.some((x: string) => plain(t).includes(plain(x)));
      n.answerable++;
      n.candidate += +map.evidence.some((e) => candidates.includes(e.id) && states(e.quote));
      n.shown += +map.evidence.some((e) => [e.quote, e.before, e.after].some(states));
    }
  const asked = n.answerable + n.unanswerable;
  console.log(`${name}, ${localModel ? "local model" : "words only"}, ${asked} questions
Answer reaches the agent:       ${n.shown}/${n.answerable}
Answer among the candidates:    ${n.candidate}/${n.answerable}
Unanswerable question open:     ${n.open}/${n.unanswerable}
Tokens per question:            ${Math.round(n.map / asked)} returned, ${Math.round(n.page / asked)} in the article`);
}
main().then(() => process.exit());
