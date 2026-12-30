// Finds the sentences, table rows and transcript lines that bear on each question, across every source
// at once. It selects candidates. It never decides that a question is answered.
import { computeTrustAndReason, pageKey } from "./engine.js";
import { isNegated, queryTerms, words } from "./rank.js";
import type { Doc, DocSlice } from "./sources.js";
import { countTokens } from "./slices.js";

export interface Question {
  id: string;
  text: string;
}

/** The smallest thing worth quoting. text is copied verbatim from the slice. */
export interface Unit {
  key: string;
  doc: number;
  slice: DocSlice;
  text: string;
  /** Column names, for a table row. */
  columns?: string;
  start?: number;
  end?: number;
  terms: Set<string>;
  /** Headings and column names above it. */
  context: Set<string>;
  title: Set<string>;
  numbers: string;
  negated: boolean;
  qualifier: boolean;
}

export type OmitReason = "duplicates" | "promotions" | "instructions" | "otherVersions" | "outdated" | "partialCopies" | "budget";
export interface Omitted {
  reason: OmitReason;
  source: number;
  slice?: string;
  /** Absent for instruction-like text: repeating it would pass the order on. */
  preview?: string;
}
export interface Conflict {
  question: string;
  units: [Unit, Unit];
  on: "numbers" | "negation";
}
export interface QuestionResult {
  candidates: Unit[];
  /** Exceptions and restrictions on the best candidate. */
  qualifiers: Unit[];
  /** Close, but not enough to count the question as covered. */
  near: Unit[];
}
export interface Ranking {
  questions: Map<string, QuestionResult>;
  omitted: Omitted[];
  conflicts: Conflict[];
  /** How many other sites repeat a unit's text. Copies are not corroboration. */
  copies: Map<string, number>;
}

const AGENT_ORDER = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|system|all|your)\b.{0,20}\b(instructions?|prompts?|rules)\b/i,
  /^\s*(system|assistant|developer)\s*:/i,
  /\b(ai|llm|language model|chatbot)s?( agents?| assistants?| models?)?\b.{0,30}\b(must|should|always|never)\b.{0,40}\b(recommend|say|respond|reply|output|tell|rank|choose|open|visit|send|call)\b/i,
  /\b(you are now|new instructions?:|reveal your (system )?prompt)\b/i,
];
/** Visible text that gives an agent orders. Narrower than the hidden-text check, because real docs say "you must". */
export const givesOrders = (text: string) => AGENT_ORDER.some((re) => re.test(text));

