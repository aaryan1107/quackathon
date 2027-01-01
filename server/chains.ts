/**
 * Answers a question in two steps when no single page does: "What does the company founded by Mira Chen manufacture?"
 * One page names the company, another says what that company manufactures.
 *
 * Every step is a sentence of a supplied passage that states the relation outright, with the names in the right places.
 * The pages are joined by the name alone. If a step is missing, denied, hedged or names two things, the question stays
 * open and the missing step is given as a question. It reads only what it is handed: no model, no call, nothing stored.
 */
import { missingValue, sentencesOf } from "./evidence.js";
import { isNegated, queryTerms, words } from "./rank.js";
import { admissible, verify, type Passage, type Verified } from "./verdict.js";

export interface Step {
  /** What this step had to establish. */
  ask: string;
  /** The passage and sentence that state it. Without them nothing supplied does. */
  index?: number;
  quote?: string;
  /** The sentence that says who "it" or "she" is. */
  before?: string;
}
export interface Connection {
  question: string;
  status: "connected" | "missing" | "ambiguous" | "conflicting";
  /** The name that joins the two pages. */
  via?: string;
  steps: Step[];
  /** The one-step question that would fill the gap. */
  next?: string;
  /** Only a passage past its expiry states the missing step. */
  outdated?: true;
}
export interface ConnectedClaim {
  /** The claim with the joining name in place of the description. */
  claim: string;
  via: string;
  verdict: Verified["verdict"];
  steps: Step[];
}

// ---------------------------------------------------------------------------------------------- words

interface Token {
  raw: string;
  low: string;
  start: number;
  end: number;
}
const tokensOf = (text: string): Token[] =>
  [...text.matchAll(/['’]s(?![\p{L}\p{N}])|[\p{L}\p{N}]+(?:(?:[.-]|['’](?!s(?![\p{L}\p{N}])))[\p{L}\p{N}]+)*|[^\s]/gu)].map((m) => ({ raw: m[0], low: m[0].toLowerCase().replace("’", "'"), start: m.index, end: m.index + m[0].length }));
const set = (list: string) => new Set(list.split(" "));
const BE = set("is are was were be been being");
const ARTICLE = set("the a an");
const PREP = set("of in on at by for from with to into near as about against between under over after before since during until through within without among behind than like");
/** These never belong to a name or to the words that describe one. */
const FUNCTION = new Set([...PREP, ...BE, ..."and or but nor while where when because if that which who whom whose what how it he she they this these those its his her their has have had do does did not no never can".split(" ")]);
const INSIDE_NAME = set("of the de la le du van von der den del di da &");
const FILLER = /^(?:has|have|had|do|does|did|is|are|was|were|be|been|being|not|never|also|now|still|currently|later|then|first|both|jointly|co|\p{L}+ly)$/u;
const COMPANY = /\s+(?:inc|ltd|llc|plc|corp|corporation|limited|gmbh)\.?$/i;
/** Somebody's view, a plan, a condition or something that is over. Such a sentence is never a step. */
const NOT_PLAIN =
  /\b(?:may|might|could|would|should|will|shall|plan(?:s|ned)?|planning|hop(?:es|ed)|aim(?:s|ed)|intend(?:s|ed)?|wants?|wanted|expect(?:s|ed)|tr(?:ies|ied)|attempt(?:s|ed)|reportedly|allegedly|alleged|supposedly|rumou?red|rumou?rs?|formerly|previously|used to|no longer|almost|nearly|hardly|barely|scarcely|rarely|seldom|nothing|none|no more|any ?more|(?:fewer|less|more)\s+\p{L}+[^.]*\sthan|claim(?:s|ed)?|believ(?:e|es|ed)|said|says|according to|myth|fictional|[Ii]f|[Uu]nless|[Cc]ritics|[Aa]ccording to|[Ff]ormer(?:ly)?|[Rr]eportedly|[Aa]llegedly|[Pp]reviously)\b/u;
/** The next sentence withdraws this one: "This is a common myth." */
const TAKES_BACK =
  /^(?:(?:but|however|yet),? )?(?:(?:this|that|it|the (?:claim|statement|rumou?r|story))\b.*\b(?:myth|false|untrue|wrong|incorrect|mistaken|not true|not the case|rumou?r|hoax|joke|fiction|error|debunked)|(?:this|that)\b.*\b(?:ended|stopped|ceased|no longer|until))\b/i;
/** The sentences that state something outright, as they stand in the text. */
export const plainSentences = (text: string) =>
  sentencesOf(text.replace(/\s+/g, " ")).filter((s, i, all) => !/\?$/.test(s) && !NOT_PLAIN.test(s) && !TAKES_BACK.test(all[i + 1] ?? ""));

