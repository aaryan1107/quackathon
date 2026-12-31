// Do the rules and exceptions behind an answer reach the agent? ConditionalQA (BSD-2-Clause): questions on whole
// gov.uk pages, with the passages people marked as evidence and as conditions. No model, no network, no credits.
//   git clone --depth 1 https://github.com/haitian-sun/ConditionalQA .cache/agent/ConditionalQA
//   node --import tsx bench/agent/conditions.ts train|dev [questions]
import { mkdtempSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countTokens } from "../../server/slices.js";

process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-conditions-"));
process.env.QUACK_SEMANTIC = "off";
const { research } = await import("../../server/research.js");
const [split = "train", limit = "100"] = process.argv.slice(2);
const read = (f: string) => JSON.parse(readFileSync(new URL(`../../.cache/agent/ConditionalQA/v1_0/${f}.json`, import.meta.url), "utf8"));
const docs = new Map<string, any>(read("documents").map((d: any) => [d.url, d]));
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const plain = (s: string) => s.replace(/<[^>]+>/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const asked = read(split).sort((a: any, b: any) => (hash(a.id) < hash(b.id) ? -1 : 1)).slice(0, Number(limit));

const t = { answerable: 0, evidence: 0, withConditions: 0, conditions: 0, unanswerable: 0, open: 0, map: 0, page: 0, slowest: 0 };
for (const q of asked) {
  const doc = docs.get(q.url);
  const content = doc.contents.join("\n");
  const started = Date.now();
  const map: any = await research({ project: q.id, query: q.question, questions: [q.question], inputs: [{ kind: "html", url: q.url, title: doc.title, content }], budget: { maxCalls: 0 } } as any);
  t.slowest = Math.max(t.slowest, Date.now() - started);
  t.map += countTokens(JSON.stringify(map));
  t.page += countTokens(plain(content));
  const parts: string[] = map.evidence.flatMap((e: any) => [e.before, e.quote, e.after].filter(Boolean).map(plain));
  // A marked passage counts as shown when one returned sentence holds it, or is a real part of it.
  const shown = (html: string) => { const g = plain(html); return parts.some((p) => p.includes(g) || (p.length >= 25 && g.includes(p))); };
  if (q.not_answerable) { t.unanswerable++; t.open += +(map.status !== "found"); continue; }
  t.answerable++;
  t.evidence += +q.evidences.some(shown);
  const conditions = [...new Set<string>(q.answers.flatMap((a: any) => a[1]))];
  if (conditions.length) { t.withConditions++; t.conditions += +conditions.every(shown); }
}
console.log(`${asked.length} questions from ${split}, word ranking only`);
console.log(`A marked evidence passage is in the result: ${t.evidence}/${t.answerable}`);
console.log(`Every marked condition is in the result: ${t.conditions}/${t.withConditions}`);
console.log(`Not marked found, when the page has no answer: ${t.open}/${t.unanswerable}`);
console.log(`Tokens per question: ${Math.round(t.map / asked.length)} returned, ${Math.round(t.page / asked.length)} in the page. Slowest ${t.slowest} ms`);
