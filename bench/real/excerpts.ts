// QuackLens against Firecrawl's two kinds of excerpt: same live Wikipedia pages, same questions.
// Needs .cache/tune/live: questions.json, the saved pages, and two exports of Firecrawl batches with one row per
// question: search.json ("<title>: <question>", limit 10, en.wikipedia.org only, tags q0, q1, ...) and
// highlights.json (scrape of the page with formats [{type: "highlights", query: question}], tags h0, h1, ...).
// search.json may be left out.
//   node --import tsx bench/real/excerpts.ts [folder]     # no model, no network
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { research } from "../../server/research.js";
import { countTokens } from "../../server/slices.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-live-"));
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = "off";
const dir = new URL(`../../.cache/tune/${process.argv[2] ?? "live"}/`, import.meta.url);
const json = (name: string) => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const questions: Array<{ title: string; url: string; file: string; q: string; answers: string[] }> = json("questions.json");
const searched: Array<{ tag: string; url: string; description: string }> = existsSync(new URL("search.json", dir)) ? json("search.json").rows : [];
const highlighted: Array<{ tag: string; result: any }> = json("highlights.json").ops;
/** Links are markup, not words, and Firecrawl keeps their addresses. */
const unlink = (s: string) => s.replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1");
const plain = (s: string) => unlink(s).toLowerCase().replace(/[|*`#>_\\]/g, " ").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
const slug = (u: string) => decodeURIComponent(u).split("/wiki/")[1]?.split("#")[0].toLowerCase();
const pick = (x: any): string | undefined => (x && typeof x === "object" ? ("highlights" in x ? x.highlights : Object.values(x).map(pick).find((v) => v !== undefined)) : undefined);

type Arm = "quacklens" | "brief" | "highlights" | "search";
const ARMS: Record<Arm, string> = { quacklens: "QuackLens, full", brief: "QuackLens, brief", highlights: "Firecrawl page highlights", search: "Firecrawl search excerpt" };

async function main() {
  const rows = [];
  for (const [i, q] of questions.entries()) {
    const request = { project: `live-${i}`, query: q.title, questions: [q.q], budget: { maxCalls: 0 }, inputs: [{ kind: "html", url: q.url, content: readFileSync(q.file, "utf8") }] };
    const map = await research(request);
    const brief = await research({ ...request, detail: "brief" });
    const said = (m: typeof map) => m.evidence.flatMap((e) => [e.quote, e.before, e.after]).join("\n");
    const text: Record<Arm, string | undefined> = {
      quacklens: JSON.stringify(map),
      brief: JSON.stringify(brief),
      highlights: pick(highlighted.find((r) => r.tag === `h${i}`)?.result) ?? "",
      search: searched.find((r) => r.tag === `q${i}` && slug(r.url) === slug(q.url))?.description,
    };
    const quoted = { ...text, quacklens: said(map), brief: said(brief) };
    rows.push({ ...q, text, quoted, candidate: { quacklens: map.questions[0].candidates.length > 0, brief: brief.questions[0].candidates.length > 0 }, page: map.usage.sourceTokens });
  }
  const yes = rows.filter((r) => r.answers.length);
  const no = rows.filter((r) => !r.answers.length);
  const holds = (r: (typeof rows)[number], arm: Arm) => r.answers.some((a) => plain(r.quoted[arm] ?? "").includes(plain(a)));
  console.log(`${yes.length} questions with an answer, ${no.length} without. Pages average ${Math.round(rows.reduce((n, r) => n + r.page, 0) / rows.length)} tokens.`);
  for (const arm of Object.keys(ARMS) as Arm[]) {
    const got = rows.filter((r) => r.text[arm] !== undefined);
    if (!got.length) continue;
    const tokens = Math.round(got.reduce((n, r) => n + countTokens(r.text[arm]!), 0) / got.length);
    const nothing = arm === "quacklens" || arm === "brief" ? no.filter((r) => !r.candidate[arm]).length : no.filter((r) => r.text[arm] === "").length;
    console.log(`${ARMS[arm]}: page returned ${got.length}/${rows.length}, answer in the text ${yes.filter((r) => holds(r, arm)).length}/${yes.length}, says nothing was found ${nothing}/${no.length}, ${tokens} tokens per question`);
    if (process.argv.includes("--misses")) for (const r of yes) if (!holds(r, arm)) console.log(`  missed: ${r.q} (${r.answers[0]})`);
  }
}
main();