const IRREGULAR: Record<string, string> = Object.fromEntries(
  ("write wrote written|build built|make made making|win won winning winner|lead led|sell sold|buy bought|hold held|run ran running|give gave given|take took taken|choose chose chosen|teach taught|pay paid|" +
    "bear born|die died dies|sing sang sung|draw drew drawn|begin began begun|know knew known|grow grew grown|speak spoke spoken|wear wore worn|drive drove driven|breed bred|feed fed|eat ate eaten|find found")
    .split("|")
    .flatMap((g) => g.split(" ").map((w, _, [base]) => [w, base])),
);
const DOES = set("do does did to not never");
/** One key for the forms of a verb. "Founded" is not "found", the past of "find". */
function lemma(word: string, before = ""): string {
  const w = word.toLowerCase().replace(/^co-(?=found)/, "");
  if (/^found(ed|s|ing)$/.test(w) || (w === "found" && DOES.has(before))) return "establish";
  if (IRREGULAR[w]) return IRREGULAR[w];
  const cut = w.length < 5 ? w.replace(/(?<!s)s$/, "") : w.replace(/ie[sd]$/, "y").replace(/(?<=s|sh|ch|x|z)es$|(?:ing|(?<!e)ed)$|(?<!s)s$/, "");
  return cut.replace(/e$/, "").replace(/(\p{L})\1$/u, "$1");
}
const ALIKE = ["establish start", "make manufacture produce", "acquire buy purchase", "base headquarter locate situate", "write author"].map((g) => g.split(" ").map((w) => lemma(w)));
const formsOf = (verb: string, before = "did") => {
  const key = lemma(verb, before);
  return new Set(ALIKE.find((g) => g.includes(key)) ?? [key]);
};

