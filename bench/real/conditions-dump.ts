// Training data for the Qwen3 pair scorer: every sentence of a gov.uk page, and which ones people marked as the
// evidence for an answer or as a condition on it. ConditionalQA's training questions only (BSD-2-Clause), split by
// page into train, check and held. The dev and test questions are never read.
//   node --import tsx bench/real/conditions-dump.ts     # needs .cache/agent/ConditionalQA, see bench/agent/conditions.ts
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "../../server/evidence.js";
import { countTokens } from "../../server/slices.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-cq-"));
process.env.QUACK_SEMANTIC = process.env.QUACK_READER = "off";
const { research } = await import("../../server/research.js");
const read = (f: string) => JSON.parse(readFileSync(new URL(`../../.cache/agent/ConditionalQA/v1_0/${f}.json`, import.meta.url), "utf8"));
const docs = new Map<string, any>(read("documents").map((d: any) => [d.url, d]));
const bucket = (url: string) => parseInt(createHash("sha256").update(`split:${url}`).digest("hex").slice(0, 8), 16) % 100;
const partOf = (url: string) => (bucket(url) < 70 ? "train" : bucket(url) < 80 ? "check" : "held");
const plain = (s: string) => s.replace(/<[^>]+>/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const holds = (html: string, text: string) => { const [g, p] = [plain(html), plain(text)]; return p.includes(g) || (p.length >= 25 && g.includes(p)); };

let last: { pool: Pool; ranking: ReturnType<Pool["rank"]> } | undefined;
const rank = Pool.prototype.rank;
Pool.prototype.rank = function (this: Pool, similarity) { const ranking = rank.call(this, similarity); last = { pool: this, ranking }; return ranking; };

const out: Record<string, any[]> = { train: [], check: [], held: [] };
for (const q of read("train")) {
  const doc = docs.get(q.url);
  const map: any = await research({ project: q.id, query: q.question, questions: [q.question], inputs: [{ kind: "html", url: q.url, title: doc.title, content: doc.contents.join("\n") }], budget: { maxCalls: 0 } } as any);
  const { units } = last!.pool;
  const parts: string[] = map.evidence.flatMap((e: any) => [e.before, e.quote, e.after].filter(Boolean));
  const gold = (list: string[]) => [...new Set(list)].map((html) => ({ units: units.flatMap((u, i) => (holds(html, u.text) ? [i] : [])), main: parts.some((p) => holds(html, p)) }));
  const found = last!.ranking.questions.get("q1")!;
  const at = (list: any[]) => list.map((u) => units.indexOf(u));
  out[partOf(q.url)].push({
    id: q.id, url: q.url, q: q.question, unanswerable: q.not_answerable,
    units: units.map((u) => ({ text: u.text, head: [doc.title, ...u.slice.path.slice(-2)].join(" > "), lead: u.lead ?? "", slice: u.slice.id, tokens: countTokens(u.text) })),
    evidence: gold(q.evidences), conditions: gold(q.answers.flatMap((a: any) => a[1])),
    ranked: { candidates: at(found.candidates), qualifiers: at(found.qualifiers), conditions: at(found.conditions), near: at(found.near) }, status: map.status, tokens: countTokens(JSON.stringify(map)),
  });
}
mkdirSync(new URL("../../.cache/tune/", import.meta.url), { recursive: true });
for (const [part, rows] of Object.entries(out)) {
  writeFileSync(new URL(`../../.cache/tune/cq-${part}.json`, import.meta.url), JSON.stringify(rows));
  const c = rows.flatMap((r) => r.conditions), e = rows.filter((r) => !r.unanswerable);
  console.log(`${part}: ${new Set(rows.map((r) => r.url)).size} pages, ${rows.length} questions. main shows ${c.filter((x) => x.main).length}/${c.length} conditions (${c.filter((x) => x.units.length).length} reachable), evidence ${e.filter((r) => r.evidence.some((x: any) => x.main)).length}/${e.length}, ${Math.round(rows.reduce((n, r) => n + r.tokens, 0) / rows.length)} tokens, ${Math.round(rows.reduce((n, r) => n + r.units.length, 0) / rows.length)} sentences a page`);
}
