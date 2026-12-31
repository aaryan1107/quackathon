// Orders the passages a caller supplied, and says which questions none of them answers.
// It is the ranker Research uses, so both modes read a passage the same way.
import { closeness } from "./closest.js";
import { hasRequestedValue, Pool } from "./evidence.js";
import type { Reader } from "./neural.js";
import { fromUpload } from "./sources.js";
import type { Passage } from "./verdict.js";

export interface Answered {
  question: string;
  /** Rows that state the kind of value asked for, best first. */
  candidates: number[];
  /** Rows on the same subject. Someone has to read them to know. */
  near: number[];
}
export const questionsIn = (query: string) => [...new Set(query.split(/(?<=\?)\s+/).filter(Boolean))].slice(0, 8);

function poolOf(questions: string[], rows: Passage[]) {
  const docs = rows.map((r) => {
    try {
      return fromUpload({ kind: "text", url: r.source, content: r.text });
    } catch {
      return null;
    }
  });
  const asked = questions.map((text, i) => ({ id: "q" + i, text }));
  // The questions stand alone. The whole query would lend one question the words of another.
  const pool = new Pool(docs, { query: "", questions: asked, version: null, publishedAfter: null });
  return { docs, asked, pool };
}
type Opinions = Map<string, Map<string, number>>;
/** What a local reader makes of the best passages for each question, by question and passage. */
export async function readSupplied(questions: string[], rows: Passage[], read: Reader, signal: AbortSignal, count?: (tokens: number) => void): Promise<Opinions> {
  const { asked, pool } = poolOf(questions, rows);
  const first = pool.rank().questions;
  const opinions: Opinions = new Map();
  for (const { id, text } of asked) {
    const { top } = first.get(id)!;
    if (!top.length) continue;
    const scores = await read(text, top.map((u) => ({ before: u.before ? `${u.before} ` : "", text: u.text, after: u.after ? ` ${u.after}` : "" })), signal, count);
    opinions.set(id, new Map(top.map((u, i) => [u.key, scores[i]])));
  }
  return opinions;
}

/** meaning holds, for each question, how close every row is to it. */
export function rankSupplied(questions: string[], rows: Passage[], meaning?: number[][], opinions?: Opinions) {
  const { docs, asked, pool } = poolOf(questions, rows);
  const close = meaning && new Map(asked.map((q, i) => [q.id, new Map(pool.units.map((u) => [u.key, meaning[i][u.doc]]))]));
  const { questions: found } = pool.rank(close, opinions);
  const rowsOf = (units: { doc: number }[]) => [...new Set(units.map((u) => u.doc))];
  return asked.map(({ id, text }): Answered => {
    const { candidates, near } = found.get(id)!;
    const best = rowsOf(candidates);
    const nearby = rowsOf(near).filter((i) => !best.includes(i));
    if (!best.length) {
      // A different wording may have the right value. Keep the gap and show the clue first.
      const clues = rows.flatMap((row, i) => {
        if (!docs[i] || !hasRequestedValue(text, row.text)) return [];
        const overlap = closeness(text, row.text);
        return overlap ? [{ i, overlap }] : [];
      }).sort((a,b) => b.overlap - a.overlap);
      if (clues.length) nearby.unshift(clues[0].i);
    }
    return { question: text, candidates: best, near: [...new Set(nearby)] };
  });
}