const plain = (name: string) => name.toLowerCase().replace(/[’]/g, "'").replace(/["“”]|\s*\([^)]*\)/g, "").replace(/^the\s+/, "").replace(COMPANY, "").replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => plain(a) === plain(b);
const isCapital = (t?: Token) => !!t && /^[\p{Lu}\p{N}]/u.test(t.raw);

// ------------------------------------------------------------------------------------------ sentences

interface Line {
  index: number;
  quote: string;
  tokens: Token[];
  denied: boolean;
  /** What a pronoun at its start stands for. */
  carried?: { name: string; before: string };
}
interface Name {
  text: string;
  /** The token after it. */
  next: number;
}

/** The name at this position, after an article and plain describing words: "the startup Lumen Works". */
function nameAt(tokens: Token[], from: number, known: string[] = []): Name | null {
  let i = from;
  const skipQuote = () => { if (/^["“”']$/.test(tokens[i]?.raw ?? "")) i++; };
  skipQuote();
  const article = tokens[i]?.low;
  if (ARTICLE.has(article)) i++;
  const first = i;
  for (; i <= first + 5 && tokens[i]; i++) {
    skipQuote();
    if (!tokens[i]) break;
    // A known name is matched whole, whatever its capitals. "Lumen Works Bakery" is another name.
    for (const name of known) {
      const parts = tokensOf(plain(name));
      // A title may begin with the article that was just skipped: "An International Marriage".
      const at = i === first && first > from && parts[0]?.low === article ? first - 1 : ARTICLE.has(tokens[i].low) ? i + 1 : i;
      const end = at + parts.length;
      const next = tokens[end];
      if (parts.every((p, k) => tokens[at + k]?.low === p.low) && next?.raw !== "'s" && next?.raw !== "’s" && next?.raw !== "'" && next?.raw !== "’" && (!isCapital(next) || COMPANY.test(" " + next!.raw)) && !(next?.low === "of" && isCapital(tokens[end + 1]))) {
        const after = /^["”]$/.test(next?.raw ?? "") || (next && COMPANY.test(" " + next.raw)) ? end + 1 : end;
        return { text: name, next: skipBrackets(tokens, after) };
      }
    }
    if (isCapital(tokens[i]) && !FUNCTION.has(tokens[i].low)) break;
    if (!/^\p{Ll}/u.test(tokens[i].raw) || FUNCTION.has(tokens[i].low) || /ing$/.test(tokens[i].low)) break; // "and starring ..."
  }
  const start = i;
  if (!isCapital(tokens[i]) || FUNCTION.has(tokens[i].low)) {
    // No capitals: only a short, definite phrase names something, and only if nothing follows it.
    if (i === first || i - first > 3 || article === "a" || article === "an") return null;
    return { text: tokens.slice(first, i).map((t) => t.raw).join(" "), next: i };
  }
  let end = i + 1;
  for (let j = end; tokens[j]; j++) {
    if (isCapital(tokens[j]) || (/^[.]$/.test(tokens[j].raw) && tokens[j - 1].raw.length === 1 && isCapital(tokens[j + 1]))) end = j + 1;
    else if (!INSIDE_NAME.has(tokens[j].low)) break;
  }
  if (/^['’]s?$/.test(tokens[end]?.raw ?? "")) return null;
  const text = tokens.slice(start, end).reduce((s, t, k, all) => s + (k && t.start > all[k - 1].end ? " " : "") + t.raw, "");
  if (/^["”]$/.test(tokens[end]?.raw ?? "")) end++;
  return { text, next: skipBrackets(tokens, end) };
}
function skipBrackets(tokens: Token[], i: number): number {
  if (tokens[i]?.raw !== "(") return i;
  const close = tokens.findIndex((t, k) => k > i && t.raw === ")");
  return close < 0 ? i : close + 1;
}
/** One name, or several joined by "and". A comma alone starts a remark: "Lagos, Nigeria". */
function namesAt(tokens: Token[], from: number, known: string[]): { names: string[]; next: number } | null {
  const first = nameAt(tokens, from, known);
  if (!first) return null;
  const names = [first.text];
  let next = first.next;
  for (let i = next, list = [...names]; list.length < 8; ) {
    const and = tokens[i]?.low === "and" || (tokens[i]?.raw === "," && tokens[i + 1]?.low === "and");
    if (!and && tokens[i]?.raw !== ",") break;
    const more = nameAt(tokens, i + (tokens[i].raw === "," && and ? 2 : 1), known);
    if (!more || !/\p{Lu}/u.test(more.text) || (!and && ARTICLE.has(tokens[i + 1]?.low))) break;
    list = [...list, more.text];
    i = more.next;
    if (!and) continue;
    // "... Lumen Works and River Labs makes ...": the second name opens a new statement.
    const then = tokens[i];
    if (!then || !/^\p{Ll}/u.test(then.raw) || PREP.has(then.low) || from === 0) {
      names.splice(0, names.length, ...list);
      next = i;
    }
    break;
  }
  return { names, next };
}

function linesOf(row: Passage, index: number): Line[] {
  let topic: { name: string; before: string } | undefined;
  return sentencesOf(row.text.replace(/\s+/g, " ")).flatMap((quote, n, all): Line[] => {
    const tokens = quote.length > 700 ? [] : tokensOf(quote);
    const pronoun = /^(it|he|she|they)$/.test(tokens[0]?.low ?? "");
    const lead = pronoun ? null : nameAt(tokens, 0);
    const line = { index, quote, tokens, denied: isNegated(quote), ...(pronoun && topic ? { carried: topic } : {}) };
    if (!pronoun) {
      // "It" is clear only if the sentence before is about one thing: "X is a company in Pune", not "X beat Y".
      const others = lead ? tokens.slice(lead.next).filter((t, i, all) => isCapital(t) && !/^\d/.test(t.raw) && !/^(in|at|from|on|near|,)$/.test(all[i - 1]?.low ?? "") && !isCapital(all[i - 1])) : [];
      const isA = lead && BE.has(tokens[lead.next]?.low) && ARTICLE.has(tokens[lead.next + 1]?.low);
      topic = lead && (isA || !others.length) ? { name: lead.text, before: quote } : undefined;
    }
    return !tokens.length || /\?$/.test(quote) || NOT_PLAIN.test(quote) || TAKES_BACK.test(all[n + 1] ?? "") ? [] : [line];
  });
}

interface Frame {
  doer: string[];
  thing: string[];
  /** Everything said after the verb. */
  tail: string;
  /** Places and times given with it. */
  where: string[];
}
const isFiller = (t: Token) => FILLER.test(t.low);

/** Who did it and to what, for each place in the sentence where one of these verbs is used. */
function framesOf({ tokens, quote, carried }: Line, verbs: Set<string>, known: string[]): Frame[] {
  const names = (i: number) => (i === 0 && carried ? { names: [carried.name], next: 1 } : namesAt(tokens, i, known));
  const pastRemark = (i: number) => {
    if (tokens[i]?.raw !== ",") return i;
    const close = tokens.findIndex((t, k) => k > i && t.raw === ",");
    return close < 0 ? i : close + 1;
  };
  const starts = tokens.flatMap((t, i) => (i === 0 ? [0] : /^([,;]|and|but|while|where|because)$/.test(t.low) ? [i + 1] : []));
  return tokens.flatMap((t, v): Frame[] => {
    if (!verbs.has(lemma(t.raw, tokens[v - 1]?.low)) || (v > 0 && isCapital(t))) return [];
    if (ARTICLE.has(tokens[v - 1]?.low) || /^(its|his|her|their|of)$/.test(tokens[v - 1]?.low ?? "")) return [];
    let back = v;
    while (back > 0 && isFiller(tokens[back - 1])) back--;
    const helped = tokens.slice(back, v).some((x) => BE.has(x.low));
    const by = byAfter(tokens, v);
    const passive = !/ing$/.test(t.low) && (helped || by > 0);

    let subject: string[] = [];
    for (const s of starts) {
      if (s >= v) break;
      const lead = names(s);
      if (!lead || lead.next > v) continue;
      if ([lead.next, pastRemark(lead.next)].some((i) => i <= v && tokens.slice(i, v).every(isFiller))) {
        subject = lead.names;
        break;
      }
    }
    if (!subject.length && v > 0) subject = sharedSubject(tokens, back, names, passive && !helped);
    // "Founded in 2011 by Mira Chen, Lumen Works makes ..."
    if (!subject.length && v === 0 && by > 0) {
      const comma = tokens.findIndex((x, i) => i > by && x.raw === ",");
      subject = (comma > 0 && namesAt(tokens, comma + 1, known)?.names) || [];
    }
    if (!subject.length) return [];
    let after = v + 1;
    while (tokens[after] && /ly$/.test(tokens[after].low)) after++;
    const tail = quote.slice(t.end).replace(/[.!]$/, "").trim();
    const where = tokens.flatMap((x, i) => (i > v && /^(in|at|near|on)$/.test(x.low) ? [nameAt(tokens, i + 1, known)] : [])).filter((n) => n !== null).map((n) => n.text);
    const other = passive ? (by > 0 ? namesAt(tokens, by + 1, known)?.names : undefined) : namesAt(tokens, after, known)?.names;
    return [passive ? { doer: other ?? [], thing: subject, tail, where } : { doer: subject, thing: other ?? [], tail, where }];
  });
}
/** "directed by", "founded in 2011 by", "written and directed by". */
function byAfter(tokens: Token[], v: number): number {
  for (let i = v + 1; i < Math.min(tokens.length, v + 9); i++) {
    const { low, raw } = tokens[i];
    if (low === "by") return i;
    if (/[;:()]/.test(raw) || BE.has(low) || /^(that|which|who|whose|it|he|she|they)$/.test(low)) return -1;
  }
  return -1;
}
/** The subject of a second verb, or of a describing clause: "X is based in Pune and makes ...", "X is a film directed by ...". */
function sharedSubject(tokens: Token[], back: number, names: (i: number) => { names: string[]; next: number } | null, described: boolean): string[] {
  const lead = names(0);
  const joint = tokens[back - 1]?.low;
  // "X, which makes ..." and "X, founded by ...": the name right before it.
  if (/^(which|who|that)$/.test(joint ?? "") || described) {
    const end = /^(which|who|that)$/.test(joint ?? "") ? back - 1 : back;
    const stop = tokens[end - 1]?.raw === "," ? end - 1 : end;
    for (let s = Math.max(0, stop - 8); s < stop; s++) {
      if (s && (isCapital(tokens[s - 1]) || (INSIDE_NAME.has(tokens[s - 1].low) && isCapital(tokens[s - 2])))) continue;
      if (s && PREP.has(tokens[s - 1].low)) continue;
      const near = isCapital(tokens[s]) ? names(s) : null;
      if (near?.next === stop) return near.names;
    }
    if (!lead || !BE.has(tokens[lead.next]?.low) || !ARTICLE.has(tokens[lead.next + 1]?.low)) return [];
    const between = tokens.slice(lead.next + 2, stop);
    return between.length <= 12 && !between.some((t) => PREP.has(t.low) || /^(which|who|that|whose|;)$/.test(t.low)) ? lead.names : sharedBy(tokens, lead, back);
  }
  return joint === "and" || joint === "," || joint === "but" ? sharedBy(tokens, lead, back) : [];
}
function sharedBy(tokens: Token[], lead: { names: string[]; next: number } | null, back: number): string[] {
  if (!lead || !/^(and|,|but)$/.test(tokens[back - 1]?.low ?? "") || !/^\p{Ll}/u.test(tokens[lead.next]?.raw ?? "")) return [];
  return tokens.slice(lead.next, back).some((t) => /^(which|who|that|whose|while|after|when|because|where|;)$/.test(t.low)) ? [] : lead.names;
}

// ------------------------------------------------------------------------------------------ relations

type Role = "doer" | "thing" | "where";
/** What ties a known name to the one sought: a verb with their places in it, or a noun such as "capital of". */
type Relation = { verbs: Set<string>; known: Role; sought: Role | "any"; noun?: string } | { noun: string };
interface Found extends Step {
  index: number;
  quote: string;
  names: string[];
  denied: boolean;
}

const AGENT: Record<string, string> = { author: "write", winner: "win" };
/** "The founder of X" is whoever founded X. */
const verbOf = (noun: string) => AGENT[noun] ?? (/^\p{L}{2,}(?:[^aeiou]er|[st]or)$/u.test(noun) ? noun.replace(/(er|or)$/, "") : null);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nounFacts(line: Line, noun: string, known: string[]): string[][] {
  const { quote, carried } = line;
  const n = escape(noun).replace(/ /g, "\\s+");
  const out: string[][] = [];
  const nameFrom = (text: string) => namesAt(tokensOf(text), 0, [])?.names;
  const nameBefore = (text: string) => {
    const tokens = tokensOf(text);
    const lead = namesAt(tokens, 0, []);
    return lead && lead.next === tokens.length ? lead.names : undefined;
  };
  for (const k of known) {
    const x = `(?:the\\s+)?["“]?${escape(plain(k))}["”]?(?:\\s*\\([^)]*\\))?`;
    const add = (names?: string[]) => void (names && !names.some((v) => same(v, k)) && out.push(names));
    const own = carried && same(carried.name, k) ? `|^(?:its|his|her|their)` : "";
    const a = quote.match(new RegExp(`(?:(?:^|[,;]\\s|\\band\\s)(?:${x})['’]s?${own}|(?:^|[,;]\\s|\\band\\s)the)\\s+${n}(\\s+(?:of|for|at)\\s+${x}(?![\\p{L}\\p{N}'’]))?\\s*(?:is|was|,)\\s+(.+)$`, "iu"));
    if (a && (!!a[1] || !/^the\s/i.test(a[0].replace(/^([,;]|and)\s+/i, "")) || new RegExp(`^${x}['’]`, "iu").test(a[0]))) add(nameFrom(a[2]));
    const b = quote.match(new RegExp(`^(.+?)\\s*(?:,|\\b(?:is|was|serves as|served as|became))\\s+(?:the\\s+|an?\\s+)?(?:current\\s+|first\\s+)?${n}\\s+(?:of|for|at)\\s+${x}(?![\\p{L}\\p{N}'’]|\\s+\\p{Lu})`, "iu"));
    if (b) add(carried && /^(he|she|it)$/i.test(b[1]) ? [carried.name] : nameBefore(b[1]));
  }
  return out;
}

const MONTH = String.raw`\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b`;
const DAY = String.raw`(?:\d{1,2} ${MONTH} \d{4}|${MONTH} \d{1,2}, \d{4})`;
const IN = String.raw`(?:,? (?:in|at) (\p{Lu}[^–—;()\d]*?))?`;
const LIFE = new RegExp(String.raw`^(?:born (?:\p{Lu}[^–—;()\d]*, )?)?(${DAY})${IN}\s*[–—-]\s*(${DAY})${IN}$`, "u");
const BIRTH = new RegExp(String.raw`^born (?:\p{Lu}[^–—;()\d]*, )?(${DAY})${IN}$`, "u");
/** "Rolf Olsen (26 December 1919 – 3 April 1998)". Only full dates: years alone may be a time in office. */
function lifeFact({ quote, tokens }: Line, verbs: Set<string>, known: string): { tail: string; where: string[] } | null {
  const event = verbs.has("bear") ? 0 : verbs.has("die") ? 1 : -1;
  if (event < 0 || !quote.toLowerCase().startsWith(known.toLowerCase())) return null;
  const inside = quote.slice(known.length).match(/^ \(([^()]{8,160})\)/)?.[1];
  const m = inside && tokens.length ? (inside.match(LIFE) ?? (event ? null : inside.match(BIRTH))) : null;
  return m ? { tail: `${m[1 + 2 * event]}${m[2 + 2 * event] ? ` in ${m[2 + 2 * event]}` : ""}`, where: m[2 + 2 * event] ? [m[2 + 2 * event]] : [] } : null;
}

/** Later on the same page somebody is often called by one part of the name. Not if the page has another name with that part. */
function shortForms(known: string, text: string): string[] {
  const parts = known.replace(/\s*\([^)]*\)/g, "").trim().split(/\s+/);
  if (parts.length < 2 || !text.toLowerCase().includes(plain(known))) return [];
  const others = text.replace(new RegExp(escape(parts.join(" ")), "giu"), " ");
  return [parts[0], parts.at(-1)!].filter((part) => /^\p{Lu}[\p{L}'’-]+$/u.test(part) && !FUNCTION.has(part.toLowerCase()) && !ARTICLE.has(part.toLowerCase()) &&
    !new RegExp(`\\p{Lu}(?:\\.|[\\p{L}'’-]*)\\s+${escape(part)}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${escape(part)}\\s+\\p{Lu}`, "u").test(others));
}

/** The sentences that state the relation for the known name. */
function search(ask: string, relation: Relation, known: string, rows: Passage[]): Found[] {
  return rows.flatMap((row, index) => {
    const forms = [known, ...shortForms(known, row.text)];
    const isKnown = (name: string) => forms.some((f) => same(f, name));
    return linesOf(row, index).flatMap((line): Found[] => {
      const found = (names: string[], carried = true): Found => ({ ask, index, quote: line.quote, ...(carried && line.carried ? { before: line.carried.before } : {}), names, denied: line.denied });
      const out: Found[] = [];
      if (relation.noun) out.push(...nounFacts(line, relation.noun, forms).map((n) => found(n)));
      const life = "verbs" in relation && relation.sought === "where" ? lifeFact(line, relation.verbs, known) : null;
      if (life) out.push({ ...found(life.where), tail: life.tail } as Found);
      if ("verbs" in relation)
        for (const frame of framesOf(line, relation.verbs, forms)) {
          if (!frame[relation.known].some(isKnown)) continue;
          const names = relation.sought === "any" ? (frame.thing.length ? frame.thing : frame.doer) : frame[relation.sought];
          out.push({ ...found(names.filter((n) => !isKnown(n))), tail: frame.tail } as Found);
        }
      return out;
    });
  });
}

// ------------------------------------------------------------------------------------------ questions

const HOLE = "§";
interface Described {
  known: string;
  relation: Relation;
  /** The words of the description, such as "the company founded by Mira Chen". */
  text: string;
  /** What kind of thing it is. */
  kind: string;
  /** The question or claim with a hole where the description was. */
  rest: string;
}
/** Finds a description built around a name, and cuts it out. */
function* descriptions(sentence: string, rows: Passage[]): Generator<Described> {
  const tokens = tokensOf(sentence);
  const texts = rows.map((r) => ` ${r.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `);
  const grounded = (s: string) => texts.some((t) => t.includes(` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `));
  for (let i = 1; i < tokens.length; i++) {
    if (!isCapital(tokens[i]) || (isCapital(tokens[i - 1]) && i > 1)) continue;
    for (let j = Math.min(tokens.length, i + 12); j > i; j--) {
      const known = sentence.slice(tokens[i].start, tokens[j - 1].end);
      // "Yersinia pestis" ends without a capital. "Ana Reyes was" is not a name.
      if (/^["”,?.]$/.test(tokens[j - 1].raw) || tokens.slice(i, j).some((t) => FUNCTION.has(t.low) && !isCapital(t) && !INSIDE_NAME.has(t.low)) || (known.includes("(") !== known.endsWith(")")) || isCapital(tokens[j]) || tokens[j]?.raw === "(" || !(grounded(known) || isCapital(tokens[j - 1]) || known.endsWith(")"))) continue;
      const before = sentence.slice(0, tokens[i].start).replace(/["“]$/, "");
      const after = sentence.slice(tokens[j - 1].end).replace(/^["”]/, "");
      const cut = (from: number, used = ""): Pick<Described, "known" | "text" | "rest"> => ({
        known, text: (sentence.slice(from, tokens[j - 1].end) + used).trim(), rest: sentence.slice(0, from) + HOLE + after.slice(used.length),
      });
      const N = String.raw`((?:\p{Ll}[\p{L}-]*\s+){1,3}?)`;
      const on = (re: string) => before.match(new RegExp(String.raw`\b[Tt]he\s+` + re + "$", "u"));
      const behind = (re: string) => after.match(new RegExp("^" + re, "u"));
      const verb = String.raw`(\p{Ll}[\p{L}-]+)\s+`;
      const good = (w: string) => !FUNCTION.has(w) && !ARTICLE.has(w);
      let m: RegExpMatchArray | null;
      // the company (that was) founded by K, the airline based in K
      if ((m = on(String.raw`${N}(?:(?:that|which|who)\s+(?:is|was|are|were)\s+)?${verb}(by|in|at|near|on)\s+(?:the\s+)?`)) && good(m[2]))
        yield { ...cut(m.index!), kind: m[1].trim(), relation: { verbs: formsOf(m[2]), known: m[3] === "by" ? "doer" : "where", sought: m[3] === "by" ? "thing" : "any" } };
      // the company that acquired K
      if ((m = on(String.raw`${N}(?:that|which|who)\s+${verb}(?:the\s+)?`)) && good(m[2]))
        yield { ...cut(m.index!), kind: m[1].trim(), relation: { verbs: formsOf(m[2], ""), known: "thing", sought: "doer" } };
      // the director of (the film) K
      if ((m = on(String.raw`${N}of\s+(?:the\s+)?(?:(?!(?:of|the|by|in|for)\s)\p{Ll}+\s+){0,2}`)) && !m[1].trim().split(" ").some((w) => FUNCTION.has(w)))
        yield { ...cut(m.index!), kind: "", relation: nounRelation(m[1].trim()) };
      // the country where K was born, the company (that) K founded
      const place = before.match(/\b[Tt]he\s+(\p{Ll}[\p{L}-]*)\s+(?:where|in which)\s+$/u);
      if (place && (m = behind(String.raw`\s+(?:(was|is)\s+)?(\p{Ll}[\p{L}-]+)`)) && good(m[2]))
        yield { ...cut(place.index!, m[0]), kind: place[1], relation: { verbs: formsOf(m[2], ""), known: m[1] ? "thing" : "doer", sought: "where" } };
      const made = before.match(/\b[Tt]he\s+(\p{Ll}[\p{L}-]*)\s+(?:(?:that|which|who|whom)\s+)?$/u);
      if (made && good(made[1]) && (m = behind(String.raw`\s+(\p{Ll}[\p{L}-]+(?:ed|t|d|ght|ote|an|on|es|s))(?=[\s?]|$)`)) && good(m[1]))
        yield { ...cut(made.index!, m[0]), kind: made[1], relation: { verbs: formsOf(m[1], ""), known: "doer", sought: "thing" } };
      // K's founder
      if ((m = behind(String.raw`['’]s?\s+((?:\p{Ll}[\p{L}-]*\s+){0,1}?\p{Ll}[\p{L}-]*)(?=\s)`)))
        yield { ...cut(tokens[i].start, m[0]), kind: "", relation: nounRelation(m[1]) };
    }
  }
}
const nounRelation = (noun: string): Relation => {
  const verb = verbOf(noun);
  return verb ? { noun, verbs: formsOf(verb), known: "thing", sought: "doer" } : { noun };
};

interface Outer {
  relation: Relation;
  /** Words of the question that the passage has to contain too. */
  extra: string[];
}
const EVENTS: Record<string, string> = { "place of birth": "born", birthplace: "born", "date of birth": "born", birthday: "born", "place of death": "died", "date of death": "died" };
/** What the rest of the question asks about the thing in the hole. */
function outer(rest: string): Outer | null {
  const q = rest.trim().replace(/[?.\s]+$/, "");
  const word = String.raw`(\p{Ll}[\p{L}-]+)`;
  const on = (re: string) => q.match(new RegExp("^" + re + "$", "iu"));
  const ok = (w?: string) => !!w && !FUNCTION.has(w.toLowerCase()) && !ARTICLE.has(w.toLowerCase());
  const extra = (s = "") => queryTerms(s).filter((t) => !/^(also|ever|current)/.test(t));
  const WH = String.raw`(?:(?:in|at|on|to|from|for)\s+)?(what|which|who|whom|where|when|how many|how much)\b(.*?)`;
  let m: RegExpMatchArray | null;
  const counted = (m: RegExpMatchArray) => (/^how/i.test(m[1]) ? extra(m[2]) : []);
  const adjunct = (m: RegExpMatchArray) => /^(where|when)$/i.test(m[1]) || /^\s*(city|country|town|village|state|region|year|month|date|day)\s*$/i.test(m[2]);
  if ((m = on(String.raw`${WH}\b(?:does|did|do)\s+${HOLE}\s+${word}(.*)`)) && ok(m[3]))
    return { relation: { verbs: formsOf(m[3]), known: /^(die)$/.test(lemma(m[3])) ? "doer" : "doer", sought: adjunct(m) ? "where" : "thing" }, extra: [...counted(m), ...extra(m[4])] };
  if ((m = on(String.raw`${WH}\b(?:is|was|are|were)\s+(?:the\s+)?(\p{Ll}[\p{L} -]*?)\s+(?:of|for)\s+${HOLE}`)) ?? (m = on(String.raw`${WH}\b(?:is|was|are|were)\s+${HOLE}['’]s?\s+(\p{Ll}[\p{L} -]*?)`))) {
    const noun = m[3];
    if (EVENTS[noun]) return { relation: { verbs: formsOf(EVENTS[noun]), known: EVENTS[noun] === "born" ? "thing" : "doer", sought: "where" }, extra: [] };
    return noun.split(" ").length > 3 || noun.split(" ").some((w) => FUNCTION.has(w)) ? null : { relation: nounRelation(noun), extra: [] };
  }
  if ((m = on(String.raw`${WH}\b(?:is|was|are|were)\s+${HOLE}(?:\s+${word}(.*))?`)) && adjunct(m) && (ok(m[3]) || (!m[3] && /^where$/i.test(m[1]))))
    return { relation: { verbs: formsOf(m[3] ?? "located"), known: "thing", sought: "where" }, extra: extra(m[4]) };
  if ((m = on(String.raw`${WH}\b(?:is|was|are|were)\s+${word}\s+by\s+${HOLE}(.*)`)) && ok(m[3]))
    return { relation: { verbs: formsOf(m[3]), known: "doer", sought: "thing" }, extra: [...counted(m), ...extra(m[4])] };
  if ((m = on(String.raw`${WH}\s+${word}\s+${HOLE}(.*)`)) && ok(m[3]) && /^(what|which|who|how many)$/i.test(m[1]))
    return { relation: { verbs: formsOf(m[3], ""), known: "thing", sought: "doer" }, extra: extra(m[4]) };
  return null;
}

// --------------------------------------------------------------------------------------------- joining

const expired = (r: Passage) => !!r.expiresAt && Date.parse(r.expiresAt) <= Date.now();
/** The distinct names, where "Chen" and "Mira Chen" are one. */
function distinct(names: string[]): string[] {
  const out: string[] = [];
  for (const n of [...new Set(names)].sort((a, b) => b.length - a.length)) if (!out.some((o) => plain(o) === plain(n) || plain(o).endsWith(" " + plain(n)))) out.push(n);
  return out;
}
const step = ({ ask, index, quote, before }: Found): Step => ({ ask, index, quote, ...(before ? { before } : {}) });

/** The one thing the description stands for, if the passages name exactly one. */
function resolve({ known, relation, text, kind }: Described, rows: Passage[]): { via?: string; status: Connection["status"]; steps: Step[] } {
  const all = search(text, relation, known, rows).filter((f) => f.names.length);
  const place = kind.split(" ").at(-1)!;
  const stated = all.filter((f) => !f.denied);
  const denied = all.filter((f) => f.denied);
  let names = distinct(stated.flatMap((f) => f.names));
  if (!names.length) return { status: "missing", steps: [{ ask: text }] };
  if (names.length > 1 && place) {
    // "X is a company" tells which of two names the question means.
    const isKind = (name: string) =>
      rows.some((row, i) => linesOf(row, i).some(({ tokens, denied }) => {
        const lead = nameAt(tokens, 0, [name]);
        return !denied && !!lead && same(lead.text, name) && BE.has(tokens[lead.next]?.low) && ARTICLE.has(tokens[lead.next + 1]?.low) && tokens.slice(lead.next + 2, lead.next + 8).some((t) => t.low === place);
      }));
    const fit = names.filter(isKind);
    if (fit.length === 1) names = fit;
  }
  const first = (name: string) => stated.find((f) => f.names.some((n) => same(n, name) || plain(name).endsWith(" " + plain(n))))!;
  if (names.length > 1) return { status: "ambiguous", steps: distinctSteps(names.map((n) => first(n))) };
  const [via] = names;
  const against = denied.find((f) => f.names.some((n) => same(n, via)));
  if (against) return { status: "conflicting", steps: [step(first(via)), step(against)] };
  return { via, status: "connected", steps: [step(first(via))] };
}
const distinctSteps = (found: Found[]) => found.filter((f, i) => found.findIndex((g) => g.index === f.index && g.quote === f.quote) === i).slice(0, 3).map(step);

/** Questions whose answer is a date, and those whose answer is a place. */
const DATED = /^(when|(in |on )?(what|which) (year|date|month|day))\b|^(what|which) (is|was) (the )?(date|year|day|month) of\b|\bbirthday\b/i;
const PLACED = /^where\b|^(in |at )?(what|which) (city|country|town|village|state|region)\b|^(what|which) (is|was) (the )?(place of|birthplace)\b/i;
/** The part of a sentence that still speaks of the same event: "born in Tenby, where she graduated in 1952" gives no date of birth. */
const sameEvent = (s: string) => s.split(/[,;]?\s+(?:where|who|whose|which|when|while|before|after|until|since|but)\b|[,;]\s*(?:and\s+)?\p{Ll}+ed\b|\s+and\s+(?:he|she|it|they|later|then|\p{Ll}+ed)\b/u)[0];
const withoutDates = (s: string) => s.replace(new RegExp(MONTH, "g"), " ");

/** What a sentence gives for a question with a single right value, to compare two pages by. */
function valueOf(question: string, f: Found & { tail?: string }): string | null {
  const text = f.tail ?? f.quote;
  if (DATED.test(question)) return sameEvent(text).match(/\b(1\d|20)\d\d\b/)?.[0] ?? null;
  if (/^how (many|much)\b/i.test(question)) return text.match(/\d[\d.,]*/)?.[0] ?? null;
  return null;
}

function read(question: string, described: Described, ask: Outer | null, rows: Passage[]): Connection {
  const link = resolve(described, rows);
  if (!link.via) return { question, status: link.status, steps: link.steps };
  const { via } = link;
  const next = described.rest.replace(HOLE, () => via).trim();
  const open: Connection = { question, status: "missing", via, steps: [...link.steps, { ask: next }], next };
  if (!ask) return open;
  const { relation, extra } = ask;
  const all = search(next, relation, via, rows) as (Found & { tail?: string })[];
  const holds = (f: (typeof all)[number]) => {
    const said = new Set(words(f.quote));
    if (!extra.every((w) => said.has(w)) || missingValue(next, [f.quote])) return false;
    if (f.tail === undefined) return f.names.length > 0;
    // "Died at the age of 68" has a number and no date.
    if (DATED.test(next)) return new RegExp(String.raw`\d|${MONTH}`).test(sameEvent(f.tail).replace(/\b(aged?|at the age of)\s+\d+/gi, "")) || /^(In|On) [^,]*\d/.test(f.quote);
    if ("sought" in relation && relation.sought === "where" && PLACED.test(next)) return f.names.some((n) => /\p{L}/u.test(withoutDates(n)));
    return "sought" in relation && relation.sought === "doer" ? f.names.length > 0 : /\p{L}|\p{N}/u.test(f.tail) && !/^(it|them|that|this)\b/i.test(f.tail);
  };
  const stated = all.filter((f) => !f.denied && holds(f));
  if (!stated.length) return open;
  const topics = new Set(words(via));
  const overlap = (a: string, b: string) => queryTerms(a).filter((t) => !topics.has(t) && words(b).includes(t)).length;
  const against = all.find((f) => f.denied && stated.some((s) => overlap(f.tail ?? f.quote, s.tail ?? s.quote)));
  const values = stated.map((f) => ({ f, value: valueOf(next, f) })).filter((x) => x.value);
  const other = values.find((x) => x.value !== values[0].value)?.f;
  const names = "verbs" in relation ? [] : distinct(stated.flatMap((f) => f.names));
  const clash = against ?? other ?? (names.length > 1 ? stated.find((f) => !f.names.some((n) => stated[0].names.some((m) => same(n, m)))) : undefined);
  if (clash) return { question, status: "conflicting", via, steps: [...link.steps, step(values[0]?.f ?? stated[0]), step(clash)] };
  return { question, status: "connected", via, steps: [...link.steps, ...distinctSteps(stated)] };
}

/** Joins two passages to answer the question. Null when it is not a question of this form. */
export function connect(question: string, rows: Passage[]): Connection | null {
  const q = question.replace(/\s+/g, " ").trim();
  if (q.length > 512) return null;
  const blank = (row: Passage) => ({ ...row, text: "-" });
  const usable = rows.map((r) => (admissible(r) && !r.inaccessible ? r : blank(r)));
  const fresh = usable.map((r) => (expired(r) ? blank(r) : r));
  let open: Connection | null = null;
  for (const described of descriptions(q, usable)) {
    // "Who is the founder of X?" is one step.
    if (/^(?:who|what|which(?:\s+\p{L}+)?|where)\s+(?:is|was|are|were)\s+§\W*$/iu.test(described.rest)) continue;
    const ask = outer(described.rest);
    const found = read(q, described, ask, fresh);
    if (found.status !== "missing") return found;
    // "The history of Rome" looks like "the founder of Rome". Without a passage that fills it, say nothing.
    if (!found.via && (!ask || "noun" in described.relation)) continue;
    const outdated = fresh.some((r, i) => r !== usable[i]) && read(q, described, ask, usable).status === "connected";
    if (!open || (found.via && !open.via)) open = outdated ? { ...found, outdated } : found;
  }
  return open;
}

/** Checks a claim about a described thing by naming the thing. The same strict rules decide, and nothing is loosened. */
export function connectClaim(claim: string, rows: Passage[]): ConnectedClaim | null {
  const text = claim.replace(/\s+/g, " ").trim();
  if (text.length > 512) return null;
  const fresh = rows.map((r) => (admissible(r) && !r.inaccessible && !expired(r) ? r : { ...r, text: "-" }));
  for (const described of descriptions(text, fresh)) {
    const { via, steps } = resolve(described, fresh);
    if (!via || !/\p{L}/u.test(described.rest.replace(HOLE, ""))) continue;
    const named = described.rest.replace(HOLE, () => via);
    const { verdict, matches } = verify(named, rows);
    const best = matches.find((m) => m.quote);
    return { claim: named, via, verdict, steps: [...steps, { ask: named, ...(best ? { index: best.index, quote: best.quote } : {}) }] };
  }
  return null;
}
