import { givesOrders, sentencesOf } from "./evidence.js";
import { z } from "zod";
import { isNegated, queryTerms, words } from "./rank.js";
import { closeness, disputes } from "./closest.js";
import { bearing, otherForm, sameTelling, type Bearing } from "./meaning.js";
import type { MeaningModel } from "./neural.js";

export const passage = z.strictObject({
  text: z.string().trim().min(1).max(4096),
  source: z.string().trim().min(1).max(512),
  acquiredAt: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
  quote: z.string().min(1).max(4096).optional(),
  inaccessible: z.boolean().optional(),
  /** Put together from a record's data fields, so it is not a quote. */
  record: z.boolean().optional(),
});
export type Passage = z.infer<typeof passage>;
export function admissible(row: Passage) {
  return (
    ![row.text, row.source, row.quote ?? ""].some(givesOrders) &&
    (!row.acquiredAt ||
      (Date.parse(row.acquiredAt) <= Date.now() &&
        (!row.expiresAt || Date.parse(row.expiresAt) >= Date.parse(row.acquiredAt))))
  );
}
const condition = /\b(only if|unless|except|excluding|but|provided|providing|subject to|if|however|when|for eligible)\b/i;
/** Words that weaken or limit a statement. Dropping one changes what is claimed. */
const LIMITS = new Set("not no never neither nor without between either or may might could should probably possibly reportedly allegedly most some few many almost nearly about up under over least most than per unless except excluding but if however when".split(" "));
const HEDGED = /\b(at least|at most|up to|over|under|about|more|less|fewer|from|nearly|almost|around)\b/i;
const PREPOSITION = /^(on|in|at|during|for|from|since|after|before|until|within|under|by|with)$/;
/** A number after one of these names a thing instead of measuring it. */
const NAMES_A_THING = /^(plan|version|v|phase|chapter|section|page|step|level|room|model|type|class|part|number|no|article|line|route|gate|platform|unit|tier|stage|release)$/;
/** These happen once, so another year contradicts them. */
const ONCE = /\b(founded|established|born|opened|launched|built|died|created|released|acquired|signed|completed|published|designed|written|wrote|invented|discovered|won)\b/i;
const NUMERIC = /^[$€£₹]?\d/;
const SAME: Record<string, string> = { establish: "found", cofound: "found", cannot: "can" };