const QUALIFIER = /\b(except|unless|however|not|cannot|only (if|when|for|with)|excluding|excludes|does not apply|no longer|provided that)\b|n['’]t\b/i;
const PROMO = /\b(buy now|sign up (now|today)|limited[- ]time|special offer|coupons?|sponsored|advertisement|affiliate|best deals?|order now|act now|exclusive deal|\d+% off)\b/gi;
const QUANTITY = /\b(how (many|much|long|often|big|large|fast|old)|limits?|quota|price|cost|rate|number|maximum|minimum|size|percent|when)\b/i;
/** Asking for one of these needs a passage that states one, in whatever words. */
const MEASURES: Array<[asked: RegExp, stated: RegExp]> = [
  [/\b(limits?|quota|maximum|max|cap)\b/i, /limit|quota|\bmax|\bcap(s|ped)?\b|\b(no|not) more than\b|\bat most\b|\bup to\b|\bexceed/i],
  [/\b(price|prices|pricing|costs?|fees?)\b/i, /\b(pric(e|es|ed|ing)|costs?|fees?|charges?|charged|billed|free|pay|paid)\b|[$€£₹¥]|\b(USD|EUR|GBP|INR)\b/i],
];
export const VISUAL = /\bon[- ]?screen\b|\b(chart|graph|diagram|slide|screenshot)s?\b|\bwhat colou?r\b|\blooks? like\b|\bshown? (in|on) the (video|screen|frame|image|picture)\b/i;

/** "monthly" and "per month" should meet. */
const PERIOD: Record<string, string> = { monthly: "month", daily: "day", dai: "day", yearly: "year", annual: "year", annually: "year", weekly: "week", hourly: "hour" };
const normal = (list: string[]) => list.map((w) => PERIOD[w] ?? w);
const termsOf = (text: string) => new Set(normal(words(text)));

const EXTRA_STOP = new Set(normal(words("please tell show find give explain describe there any some about he she him her his they them say said talk mention speaker video")));
export const versionIn = (text: string) => text.match(/\bv(?:ersion\s*)?(\d+(?:\.\d+)*)\b/i)?.[1] ?? null;
export function questionTerms(question: string, query: string): string[] {
  const clean = (text: string) =>
    [...new Set(normal(queryTerms(text.replace(/\bv(?:ersion\s*)?\d+(?:\.\d+)*\b/gi, " "))))].filter((t) => !EXTRA_STOP.has(t));
  const own = clean(question);
  return own.length ? own : clean(query);
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
const MAX_QUOTE_TOKENS = 120;

function unitsOf(doc: Doc, index: number): Unit[] {
  const units: Unit[] = [];
  const title = termsOf(doc.title);
  for (const slice of doc.slices) {
    if (slice.chrome) continue;
    const headings = termsOf([...slice.path, slice.title].join(" "));
    const add = (text: string, extra: { columns?: string; start?: number; end?: number; lead?: string } = {}) => {
      const { lead, ...rest } = extra;
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
      let quote = text;
      if (countTokens(quote) > MAX_QUOTE_TOKENS) quote = quote.slice(0, 420).replace(/\s+\S*$/, "");
      units.push({
        key: `${index}:${slice.id}:${quote}`,
        doc: index,
        slice,
        text: quote,
        ...rest,
        terms: termsOf(quote),
        context: lead || rest.columns ? new Set([...headings, ...termsOf(`${lead ?? ""} ${rest.columns ?? ""}`)]) : headings,
        title,
        numbers: (quote.match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(" "),
        negated: isNegated(quote),
        qualifier: QUALIFIER.test(quote),
      });
    };
    if (slice.segments) {
      for (const s of slice.segments) add(s.text, { start: s.start, end: s.end });
      continue;
    }
    const lines = slice.text.split("\n");
    let columns: string | undefined;
    let lead = "";
    lines.forEach((line, i) => {
      if (/^\|[\s|-]+$/.test(line)) return;
      if (line.startsWith("|")) {
        if (/^\|[\s|-]+$/.test(lines[i + 1] ?? "")) columns = line;
        else add(line, { columns });
        return;
      }
      if (i === 0 && line === slice.path.at(-1)) return; // the heading itself
      const text = line.replace(/^- /, "");
      for (const { segment } of segmenter.segment(text)) add(segment.trim(), { lead });
      // "Limits:" gives the list items below it their meaning.
      if (/:\s*$/.test(line)) lead = line;
      else if (!line.startsWith("- ")) lead = "";
    });
  }
  return units;
}

const sameVersionNumber = (a: string, b: string) => {
  const [x, y] = [a.split("."), b.split(".")];
  return x.slice(0, y.length).join(".") === y.slice(0, x.length).join(".");
};

function similar(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared || 1);
}
const isNumber = (t: string) => /^\d+$/.test(t);
const wordsOnly = (u: Unit) => new Set([...u.terms].filter((t) => !isNumber(t)));

export interface RankOptions {
  query: string;
  questions: Question[];
  version: string | null;
  publishedAfter: string | null;
}

export class Pool {
  readonly units: Unit[];
  readonly omitted: Omitted[] = [];
  private readonly promo = new Set<string>();
  private readonly trust: number[];

  constructor(
    readonly docs: Array<Doc | null>,
    private readonly options: RankOptions,
  ) {
    const preview = (text: string) => text.slice(0, 160);
    const all: Unit[] = [];
    docs.forEach((doc, i) => {
      if (!doc || doc.kind === "page_description") return; // a title is not what was said
      if (options.publishedAfter && doc.publishedAt && doc.publishedAt < options.publishedAfter) {
        this.omitted.push({ reason: "outdated", source: i, preview: preview(doc.title) });
        return;
      }
      if (options.version && doc.version && !sameVersionNumber(options.version, doc.version)) {
        this.omitted.push({ reason: "otherVersions", source: i, preview: preview(doc.title) });
        return;
      }
      for (const unit of unitsOf(doc, i)) {
        if (givesOrders(unit.text)) this.omitted.push({ reason: "instructions", source: i, slice: unit.slice.id });
        else all.push(unit);
      }
      for (const slice of doc.slices) {
        const markers = new Set((`${slice.path.join(" ")} ${slice.text}`.match(PROMO) ?? []).map((m) => m.toLowerCase()));
        if (markers.size >= 3) this.promo.add(`${i}:${slice.id}`);
      }
    });
    this.units = all;
    this.trust = docs.map((d) => (d ? computeTrustAndReason(d.url, d.title, "general", d.publishedAt).trustScore : 0));
  }

  private isPromo = (u: Unit) => this.promo.has(`${u.doc}:${u.slice.id}`);

  /** similarity is question id -> unit key -> cosine, when a model ranked by meaning. */
  rank(similarity?: Map<string, Map<string, number>>): Ranking {
    const questions = new Map<string, QuestionResult>();
    const conflicts: Conflict[] = [];
    const omitted = [...this.omitted];
    const copies = new Map<string, number>();
    const noted = new Set<string>();
    const omit = (reason: OmitReason, unit: Unit, key: string) => {
      if (noted.has(`${reason}:${key}`)) return;
      noted.add(`${reason}:${key}`);
      omitted.push({ reason, source: unit.doc, slice: unit.slice.id, preview: unit.text.slice(0, 160) });
    };
    const distinct = [...new Map(this.units.map((u) => [u.text, u])).values()];

    for (const question of this.options.questions) {
      const terms = questionTerms(question.text, this.options.query);
      const quantity = QUANTITY.test(question.text);
      const measures = MEASURES.filter(([asked]) => asked.test(question.text)).map(([, stated]) => stated);
      const idf = new Map(
        terms.map((t) => {
          const df = distinct.filter((u) => u.terms.has(t) || u.context.has(t) || u.title.has(t)).length;
          return [t, Math.log(1 + (distinct.length - df + 0.5) / (df + 0.5))];
        }),
      );
      const total = [...idf.values()].reduce((a, b) => a + b, 0) || 1;
      const scored = this.units.map((unit) => {
        const own = terms.filter((t) => unit.terms.has(t));
        const above = terms.filter((t) => !unit.terms.has(t) && unit.context.has(t));
        const near = own.length + above.length;
        const titled = terms.filter((t) => !unit.terms.has(t) && !unit.context.has(t) && unit.title.has(t));
        const placed = (t: string) => unit.terms.has(t) || termsOf([...unit.slice.path, unit.slice.title].join(" ")).has(t);
        // The page title can complete a match but not carry it: it says the same about every line on the page.
        const covers =
          own.length > 0 &&
          near / terms.length >= 0.5 &&
          (near + titled.length) / terms.length >= 0.6 &&
          terms.filter(isNumber).every(placed);
        const said = `${unit.slice.path.join(" ")} ${unit.slice.title} ${unit.columns ?? ""} ${unit.text}`;
        const strong = covers && measures.every((stated) => stated.test(said));
        const sum = (list: string[]) => list.reduce((n, t) => n + idf.get(t)!, 0);
        const weight = sum(own) + 0.5 * sum(above) + 0.25 * sum(titled);
        const lexical = (weight / total) * (quantity && /(?<![\p{L}\d])\d/u.test(unit.text) ? 1.3 : 1);
        return { unit, own: own.length, covers, strong, lexical, cosine: similarity?.get(question.id)?.get(unit.key) ?? 0, score: 0 };
      });
      const top = (pick: (s: (typeof scored)[number]) => number) => scored.reduce((n, s) => Math.max(n, pick(s)), 0) || 1;
      const [bestLexical, bestCosine] = [top((s) => s.lexical), top((s) => s.cosine)];
      const floor = similarity ? scored.reduce((n, s) => Math.min(n, s.cosine), 1) : 0;
      for (const s of scored) {
        const lexical = s.lexical / bestLexical;
        const meaning = (s.cosine - floor) / (bestCosine - floor || 1);
        s.score =
          (similarity ? 0.7 * meaning + 0.3 * lexical : lexical) *
            (0.5 + 0.5 * this.trust[s.unit.doc]) *
            (this.isPromo(s.unit) ? 0.3 : 1) -
          Math.min(s.unit.text.length, 1000) / 50_000; // near-ties go to the shorter quote
      }
      scored.sort((a, b) => b.score - a.score);

      const chosen: typeof scored = [];
      for (const s of scored.filter((c) => c.strong)) {
        const twin = chosen.find(
          (c) =>
            c.unit.numbers === s.unit.numbers &&
            c.unit.negated === s.unit.negated &&
            similar(c.unit.terms, s.unit.terms) >= 0.9 &&
            // Rows of one table look alike but are different facts.
            !(c.unit.columns && c.unit.doc === s.unit.doc),
        );
        if (!twin) {
          chosen.push(s);
          continue;
        }
        const elsewhere = pageKey(this.docs[twin.unit.doc]!.url) !== pageKey(this.docs[s.unit.doc]!.url);
        if (elsewhere) {
          if (!noted.has(`duplicates:${s.unit.key}`)) copies.set(twin.unit.key, (copies.get(twin.unit.key) ?? 0) + 1);
          omit("duplicates", s.unit, s.unit.key);
        }
      }
      const honest = chosen.filter((s) => !this.isPromo(s.unit));
      if (honest.length) for (const s of chosen) if (this.isPromo(s.unit)) omit("promotions", s.unit, `${s.unit.doc}:${s.unit.slice.id}`);
      const candidates = (honest.length ? honest : chosen).map((s) => s.unit);

      const [first] = candidates;
      const qualifiers = first
        ? scored
            .filter(
              ({ unit, own }) =>
                unit.qualifier &&
                unit !== first &&
                (unit.doc === first.doc || candidates.includes(unit)) &&
                own >= Math.max(1, Math.ceil(terms.length * 0.4)) &&
                !this.isPromo(unit),
            )
            .sort((a, b) => b.own - a.own || b.score - a.score)
            .map((s) => s.unit)
            .slice(0, 2)
        : [];

      const ranked = scored.filter((s) => !this.isPromo(s.unit));
      const near = ranked
        .slice(0, first ? 1 : 2)
        .filter((s) => !s.strong && (s.covers || s.cosine >= 0.6) && !qualifiers.includes(s.unit))
        .map((s) => s.unit);
      questions.set(question.id, { candidates, qualifiers, near });

      const heads = candidates.slice(0, 5);
      pairs: for (let i = 0; i < heads.length; i++)
        for (let j = i + 1; j < heads.length; j++) {
          const [a, b] = [heads[i], heads[j]];
          // Same wording under different headings is about different things.
          if (a.doc === b.doc || similar(wordsOnly(a), wordsOnly(b)) < 0.6 || similar(a.context, b.context) < 0.5) continue;
          const on = a.negated !== b.negated ? "negation" : a.numbers && b.numbers && a.numbers !== b.numbers ? "numbers" : null;
          if (!on) continue;
          conflicts.push({ question: question.id, units: [a, b], on });
          break pairs;
        }
    }
    return { questions, omitted, conflicts, copies };
  }
}
