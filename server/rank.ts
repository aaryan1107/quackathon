// BM25 over the slices of one page, and the exact sentences that match a query.
import type { Slice } from "./slices.js";

const STOP = new Set(
  ("a an and are as at be by can do does for from get has have how i in is it its many me much my of on or our per should " +
    "that the their there these this to us was we were what when where which who why will with you your").split(" ")
);

/** Enough stemming for "limits"/"limited"/"limit" to meet. "Exceed" and "speed" do not end in -ed. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|(?<!e)ed|es|s)$/, "") : w.replace(/s$/, "")).replace(/e$/, "");
export const words = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
export const queryTerms = (query: string) => [
  ...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w)).map(stem)),
];

/** The sentence denies or restricts something, so it must not be read as a plain yes. */
export const isNegated = (text: string) =>
  /\b(not|no|never|none|cannot|without|neither|nor|exclude[sd]?|excluding|unsupported|unavailable|unable|lacks?|lacking|disallowed|prohibited|forbidden|(is|are|was|were|be|been|gets?|stays?|remains?) (\w+ly )?disabled)\b|n['’]t\b|[✗✘❌]|\|\s*(×|disabled)\s*(\||$)/i.test(
    text.replace(/\b(no|not) (more|less|fewer|later|earlier|longer) than\b|\bnot only\b|\b403 forbidden\b/gi, ""), // a limit or a status name, not a denial
  );

const K1 = 1.2;
const B = 0.75;
const HEADING_WEIGHT = 2; // headings are repeated this many times
const CHROME_WEIGHT = 0.2;

/** Relevance per slice id, 0 to 1, where 1 is the best slice on this page. */
export function relevance(slices: Slice[], query: string): Map<string, number> {
  const terms = queryTerms(query);
  const docs = slices.map((s) => {
    const heading = words(s.path.join(" ")); // not the title: without a heading that is just the page's name
    return [...words(s.text), ...Array.from({ length: HEADING_WEIGHT }, () => heading).flat()];
  });
  const average = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const scores = new Array<number>(slices.length).fill(0);
  for (const term of terms) {
    const freq = docs.map((d) => d.reduce((n, w) => (w === term ? n + 1 : n), 0));
    const df = freq.filter(Boolean).length;
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
    freq.forEach((f, i) => {
      if (f) scores[i] += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * docs[i].length) / average));
    });
  }
  slices.forEach((s, i) => s.chrome && (scores[i] *= CHROME_WEIGHT));
  const best = Math.max(0, ...scores);
  return new Map(slices.map((s, i) => [s.id, best ? Number((scores[i] / best).toFixed(3)) : 0]));
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/**
 * Up to three sentences copied verbatim out of the text. This is a word match, not a judgement that the
 * sentence is true. A sentence qualifies when it holds at least two of the query's terms (one if there is
 * only one) and the rest appear in it or in the headings above it; numeric terms must occur in the sentence itself.
 * Nothing qualifying means no backing.
 */
export function backingSentences(text: string, headings: string[], query: string): string[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const lines = text.split("\n");
  // A table row means nothing without its column names, so they count as headings above it.
  const columns = lines.filter((_, i) => /^\|[\s|-]+$/.test(lines[i + 1] ?? ""));
  const context = new Set([...headings, ...columns].flatMap(words));
  const found: Array<{ sentence: string; hits: number }> = [];
  lines.forEach((line) => {
    const isRow = line.startsWith("| ");
    if (isRow && (/^\|[\s|-]+$/.test(line) || columns.includes(line))) return;
    const sentences = isRow ? [line] : [...segmenter.segment(line.replace(/^- /, ""))].map((s) => s.segment.trim());
    for (const sentence of sentences) {
      if (headings.includes(sentence)) continue; // a heading is not evidence
      const own = new Set(words(sentence));
      if (own.size < 3) continue;
      const hits = terms.filter((t) => own.has(t)).length;
      const covered = terms.filter((t) => own.has(t) || context.has(t)).length;
      if (hits >= Math.min(2, terms.length) && covered === terms.length && terms.filter(t=>/\d/.test(t)).every(t=>own.has(t))) {
        found.push({ sentence, hits });
      }
    }
  });
  return found.sort((a, b) => b.hits - a.hits).slice(0, 3).map((f) => f.sentence);
}