const PAST: Record<string, string> = { written: "wrote", run: "ran", drawn: "drew", sung: "sang", given: "gave", taken: "took", chosen: "chose" };
/** "X was founded by Y in 1998" and "Y founded X in 1998" say the same thing. A sentence with a second statement is left as it is. */
const active = (s: string) => (s.match(/\b(?:was|were|is|are|by)\b/gi)?.length !== 2 ? s : s.replace(/^(.+?) (?:was|were|is|are) (\w+ed|built|written|won|made|led|sold|bought|held|run|drawn|sung|taught|paid|given|taken|chosen) by (?!\d|(?:the end|next|early|mid|late|noon|midnight|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b)(.+?)((?: (?:in|on|at|during|since) [^,]+)?)$/i, (_, thing, verb, who, when) => `${who} ${PAST[verb.toLowerCase()] ?? verb} ${thing}${when}`));
interface Token {
  key: string;
  raw: string;
}
function tokens(sentence: string): Token[] {
  const plain = active(sentence.trim().replace(/[.!?]+$/, "")).replace(/\bco-founded\b/gi, "founded");
  const list = (plain.match(/[$€£₹]?\d+(?:[.,:]\d+)*%?|\p{L}+(?:['’]\p{L}+)?|,/gu) ?? [])
    .filter((raw) => !/^(a|an|the)$/i.test(raw))
    .map((raw) => {
      if (raw === "," || /^and$/i.test(raw)) return { key: "&", raw };
      const key = NUMERIC.test(raw) ? raw.replace(/(?<=\d),(?=\d{3})/g, "") : LIMITS.has(raw.toLowerCase()) ? raw.toLowerCase() : words(raw).join("");
      return { key: SAME[key] ?? key, raw };
    });
  return list.filter((t, i) => t.key !== "&" || (i > 0 && list[i - 1].key !== "&"));
}
const keys = (list: Token[]) => list.map((t) => t.key).join(" ");
const named = (t?: Token) => !!t && /^\p{Lu}/u.test(t.raw);

/** "On public holidays the office is closed" also reads "the office is closed on public holidays".
 * Only a sentence that states one thing is turned round. With a second statement or a list in it, as in
 * "In Washington, D.C. Ann left and Tom stayed", the moved words would end up beside the wrong name. */
function readings(list: Token[]): Token[][] {
  if (!PREPOSITION.test(list[0]?.raw.toLowerCase() ?? "")) return [list];
  const joints = list.flatMap((t, i) => (t.key === "&" ? [i] : []));
  if (joints.length > 1 || (joints.length && list[joints[0]].raw !== ",")) return [list];
  const turn = (from: number, rest: number) => [...list.slice(rest), ...list.slice(0, from)];
  // A comma shows where the phrase ends.
  if (joints.length) return [list, turn(joints[0], joints[0] + 1)];
  return [list, ...Array.from({ length: Math.min(8, list.length - 2) }, (_, i) => turn(i + 1, i + 1))];
}
/** Somebody's view, a denial or a rumour. The page does not state it itself. */
const DOUBTED =
  /\b(myths?|rumou?r(s|ed)?|hoax|alleg(e|es|ed|edly|ation|ations)|believ(e|es|ed)|thinks?|thought|dream(s|ed|t)|imagin(e|es|ed)|pretend(s|ed)?|den(y|ies|ied)|disput(e|es|ed)|doubt(s|ed)?|supposed(ly)?|purported(ly)?|fictional|claim(s|ed) that|(critics?|opponents?|skeptics?|supporters?|some|many|others|people|defendants?|plaintiffs?) (claim|say|argue|insist|suggest)s?|argu(es|ed)|falsely)\b/i;
const SAID = /\b(said|says|told|according to|insist(s|ed)|suggest(s|ed)|predict(s|ed)|hopes?)\b/i;
/** "According to the handbook" names the source. "According to the defendant" names a person. */
const DOCUMENT = /\baccording to (?:[\p{L}\d'’-]+ ){0,6}?(reports?|handbook|page|policy|policies|guide|manual|documentation|docs|website|site|notice|terms|release|records?|schedule|statute|law|contract|agreement|label|specification|spec|dataset|census|register|study|rules?|post)\b/iu;
/** Left out with the end of a sentence, these take a limit with them: "and Tuesday during August", ", for members". */
const TAIL_LIMIT = /^(provided|providing|subject|during|for|until|till|through|throughout|in|except|with|without|within|to|among|while|after|before|if|when|unless|only)$/i;
/** The sentence with one member of a list or one of two joined statements left out: "on Android and iOS" also says "on iOS". */
function* parts(list: Token[]): Generator<Token[]> {
  yield list;
  if (list.length > 60) return;
  const loses = (from: number, to: number) => list.slice(from, to).some((t) => LIMITS.has(t.raw.toLowerCase()));
  const joints = list.flatMap((t, i) => (t.key === "&" ? [i] : []));
  const listed = joints.some((i) => /^and$/i.test(list[i].raw));
  for (const [at, t] of list.entries()) {
    // "Niigata Prefecture, Japan is ..." names one place. It is not a list, and Japan alone is another subject.
    if (!listed && t.raw === "," && named(list[at - 1]) && named(list[at + 1]) && at === joints[0] && list.slice(0, at).every(named)) continue;
    if (t.key !== "&" || LIMITS.has(list[at + 1]?.raw.toLowerCase())) continue;
    for (let i = 0; i < at; i++) if (!loses(Math.max(0, i - 1), at)) yield [...list.slice(0, i), ...list.slice(at + 1)];
    for (let j = at + 2; j <= list.length; j++) if (!loses(at, j)) yield [...list.slice(0, at), ...list.slice(j)];
  }
  // A member from the middle of a list.
  for (const [n, from] of joints.slice(0, 6).entries()) {
    const to = joints[n + 1];
    if (to === undefined) continue;
    for (let i = 0; i < from; i++) for (let j = to + 2; j <= list.length; j++) if (!loses(Math.max(0, i - 1), from) && !loses(to, j)) yield [...list.slice(0, i), ...list.slice(from + 1, to), ...list.slice(j)];
  }
}

/** Same words in the same places, apart from one quantity. */
function otherValue(claim: Token[], said: Token[], text: string): boolean {
  if (claim.length !== said.length) return false;
  const differ = claim.flatMap((t, i) => (t.key === said[i].key ? [] : [i]));
  const [i] = differ;
  if (differ.length !== 1 || !NUMERIC.test(claim[i].key) || !NUMERIC.test(said[i].key)) return false;
  const before = claim[i - 1];
  if (/^(19|20)\d\d$/.test(claim[i].key) && /^(19|20)\d\d$/.test(said[i].key)) return ONCE.test(text);
  return !(before && (named(before) || NAMES_A_THING.test(before.raw.toLowerCase())));
}

type Relation = "support" | "partial" | "against";
// Compare complete sentences only. Never pass rewrites through list trimming or stemming.
function policyText(s: string) {
  return s.replace(/[.!]$/, "")
    .replace(/\b(?:are|is) not required to\b/g, "need not")
    .replace(/\b(?:are|is) required to\b/g, "must")
    .replace(/\b(are|is) permitted to\b/g, "$1 allowed to")
    .replace(/\bfree of charge\b/g, "at no cost")
    .replace(/\bno more than (?=[$€£₹]?\d)/g, "at most ")
    .replace(/\bper annum\b/g, "per year");
}

/** How one sentence bears on the claim. Null when the words do not settle it. */
function relate(claim: string, sentence: string): Relation | null {
  if (/[?]$/.test(sentence) || /[?]$/.test(claim)) return null;
  const a = policyText(claim), b = policyText(sentence);
  // Tokenization discards operators. Require complete agreement when they carry meaning.
  if (a !== b && /[<>≤≥≠±]|[-−+]\s*[$€£₹]?\d/.test(claim + " " + sentence)) return null;
  const found = a === b && a ? "support"
    : (a.includes(" must ") && b === a.replace(" must ", " need not ")) ||
      (b.includes(" must ") && a === b.replace(" must ", " need not ")) ? "against"
    : process.env.QUACK_REWORDED !== "off" && sameTelling(claim, sentence) ? "support"
    : compare(claim, sentence);
  if (!found || found === "against") return found;
  if (a !== b && otherForm(claim, sentence)) return null;
  if (DOUBTED.test(sentence) && !DOUBTED.test(claim)) return null;
  return SAID.test(sentence) && !SAID.test(claim) && !DOCUMENT.test(sentence) ? "partial" : found;
}
function compare(claim: string, sentence: string): Relation | null {
  const whole = align(claim, sentence);
  // "It is 30 metres deep and safe" when only the depth is stated.
  const first = claim.search(/\s+and\s+/i);
  if (whole || first < 0 || isNegated(claim) || claim.slice(0, first).split(/\s+/).length < 3) return whole;
  return align(claim.slice(0, first), sentence) === "support" ? "partial" : null;
}
function align(claim: string, sentence: string): Relation | null {
  const denied = isNegated(claim) !== isNegated(sentence);
  const target = tokens(claim);
  const said = tokens(sentence);
  const have = new Set(said.map((t) => t.key));
  if (target.filter((t) => !NUMERIC.test(t.key) && t.key !== "&" && !have.has(t.key)).length > 1) return null;
  const claims = readings(target);
  const statements = readings(said);

  if (denied) {
    const bare = (list: Token[]) => keys(list.filter((t) => !/^(not|no|never|do|did|doe)$/.test(t.key)));
    return claims.some((c) => statements.some((s) => bare(c) === bare(s))) ? "against" : null;
  }
  // One of the two may be turned round, never both: together they could move any words.
  const [straight, either] = [new Set([keys(target)]), new Set(claims.map(keys))];
  // Something that happens once happened, whether or not the year is given.
  const undated = ONCE.test(sentence) && !/\b(19|20|1\d)\d\d\b/.test(claim) ? sentence.replace(/,? in 1\d\d\d\b|,? in 20\d\d\b/, "") : sentence;
  if (undated !== sentence) return align(claim, undated);
  let against = false;
  for (const statement of statements) {
    const wanted = statement === said ? either : straight;
    for (const part of parts(statement)) {
      if (wanted.has(keys(part)) || (/^only$/i.test(part[0]?.raw ?? "") && wanted.has(keys(part.slice(1))))) {
        // Something was cut from the end. If it held a limit, the claim is wider than the page.
        const end = part.length ? statement.lastIndexOf(part[part.length - 1]) : -1;
        return statement.slice(end + 1).some((t) => TAIL_LIMIT.test(t.raw)) ? "partial" : "support";
      }
      against ||= !isNegated(claim) && !HEDGED.test(claim) && claims.some((c) => otherValue(c, part, sentence));
    }
  }
  if (against) return "against";
  // Every word of the claim is there in order, but the sentence says more: a condition may have been dropped.
  for (const c of claims)
    for (const s of statements) {
      let at = 0;
      const extra: number[] = [];
      s.forEach((t, i) => (t.key === c[at]?.key ? at++ : extra.push(i)));
      if (at < c.length) continue;
      const otherName = extra.some((i) => named(s[i]) && i > 0 && (named(s[i - 1]) || named(s[i + 1])));
      const otherRate = extra.some((i) => s[i].key === "per");
      if (!otherName && !otherRate) return "partial";
    }
  return null;
}

/** A sentence that opens with a condition belongs to the one before it. */
function statementsIn(text: string): string[] {
  const list: string[] = [];
  for (const s of sentencesOf(text.replace(/\s+/g, " ")))
    if (list.length && /^(except|unless|however|but|excluding|only if|provided)\b/i.test(s)) list.push(list.pop()!.replace(/[.!?]+$/, "") + " " + s[0].toLowerCase() + s.slice(1));
    else list.push(s);
  return list;
}
/** "This does not apply to discounted tickets", said straight after. */
const TAKES_BACK = /^(this|that|these|those|it|they)\b.{0,30}\b(appl(y|ies)|covers?|extends?|holds?|only|unless|except|excludes?|if)\b/i;
/** Says who or what a benefit is for. */
const QUALIFIES = /^(to (qualify|be eligible)|in order to (qualify|be eligible)|eligib(le|ility)\b|only\b)/i;
/** Another sentence of the passage restricts the same thing. */
function restricted(claim: string, others: string[]): boolean {
  const terms = queryTerms(claim);
  const names = tokens(claim).filter((t, i) => i > 0 && named(t)).map((t) => t.key);
  return others.some((s) => {
    if (!condition.test(s) && isNegated(s) === isNegated(claim)) return false;
    const list = tokens(s);
    const has = new Set(words(s));
    const elsewhere = list.some((t, i) => i > 0 && named(t)) && !names.every((n) => list.some((t) => t.key === n));
    return !elsewhere && terms.filter((t) => has.has(t)).length >= Math.max(2, 0.4 * terms.length);
  });
}

export interface Match {
  index: number;
  relation: Relation | "blocked" | "expired";
  /** The sentence that settles it, word for word. */
  quote?: string;
}

export interface Verified {
  claim: string;
  verdict: "SUPPORTED" | "PARTIALLY_SUPPORTED" | "CONTRADICTED" | "CONFLICTING_EVIDENCE" | "INSUFFICIENT_EVIDENCE" | "OUTDATED_EVIDENCE" | "INACCESSIBLE_EVIDENCE";
  matches: Match[];
  /** With INSUFFICIENT_EVIDENCE only: the closest sentences, for the reader to judge. They are not support. */
  nearest?: { index: number; quote: string }[];
  /** With INSUFFICIENT_EVIDENCE only, and experimental: what a local model and fixed checks make of other wording. It never changes the verdict. */
  reading?: Reading;
}
export interface Reading {
  relation: Bearing;
  index?: number;
  quote?: string;
  /** The model took the sentence as support, and a fixed check found this difference. */
  held?: string;
}

/** Reads the sentences closest to the claim. A sentence for and another against leaves it unclear. */
export async function readMeaning(claim: string, rows: Passage[], model: MeaningModel, signal: AbortSignal, count?: (tokens: number) => void): Promise<Reading> {
  const usable = rows.map((row) => admissible(row) && !row.inaccessible && !(row.expiresAt && Date.parse(row.expiresAt) <= Date.now()));
  const near = rows
    .flatMap((row, index) => (usable[index] ? (row.quote ? quoted(row) : statementsIn(row.text)).map((quote) => ({ index, quote, overlap: closeness(claim, quote) })) : []))
    .filter((s) => s.quote.length <= 1000 && !/[?]$/.test(s.quote) && !givesOrders(s.quote))
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, 8);
  if (!near.length || claim.length > 1000) return { relation: "unclear" };
  const scores = await model(claim, near.map((s) => s.quote), signal, count);
  const read = near.map(({ index, quote }, i): Reading => {
    const all = statementsIn(rows[index].text);
    const said = bearing(claim, quote, all.filter((s) => s !== quote).join(" "), scores[i]);
    if (said.relation === "unclear") return { index, quote, ...said };
    if ((DOUBTED.test(quote) && !DOUBTED.test(claim)) || (SAID.test(quote) && !SAID.test(claim) && !DOCUMENT.test(quote))) return { index, quote, relation: "unclear", held: "whose view it is" };
    if (said.relation === "supports" && (TAKES_BACK.test(all[all.indexOf(quote) + 1] ?? "") || restricted(claim, all.filter((s) => s !== quote)))) return { index, quote, relation: "unclear", held: "condition" };
    return { index, quote, ...said };
  });
  const [yes, no] = [read.find((r) => r.relation === "supports"), read.find((r) => r.relation === "contradicts")];
  if (yes && no) return { ...yes, relation: "unclear", held: "another sentence says otherwise" };
  return yes ?? no ?? read.find((r) => r.held) ?? { relation: "unclear" };
}

// Conservative textual alignment. A model may request review but cannot supply a missing citation.
export function verify(claim: string, rows: Passage[]): Verified {
  return { ...judge(claim.replace(/\s+/g, " ").trim().slice(0, 2000), rows), claim };
}
/** The whole sentences a quote was taken from. Half a sentence can say the opposite: "It is a myth that ...". */
function quoted(row: Passage): string[] {
  const all = statementsIn(row.text);
  if (!row.quote) return all;
  const quote = row.quote.replace(/\s+/g, " ").trim();
  const bare = quote.replace(/[.!?]+$/, "");
  const holds = (s: string) => {
    const at = s.indexOf(bare);
    // "$150" is not in "$1500".
    return at >= 0 && !/[\p{L}\p{N}]/u.test(s[at - 1] ?? "") && !/[\p{L}\p{N}]/u.test(s[at + bare.length] ?? "");
  };
  return all.filter((s) => holds(s) || quote.includes(s));
}
function judge(claim: string, rows: Passage[]): Verified {
  const all = rows.map((row) => (admissible(row) && !row.inaccessible ? statementsIn(row.text) : []));
  const matches: Match[] = rows.flatMap((row, index): Match[] => {
    if (!admissible(row)) return [];
    if (row.quote && !row.text.includes(row.quote)) return [];
    const statements = quoted(row);
    const found = statements.flatMap((quote) => {
      const relation = relate(claim, quote);
      return relation ? [{ index, relation, quote }] : [];
    });
    if (!found.length) return [];
    if (row.inaccessible) return [{ index, relation: "blocked" }];
    if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return [{ index, relation: "expired" }];
    const best = (kind: Relation) => found.find((m) => m.relation === kind);
    const support = best("support");
    if (support) {
      const all = statementsIn(row.text);
      const next = all[all.indexOf(support.quote!) + 1];
      if ((next && TAKES_BACK.test(next)) || restricted(claim, all.filter((s) => s !== support.quote))) support.relation = "partial";
    }
    return [support ?? best("partial"), best("against")].filter((m) => m !== undefined);
  });
  // One source supports it. Another may give a different figure for the same thing.
  if (matches.some((m) => m.relation === "support" || m.relation === "partial") && !matches.some((m) => m.relation === "against"))
    rows.forEach((row, index) => {
      if (row.inaccessible || !admissible(row) || matches.some((m) => m.index === index) || (row.expiresAt && Date.parse(row.expiresAt) <= Date.now())) return;
      const quote = quoted(row).find((s) => disputes(claim, s, all[index].filter((x) => x !== s)));
      if (quote) matches.push({ index, relation: "against", quote });
    });
  // "To qualify, the unit must be ..." may stand in another passage. It has to be about the same benefit, not only the same name.
  const fresh = (row: Passage) => !row.expiresAt || Date.parse(row.expiresAt) > Date.now();
  const names = new Set(tokens(claim).filter(named).map((t) => t.key));
  const benefit = queryTerms(claim).filter((t) => !names.has(t));
  const rule = all.flatMap((list, index) => (fresh(rows[index]) ? list : [])).find((s) => QUALIFIES.test(s) && benefit.filter((t) => words(s).includes(t)).length >= Math.max(2, 0.4 * benefit.length));
  if (rule) for (const m of matches) if (m.relation === "support" && m.quote !== rule) m.relation = "partial";
  const has = (kind: string) => matches.some((m) => m.relation === kind);
  const verdict =
    has("against") && (has("support") || has("partial"))
      ? "CONFLICTING_EVIDENCE"
      : has("against")
        ? "CONTRADICTED"
        : has("support")
          ? has("partial") ? "PARTIALLY_SUPPORTED" : "SUPPORTED"
          : has("partial")
            ? "PARTIALLY_SUPPORTED"
            : has("expired")
              ? "OUTDATED_EVIDENCE"
              : has("blocked")
                ? "INACCESSIBLE_EVIDENCE"
                : "INSUFFICIENT_EVIDENCE";
  if (verdict !== "INSUFFICIENT_EVIDENCE") return { claim, verdict, matches };
  // Nothing readable settles it, and one source could not be read.
  const unread = rows.flatMap((row, index): Match[] => (row.inaccessible && admissible(row) ? [{ index, relation: "blocked" }] : []));
  if (unread.length) return { claim, verdict: "INACCESSIBLE_EVIDENCE", matches: unread };
  // The words do not settle it, but a reader may. These are the closest sentences, not support.
  // The best of each passage comes first, so that two sources that disagree are both seen.
  const ranked = all.map((list, index) => (fresh(rows[index]) ? list : []).map((quote) => ({ index, quote, score: closeness(claim, quote) })).filter((x) => x.score >= 0.3).sort((a, b) => b.score - a.score));
  const nearest = [...ranked.flatMap((l) => l.slice(0, 1)).sort((a, b) => b.score - a.score), ...ranked.flatMap((l) => l.slice(1)).sort((a, b) => b.score - a.score)]
    .slice(0, 2)
    .map(({ index, quote }) => ({ index, quote }));
  return { claim, verdict, matches, ...(nearest.length ? { nearest } : {}) };
}
