// A small linear ranker trained on public question sets. bench/real/train.ts writes the numbers in weights.json.
// It orders passages, and can doubt a candidate that the rules in evidence.ts let through. It can never add one.
import { isNegated, queryTerms, words } from "./rank.js";
import trained from "./weights.json" with { type: "json" };

/** What the ranker sees of one passage for one question. Every value is between 0 and 1. */
export interface Seen {
  text: string;
  /** Share of the question's word weight found in the passage, its headings and the page title. */
  coverage: number;
  /** The same, against the best passage for this question. */
  relative: number;
  /** Share of the question's words in the passage itself. */
  own: number;
  /** Share of the word weight that only the lines on either side hold. */
  beside: number;
  /** Share of the word weight anywhere in the same section. */
  section: number;
  /** The question asks for a kind of value, and the passage states one or does not. */
  states: boolean | null;
  covers: boolean;
  /** Share of the question's words that this page uses elsewhere but not here. */
  lacking: number;
  /** A name in the question is missing here. */
  nameless: boolean;
  /** Stemmed words of the passage. */
  terms: Set<string>;
}

export const FEATURES = [
  "coverage", "relative", "own", "beside", "section", "states", "statesNothing", "covers", "lacking", "nameless",
  "pairs", "spelling", "asksBack", "newWords", "short", "long", "otherPolarity", "speaker",
] as const;

const raw = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** "Dana: I moved it" and "**Dana:** I moved it". */
export const SAID_BY = /^\*{0,2}(\p{Lu}[\p{L}\d .'’_-]{0,30}):\*{0,2}\s/u;

/** Per question, so its words are prepared once. */
export function featuresFor(question: string, terms: string[]) {
  const wanted = new Set(terms);
  const order = words(question).filter((w) => wanted.has(w));
  const pairs = order.slice(1).map((w, i) => [order[i], w]).filter(([a, b]) => a !== b);
  const spelled = [...new Set(raw(question))].filter((w) => w.length > 3 && queryTerms(w).length);
  const asked = new Set(words(question));
  const denies = isNegated(question);
  return (s: Seen): number[] => {
    const at = new Map<string, number[]>();
    const list = words(s.text);
    list.forEach((w, i) => wanted.has(w) && at.set(w, [...(at.get(w) ?? []), i]));
    const together = pairs.filter(([a, b]) => at.get(a)?.some((i) => at.get(b)?.some((j) => Math.abs(i - j) <= 3))).length;
    const here = new Set(raw(s.text));
    const speaker = s.text.match(SAID_BY)?.[1];
    return [
      s.coverage, s.relative, s.own, s.beside, s.section, +(s.states === true), +(s.states === false), +s.covers, s.lacking, +s.nameless,
      pairs.length ? together / pairs.length : 0,
      spelled.length ? spelled.filter((w) => here.has(w)).length / spelled.length : 0,
      +/\?\W*$/.test(s.text),
      Math.min(1, [...s.terms].filter((t) => !asked.has(t)).length / 15),
      +(list.length < 6), Math.min(1, list.length / 60), +(isNegated(s.text) !== denies),
      +(!!speaker && words(speaker).some((w) => asked.has(w))),
    ];
  };
}

const dot = (f: number[], weights: number[]) => f.reduce((sum, x, i) => sum + x * weights[i], 0);
export const learnedScore = (f: number[], weights: number[] = trained.rank) => dot(f, weights);
/** How likely a candidate is to hold the answer. Trained on prose and chat, so it is not used on table rows or timed transcripts. */
export const sureness = (f: number[], weights: number[] = trained.sure, bias = trained.sureBias) => 1 / (1 + Math.exp(-dot(f, weights) - bias));
/** A candidate below this is shown as a near match instead. */
export const DOUBT_BELOW = trained.doubtBelow;
/** The shortest training page has this many passages. Below that the doubt is untested, so it is not used. */
export const DOUBT_FROM = trained.doubtFrom;
