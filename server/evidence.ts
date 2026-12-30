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
  /** Only the start of a long sentence is quoted. */
  truncated?: boolean;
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
const NUMBER = String.raw`(?<![\p{L}\d.])\d|\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|hundred|thousand|million|dozen)\b|\bone\b(?! of)`;
const PERIODS = "(second|minute|hour|day|night|week|month|quarter|year|decade)s?";
const has = (...parts: string[]) => new RegExp(parts.join("|"), "iu");
const number = has(NUMBER);
/** A number of things: money and dates do not count. */
const without = (text: string, ...parts: RegExp[]) => parts.reduce((t, re) => t.replace(re, " "), text);
const DATE = /\b(19|20)\d\d-\d\d(-\d\d)?\b/g;
const MONEY = /[$€£₹¥]\s?\d[\d,.]*/g;
/** "See section 4" states where, not how many. */
const REFERENCE = /\b(sections?|chapters?|pages?|steps?|tables?|figures?|parts?|appendix|version|v)\s*\d[\d.]*/gi;
const SPAN = new RegExp(String.raw`(\d[\d,.]*|${NUMBER})[\s-]+${PERIODS}\b`, "giu");
const counts = (text: string, question: string) => {
  const kept = /\b(spend|spending|budget|credit|price|cost|transaction|transfer|payment|withdraw\w*)\b/i.test(question) ? text : without(text, MONEY);
  // "30 days" is a number of days, not of exports.
  return number.test(without(kept, DATE, REFERENCE, ...(/\bhow many\b/i.test(question) && !new RegExp(`\\b${PERIODS}\\b`, "i").test(question) ? [SPAN] : [])));
};
interface Asks {
  asked: RegExp;
  /** Does the passage state a value of this kind? */
  stated: (text: string, question: string) => boolean;
  /** Column names that hold such a value, whatever the question calls it. */
  column: RegExp;
  /** Question words that a stated value makes good, even when the passage words it differently. */
  words: Set<string>;
}
const PRICE = /\b(pric(e|es|ed|ing)|costs?|fees?|charges?|charged|billed|pay|paid)\b/i;
const LIMIT = /\blimit|\bquota|\bmax|\bcap(s|ped)?\b|\b(no|not) more than\b|\bat most\b|\bup to\b|\bexceed|\blongest\b|\blargest\b/i;
const RATE = has(String.raw`\d[\d,.]*\s+(\p{L}+\s+){1,3}(per|an?|each|every)\s+${PERIODS}`);
/** A question about a value is only answered by a passage that states one. */
const ASKS: Asks[] = [
  {
    asked: /\bhow much (does|do|is|are|would|will)\b.*\b(cost|pay|charge)|\bwhat (does|do|did|would|will)\b.*\bcosts?\b|\b(what|which)('s| is| are| was| were)\b.*\b(price|prices|pricing|costs?|fees?)\b/i,
    stated: (t) => /[$€£₹¥]\s?\d|\b(USD|EUR|GBP|INR|dollars|euros|rupees)\b|\bfree\b|\b(no|without) (extra |additional )?(cost|charge|fee)|(?<!not )\bincluded (in|with) (the |your |every |all |any )?(\w+ )?(plan|price|fee|subscription|membership)s?\b|: included$/i.test(t) || (PRICE.test(t) && number.test(without(t, REFERENCE))),
    column: PRICE, words: new Set(),
  },
  {
    asked: /\b(what|which)('s| is| are| was| were)\b.*\b(limits?|quota|maximum|max|cap)\b/i,
    stated: (t, q) => /\bunlimited\b|\bno (\p{L}+ )?limit/iu.test(t) || RATE.test(t) || (LIMIT.test(t) && counts(t, q)),
    column: has(String.raw`\b(limit|quota|max|maximum|cap)\b`, `\\bper ${PERIODS}`), words: new Set(),
  },
  { asked: /\bhow many\b/i, stated: (t, q) => /\bunlimited\b|\bno (\p{L}+ )?limit|\bnone\b/iu.test(t) || counts(t, q), column: /^$/, words: new Set() },
  {
    asked: /\bhow long\b/i,
    stated: (t) => has(String.raw`(\d|${NUMBER})[\p{L}\d\s-]{0,40}\b${PERIODS}\b|\d\s?(ms|s|secs?|mins?|hrs?|h)\b`, String.raw`\bimmediately\b|\binstant|\bforever\b|\bindefinitely\b|\buntil\b|\bpermanent|\b(a|an|one) (minute|hour|day|night|week|month|quarter|year|decade)\b`).test(t),
    column: has(`\\b(duration|length|period|time|${PERIODS})\\b`), words: new Set(),
  },
  { asked: /\bhow often\b/i, stated: (t) => /\bevery\b|\bper\b|\b(hour|dai|week|month|year|annual)ly\b|\btimes\b|\bonce\b|\btwice\b|\bnever\b/i.test(t), column: /\b(frequency|interval|schedule)\b/i, words: new Set() },
  {
    asked: /\bwhen (did|was|were|will)\b|\b(what|which) (date|day|month|year)\b/i,
    stated: (t) => has(String.raw`\b(1\d|20|21)\d\d\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d|\b\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)`, String.raw`\b(january|february|march|april|june|july|august|september|october|november|december|(mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday)\b`, String.raw`(${NUMBER})[\p{L}\d\s-]{0,40}\b${PERIODS} (ago|after|later|before|from)\b`).test(t),
    column: /\b(date|day|month|year|released?|launched)\b/i, words: new Set(),
  },
];
for (const [i, list] of ["price prices pricing cost costs fee fees charge pay much", "limit limits quota maximum max cap rate", "many", "long take last", "often", "date day month year"].entries())
  ASKS[i].words = new Set(words(list));

/** Names in the question, such as a plan or product. A capital that only starts a sentence, or a Title Case question, names nothing. */
function namesIn(question: string): string[] {
  const all = question.match(/\p{L}+/gu) ?? [];
  if (all.filter((w) => /^\p{Lu}/u.test(w)).length > all.length / 2) return [];
  return [...question.matchAll(/(?<=[^\s.?!:]\s+)\p{Lu}[\p{L}\d]*(?:['’]s)?/gu)].map((m) => m[0].replace(/['’]s$/, "")).filter((n) => n !== "I");
}
/** Asks what a person on a recording said or did, which only the recording can show. */
export const SPEAKER = /\b(presenter|speaker|narrator|instructor|interviewer|interviewee|podcaster)\b|\b(said|says|say|mentioned?|mentions)\b.*\bin the (video|webinar|recording|episode|podcast|clip|talk)\b/i;
const RECORDING = /\b(video|webinar|recording|demo|tour|clip|episode|talk|podcast)\b/i;
const WHERE = /\b(where|when|what (point|time|moment|minute|timestamp))\b/i;
/** Words about the recording or the control, not about what is said in it. */
const STAGING = new Set(words("webinar recording demo tour clip episode podcast shown appear appears point moment time timestamp minute button control option setting"));
const NO_CELL = /^(no|none|not .*|n\/a|never|false|[-–—✗✘×]|)$/i;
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
        negated: isNegated(text),
        ...(quote === text ? {} : { truncated: true }),
        qualifier: QUALIFIER.test(text),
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
        if (/^\|[\s|-]+$/.test(lines[i + 1] ?? "")) columns = givesOrders(line) ? undefined : line;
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
  // The last thing on a cut-off copy may itself be cut: "12,0" is not a number the page states.
  const end = units.at(-1);
  if (doc.partial && end && (end.text.startsWith("|") || !/[.!?)"”]$/.test(end.text))) units.pop();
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

const cellsOf = (row: string) => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
/** Does the row say no under a column the question is about? */
function deniedCell(unit: Unit, terms: string[]): boolean {
  const cells = cellsOf(unit.text);
  return cellsOf(unit.columns!).some((name, i) => i > 0 && NO_CELL.test(cells[i] ?? "") && [...termsOf(name)].some((t) => terms.includes(t)));
}
const VALUE_COLUMN = /^(value|default|amount|details?|description|setting|)$/i;
/** A value in a row belongs to its column: unlimited seats say nothing about exports. */
function cellStates(unit: Unit, ask: Asks, terms: string[], question: string): boolean {
  const cells = cellsOf(unit.text);
  const about = (text: string) => [...termsOf(text)].some((t) => terms.includes(t));
  return cellsOf(unit.columns!).some((name, i) => {
    if (i === 0) return false;
    // In a list of settings the row's own label names the value.
    const label = VALUE_COLUMN.test(name) ? cells[0] : name;
    return (about(label) || ask.column.test(label)) && ask.stated(`${label}: ${cells[i] ?? ""}`, question);
  });
}
/** For the local embedding model, where unrelated text already scores around 0.5. */
const SAME_MEANING = 0.66;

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
      const located = WHERE.test(question.text) && RECORDING.test(question.text) && this.docs.some((d) => d?.kind.includes("transcript"));
      const all = questionTerms(question.text, this.options.query);
      const spoken = all.filter((t) => !STAGING.has(t));
      const terms = located && spoken.length ? spoken : all;
      const quantity = QUANTITY.test(question.text);
      const asks = ASKS.filter(({ asked }) => asked.test(question.text));
      const names = namesIn(question.text).map((n) => [...termsOf(n)]);
      const speaker = SPEAKER.test(question.text);
      const idf = new Map(
        terms.map((t) => {
          const df = distinct.filter((u) => u.terms.has(t) || u.context.has(t) || u.title.has(t)).length;
          return [t, Math.log(1 + (distinct.length - df + 0.5) / (df + 0.5))];
        }),
      );
      const total = [...idf.values()].reduce((a, b) => a + b, 0) || 1;
      const scored = this.units.map((unit) => {
        const doc = this.docs[unit.doc]!;
        const columns = unit.columns ? termsOf(unit.columns) : new Set<string>();
        const said = `${unit.slice.path.join(" ")} ${unit.slice.title} ${unit.columns ?? ""} ${unit.text}`;
        const stated = asks.filter((a) => (unit.columns ? cellStates(unit, a, terms, question.text) : a.stated(unit.text, question.text)));
        const answered = stated.length === asks.length;
        // A row is read under its column names, and a stated value covers the words that asked for it.
        const own = terms.filter((t) => unit.terms.has(t) || columns.has(t) || stated.some((a) => a.words.has(t)));
        const above = terms.filter((t) => !own.includes(t) && unit.context.has(t));
        const near = own.length + above.length;
        const titled = terms.filter((t) => !own.includes(t) && !unit.context.has(t) && unit.title.has(t));
        const placed = (t: string) => unit.terms.has(t) || termsOf([...unit.slice.path, unit.slice.title].join(" ")).has(t);
        const about = termsOf(`${doc.title} ${doc.url} ${said}`);
        const allowed =
          answered && (!speaker || doc.kind.includes("transcript")) && names.every((name) => name.every((t) => about.has(t)));
        // The page title can complete a match but not carry it: it says the same about every line on the page.
        const covers =
          own.length > 0 &&
          near / terms.length >= 0.5 &&
          (near + titled.length) / terms.length >= 0.6 &&
          terms.filter(isNumber).every(placed);
        const cosine = similarity?.get(question.id)?.get(unit.key) ?? 0;
        const sum = (list: string[]) => list.reduce((n, t) => n + idf.get(t)!, 0);
        const weight = sum(own) + 0.5 * sum(above) + 0.25 * sum(titled);
        const denied = unit.columns !== undefined && !isNegated(question.text) && deniedCell(unit, terms);
        const lexical = (weight / total) * (quantity && /(?<![\p{L}\d])\d/u.test(unit.text) ? 1.3 : 1) * (denied ? 0.5 : 1);
        return { unit, own: own.length, covers, allowed, strong: covers && allowed, denied, lexical, cosine, score: 0 };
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
            (this.isPromo(s.unit) ? 0.3 : 1) *
            (s.denied ? 0.7 : 1) -
          Math.min(s.unit.text.length, 1000) / 50_000; // near-ties go to the shorter quote
      }
      scored.sort((a, b) => b.score - a.score);
      // Other words, same meaning: enough only when the passage states the kind of value asked for.
      if (similarity && asks.length)
        for (const s of scored) s.strong ||= s.allowed && s.cosine >= SAME_MEANING && s.cosine >= bestCosine - 0.03;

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
      if (honest.length) for (const s of scored) if (s.covers && this.isPromo(s.unit)) omit("promotions", s.unit, `${s.unit.doc}:${s.unit.slice.id}`);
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
          const [wording, setting] = [similar(wordsOnly(a), wordsOnly(b)), similar(a.context, b.context)];
          // unless the sentences name the subject themselves.
          const explicit = [a, b].every((u) => terms.filter((t) => u.terms.has(t)).length >= Math.max(2, 0.6 * terms.length));
          if (a.doc === b.doc || wording < 0.6 || (setting < 0.5 && !(explicit && wording >= 0.8))) continue;
          const on = a.negated !== b.negated ? "negation" : a.numbers && b.numbers && a.numbers !== b.numbers ? "numbers" : null;
          if (!on) continue;
          conflicts.push({ question: question.id, units: [a, b], on });
          break pairs;
        }
    }
    return { questions, omitted, conflicts, copies };
  }
}
