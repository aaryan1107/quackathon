// Reads a draft answer against the pages it came from. Two things can be told from words and numbers alone:
// a detail no page gives, and a page that states a different figure or the opposite. Whether a condition
// matters cannot, so the limiting lines the draft never mentions are only handed back to be reread.
import { LOOSE, questionTerms, REFERS_BACK, sentencesOf, termsOf, type Unit } from "./evidence.js";
import { isNegated } from "./rank.js";

export interface Missing {
  type: "conflict" | "gap";
  /** The page's own sentence. Empty for a gap, because no page says it. */
  quote: string;
  /** For a gap, the words in the draft that no page supports. */
  claim?: string;
  unit?: Unit;
}

/** Wording that narrows a statement. Stronger wording needs less overlap to be worth a look. */
const STRONG = /\b(except\w*|unless|excluding|excluded|excludes|cannot|can only|only|no longer|does not apply|do not apply|not (be )?(allowed|permitted|available|included|covered|eligible|valid|carried|admitted|accepted|refundable|supported|possible)|may not|must not|will not|left out|banned|prohibited|forbidden|closed|refused|void|stops?|blocked|barred|denied|declined|restricted|suspended|waived|exempt|ineligible|outside (of )?(the|this|that|our)|apart from|other than|rather than|with the exception|does not (cover|include|extend)|separately|non-\p{L}+)\b|n['’]t\b/iu;
/** Verbs and comparisons that cut something short or set a threshold. */
const NARROWS = /\b(pauses?|paused|ends?|expires?|lapses?|throttles?|slows?|drops?|falls?|reduces?|reduced|limits?|caps?|clearance|permission|permits?|approval|reserved for|(longer|shorter|more|less|fewer|older|younger|heavier|larger|smaller|higher|lower) than|over|under|above|below|exceeds?|once|whenever|unless|only)\b/i;
const CALENDAR = /\b((mon|tues|wednes|thurs|fri|satur|sun)days?|january|february|march|april|june|july|august|september|october|november|december)\b/gi;
const MILD = /\b(however|but|although|instead|must|need(s|ed)? to|require[sd]?|until|after that|before|if|when|where|at least|at most|up to|provided|within|limited|extra|also|not|no|days?|on the (first|last|second|third))\b/i;

const NUMBER_WORDS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const TENS: Record<string, number> = { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1e6, dozen: 12, half: 0.5 };
const IN_HOURS: Record<string, number> = { hour: 1, day: 24, week: 168, month: 730, year: 8760 };
const SCALE = /^(hundred|thousand|million)$/;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b";
const UNIT = /^(second|minute|hour|day|week|month|year)s?$/;
interface Figure {
  value: number;
  /** A length of time in hours, when the number has such a unit. */
  hours?: number;
  unit?: string;
  /** What sort of number it is, so a price is only weighed against a price. */
  kind: "money" | "time" | "clock" | "date" | "percent" | "plain";
  at: number;
  text: string;
}

function valueOf(token: string): number | null {
  if (/^\d[\d,]*(\.\d+)?$/.test(token)) return Number(token.replace(/,/g, ""));
  const n = NUMBER_WORDS.indexOf(token);
  return n >= 0 ? n : (TENS[token] ?? null);
}
export function figuresIn(text: string): Figure[] {
  const lower = text.toLowerCase();
  const tokens = [...lower.matchAll(/\d[\d,]*(?:\.\d+)?|\p{L}+/gu)].map((m) => ({ t: m[0].replace(/,$/, ""), at: m.index, end: m.index + m[0].replace(/,$/, "").length }));
  const out: Figure[] = [];
  tokens.forEach(({ t, at, end }, i) => {
    let value = valueOf(t);
    const next = tokens[i + 1]?.t ?? "";
    if (value === null && /^an?$/.test(t) && UNIT.test(next)) value = 1; // "a week"
    if (value === null) return;
    const before = i ? tokens[i - 1].t : "";
    const tens = (w: string) => /^\p{L}+ty$/u.test(w) && valueOf(w) !== null; // twenty to ninety
    // "forty five" and "2 million" are each read once, from their first word.
    if ((tens(before) && value < 10) || (SCALE.test(t) && valueOf(before) !== null)) return;
    let last = i;
    if (tens(t) && valueOf(next) !== null && valueOf(next)! < 10) value += valueOf(tokens[++last].t)!;
    if (SCALE.test(tokens[last + 1]?.t ?? "")) value *= TENS[tokens[++last].t];
    if (last > i) end = tokens[last].end;
    // The unit may follow a range or one more word: "four to six weeks", "30 working days".
    let at2 = last + 1;
    while (at2 <= last + 4 && tokens[at2] && (/^(to|or|and)$/.test(tokens[at2].t) || valueOf(tokens[at2].t) !== null)) at2++;
    const unit = [tokens[at2]?.t ?? "", tokens[at2 + 1]?.t ?? ""].find((w) => UNIT.test(w))?.replace(/s$/, "");
    const around = lower.slice(Math.max(0, at - 14), at) + "#" + lower.slice(end, end + 14);
    const kind =
      /[$€£₹¥]\s?#|#[\s-]*(dollars?|euros?|pounds?|rupees?|cents?|usd|eur|gbp|inr)\b/.test(around) ? "money"
      : /#(:\d\d|\s?(am|pm|a\.m|p\.m)\b)|\d:#/.test(around) ? "clock"
      : new RegExp(`\\b${MONTH}\\.?,?\\s(the\\s)?#|#(st|nd|rd|th)?\\s(of\\s)?${MONTH}`).test(around) || (/^(19|20)\d\d$/.test(t) && /\b(in|since|until|till|by|before|after|during|year|season|\d{1,2},?)\s#/.test(around)) ? "date"
      : /#[\s-]*(%|percent|per cent)/.test(around) ? "percent"
      : unit && IN_HOURS[unit] ? "time" : "plain";
    // "$9 per week" is a price, not nine weeks.
    out.push({ value, kind, at, text: t, ...(kind === "time" ? { unit, hours: value * IN_HOURS[unit!] } : {}) });
  });
  return out;
}
/** 7 days is a week and 30 days is about a month, but 29 days is not 30 days and 30 hours is not 30 days. */
const sameFigure = (a: Figure, b: Figure) =>
  a.unit && b.unit && a.unit !== b.unit ? Math.abs(a.hours! - b.hours!) <= 0.05 * a.hours! : a.value === b.value;

const ITEM = /^\s*(?:[-*•]|\d+[.)]|#{1,6})\s+/;
/** The statements of a draft. List items stand alone, and a line that was only wrapped joins the one before. */
function statementsOf(draft: string): string[] {
  const blocks: string[] = [];
  let [open, previous] = [false, ""];
  for (const line of draft.split("\n")) {
    const wrapped = open && line.trim() && !ITEM.test(line) && previous.length >= 60 && !/[.!?:]\s*$/.test(previous);
    if (wrapped) blocks[blocks.length - 1] += ` ${line.trim()}`;
    else if (line.trim()) blocks.push(line.replace(ITEM, "").trim());
    open = !!line.trim();
    previous = line;
  }
  return blocks.flatMap(sentencesOf).filter(Boolean);
}

/** The clause of the draft around a position, as written. */
function clauseAt(sentence: string, at: number): string {
  const breaks = [0, ...[...sentence.matchAll(/[,;:()]\s|\s(?:and|but|so|while|because)\s/g)].map((m) => m.index + m[0].length), sentence.length];
  const i = breaks.findIndex((b, n) => at >= b && at < (breaks[n + 1] ?? Infinity));
  return sentence.slice(breaks[i], breaks[i + 1]).replace(/[\s,;:.()]+$/, "").replace(/\s(and|but|so|while|because)$/, "").trim();
}

/** Both give the same kind of figure, and the page's is neither the draft's nor anywhere else in the draft. */
function contradicts(claimed: Figure[], stated: Figure[], draft: Figure[]): boolean {
  return stated.some(
    (s) =>
      !draft.some((d) => sameFigure(s, d)) &&
      claimed.some((c) => c.kind === s.kind && !stated.some((o) => sameFigure(o, c)) && (s.kind !== "date" || s.value < 1900 === c.value < 1900)),
  );
}

export interface CheckOptions {
  question: string;
  terms: string[];
  draft: string;
  units: Unit[];
  /** Sentences already offered as evidence for the question. */
  cited: Unit[];
  /** How many lines to hand back for rereading. */
  reread?: number;
}
export interface Checked {
  missing: Missing[];
  reread: Unit[];
}

export function compare({ question, terms, draft, units, cited, reread = 4 }: CheckOptions): Checked {
  const sentences = statementsOf(draft);
  draft = sentences.join(" "); // without the numbers of a list, which are not facts
  const drafted = sentences.map((s) => ({ terms: termsOf(s), negated: isNegated(s), figures: figuresIn(s) }));
  const said = termsOf(draft);
  const figures = figuresIn(draft);
  const df = new Map<string, number>();
  for (const u of units) for (const t of u.terms) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = (t: string) => Math.log(1 + units.length / (df.get(t) ?? 0.5));
  /** How much of one text's meaning-bearing words the other has. */
  const share = (from: Iterable<string>, into: Set<string>) => {
    let [hit, all] = [0, 0];
    for (const t of from) if (!LOOSE.has(t)) (all += idf(t)), into.has(t) && (hit += idf(t));
    return all ? hit / all : 0;
  };

  // The lines the draft was written from, and the sections and pages they sit in.
  const basis = drafted.flatMap(({ terms: own, negated }) => {
    // "It is available" was not written from "it is not available".
    const best = units.map((u) => ({ u, score: share(own, u.terms) + 0.5 * share(u.terms, own) - (u.negated === negated ? 0 : 0.5) })).sort((a, b) => b.score - a.score)[0];
    return best && best.score >= 0.35 ? [best.u] : [];
  });
  const used = basis.length ? basis : cited.slice(0, 1);
  const sections = new Set(used.map((u) => `${u.doc}:${u.slice.id}`));
  const pages = new Set(used.map((u) => u.doc));
  const topic = new Set(terms);

  const conflicts: Array<{ unit: Unit; score: number }> = [];
  const lines: Array<{ unit: Unit; score: number }> = [];
  units.forEach((unit, i) => {
    if (used.includes(unit)) return;
    const strong = STRONG.test(unit.text);
    const fresh = figuresIn(unit.text).filter((f) => !figures.some((g) => sameFigure(f, g)));
    const overlap = share(topic, unit.terms);

    // The same statement on another page, with another number or the opposite sense.
    const rival = drafted.find((d) => share(d.terms, unit.terms) >= 0.5 && share(unit.terms, d.terms) >= 0.45);
    if (rival && used.some((u) => u.doc !== unit.doc)) {
      const opposite = unit.negated !== rival.negated && !drafted.some((d) => d.negated === unit.negated && share(unit.terms, d.terms) >= 0.45);
      if (opposite || contradicts(rival.figures, figuresIn(unit.text), figures)) {
        conflicts.push({ unit, score: overlap });
        return;
      }
    }
    const day = (unit.text.match(CALENDAR) ?? []).some((d) => !draft.toLowerCase().includes(d.toLowerCase().slice(0, 3)));
    // Another page on the same subject with a figure the draft does not give may be the other side of it.
    const otherPage = pages.size > 0 && !pages.has(unit.doc) && overlap >= 0.3 && (fresh.length > 0 || unit.negated || day);

    if (!strong && !otherPage && !MILD.test(unit.text) && !NARROWS.test(unit.text)) return;
    const told = share(unit.terms, said);
    // The same words with another day, or with "not", are not the same statement.
    const reversed = unit.negated && !drafted.some((d) => d.negated);
    const other = day || reversed || (otherPage && fresh.length > 0);
    if (!other && (told >= 0.6 || (told >= 0.4 && !fresh.length))) return; // the draft says it already
    const back = REFERS_BACK.test(unit.text) && units[i - 1]?.doc === unit.doc;
    lines.push({
      unit,
      score:
        1.3 * overlap + 0.5 * share(unit.terms, new Set([...topic, ...said])) + (strong ? 0.4 : 0) + (back ? 0.2 : 0) + (otherPage ? 0.4 : 0) +
        (sections.has(`${unit.doc}:${unit.slice.id}`) ? 0.25 : pages.has(unit.doc) ? 0.1 : 0),
    });
  });
  const best = (list: typeof lines, n: number) => list.sort((a, b) => b.score - a.score).slice(0, n).map((l) => l.unit);
  const missing: Missing[] = best(conflicts, 2).map((unit) => ({ type: "conflict", quote: unit.text, unit }));

  // Numbers and names in the draft that neither a page nor the question gives.
  // A price needs a price behind it, and 20 days needs more than 20 shares. A table cell gets its meaning from its column, so any kind will do there.
  const headings = new Set(units.flatMap((u) => [...u.slice.path, u.slice.title]));
  const known = [
    ...units.flatMap((u) => [...figuresIn(u.full ?? u.text), ...figuresIn(u.columns ?? "")].map((f) => ({ ...f, any: !!u.columns }))),
    ...[...headings, question].flatMap(figuresIn).map((f) => ({ ...f, any: true })),
  ];
  const backed = (f: Figure) => known.some((k) => sameFigure(f, k) && (k.any || !["money", "percent", "time"].includes(f.kind) || k.kind === f.kind));
  const vocabulary = new Set(units.flatMap((u) => [...u.terms, ...u.context, ...u.title, ...(u.full ? termsOf(u.full) : [])]).concat([...termsOf(question)]));
  for (const sentence of sentences) {
    const odd = figuresIn(sentence).find((f) => (f.value > 1 || f.kind === "money" || f.kind === "percent") && !(f.value <= 5 && ABOUT_SOURCES.test(sentence.slice(f.at))) && !backed(f));
    const name = [...sentence.matchAll(/(?<=[\p{L},]\s)\p{Lu}[\p{L}\d]{2,}/gu)].find((m) => [...termsOf(m[0])].every((t) => !vocabulary.has(t)));
    // A reason no page gives.
    const reason = sentence.match(/\b(?:because(?: of)?|due to|owing to|thanks to)\s+(.+?)(?=[,;.](?!\d)|$)/i);
    const invented = reason && !units.some((u) => share(termsOf(reason[1]), u.terms) >= 0.5) && questionTerms(reason[1], "").some((t) => t.length >= 4 && !LOOSE.has(t) && !vocabulary.has(t));
    if (invented && !odd && !name) {
      missing.push({ type: "gap", quote: "", claim: reason[0].trim() });
      continue;
    }
    const at = odd?.at ?? name?.index;
    if (at !== undefined) missing.push({ type: "gap", quote: "", claim: clauseAt(sentence, at) });
  }
  return { missing: missing.slice(0, 8), reread: best(lines, reread) };
}
/** "The two pages disagree" counts the sources, not something a page says. */
const ABOUT_SOURCES = /^\S+\s+(\p{L}+\s+)?(pages?|sources?|sites?|documents?|articles?|answers?)\b/iu;
