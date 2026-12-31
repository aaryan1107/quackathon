// Fixed checks on what an entailment model says about a claim in other words. The model reads meaning well, but it passes
// a dropped condition, another unit or a stronger word. Each check compares one kind of detail, and any difference holds the claim back.
import { words } from "./rank.js";

const has = (list: string) => new RegExp(`\\b(${list})\\b`, "iu");
const ONLY = has("only|solely|exclusively|alone|nobody but|no one but|none but|nothing but");
const CONDITION = has("unless|except|excluding|apart from|other than|besides|outside|without|if|provided|providing|as long as|subject to|depending|depends|until|when|whenever|once|but not");
const POSSIBLE = has("may|might|could|can|able|allowed|permitted|possibly|perhaps|likely|probably|potentially|reportedly|allegedly|believed?|believes|thinks?|thought|expected|estimated|planned|proposed|suggests?|appears?|seems?");
const GUESS = has("might|could|possibly|perhaps|likely|probably|potentially|reportedly|allegedly|believed?|believes|thinks?|expected|estimated|planned|proposed|suggests?|appears?|seems?");
const PART = has("some|most|majority|many|several|few|part|partly|half|often|usually|sometimes|generally|typically|mostly|minority|certain|selected");
const EVERY = has("all|every|each|always|entire|entirely|everyone|everybody|everything|whole|completely|any|both");
const NONE = has("no(?! (?:cost|charge|longer|later|more than|less than|fewer than|one but))|none(?! but)|never|nobody(?! but)|nothing(?! but)");
const DUTY = has("must|shall|required?|requires|obliged|mandatory|obligation|compulsory|needs? to|ha(?:ve|s|d) to");
/** "Under 12" is "younger than 12". */
const ROUGH = has("(?:younger|older|lower|higher|shorter|longer|smaller|larger|greater|below|above) than|below|above|about|around|approximately|roughly|nearly|almost|up to|at least|at most|over|under|more than|less than|fewer than|no more than|maximum|minimum|some");
const CAUSE = /\b(?:because of|because|due to|caused by|as a result of|owing to)\b/i;

/** Words that measure or count time, each with the names it goes by. Two from one row are different amounts. */
const UNITS = [
  ["met(?:re|er)s?", "feet|foot|ft", "kilomet(?:re|er)s?|km", "miles?", "yards?", "inch(?:es)?", "centimet(?:re|er)s?|cm", "millimet(?:re|er)s?|mm"],
  ["celsius|°c", "fahrenheit|°f", "kelvin"],
  ["grams?", "kilograms?|kilos?|kg", "pounds?|lbs?", "ounces?|oz", "tons?", "tonnes?"],
  ["seconds?", "minutes?", "hours?|hourly", "days?|daily", "weeks?|weekly", "months?|monthly", "years?|yearly|annual(?:ly)?", "decades?", "centur(?:y|ies)"],
  ["(?:working|business) days?|weekdays?", "calendar days?|weekends?"],
  ["dollars?|\\$|usd", "euros?|€|eur", "£|gbp", "rupees?|₹|inr", "yen|¥"],
  ["bytes?", "kb|kilobytes?", "mb|megabytes?", "gb|gigabytes?", "tb|terabytes?"],
  ["thousand", "million", "billion", "trillion"],
  ["per ?cent|%", "percentage points?"],
].flat().map((names) => new RegExp(`(?<![\\p{L}])(?:${names})(?![\\p{L}])`, "iu"));
/** Who a statement is about. "Users can" does not follow from "administrators can". */
const ROLES = [
  "admins?|administrators?", "users?", "members?", "customers?|clients?|buyers?|shoppers?", "employees?|staff|workers?", "students?|pupils?", "teachers?", "nurses?", "doctors?|physicians?", "patients?", "managers?",
  "owners?", "guests?", "visitors?", "residents?", "adults?", "child(?:ren)?|kids?", "parents?", "contractors?", "volunteers?", "drivers?", "passengers?", "tenants?", "landlords?",
].map(has);
const NUMBERS = new Map("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").map((w, i) => [w, String(i)]));
for (const [w, n] of Object.entries({ once: 1, twice: 2, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 })) NUMBERS.set(w, String(n));
const numbers = (text: string) =>
  (text.toLowerCase().replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?|\p{L}+/gu) ?? []).flatMap((w) => (/^\d/.test(w) ? [w.replace(/\.0+$/, "")] : (NUMBERS.get(w) ?? [])));
const namesIn = (text: string) => [...text.matchAll(/(?<![.!?]\s|^)\b\p{Lu}[\p{L}\d'’-]*/gu)].map((m) => m[0].replace(/['’]s?$/, "")).filter((n) => n !== "I");

/** What the claim and the sentence disagree about, or undefined. around is the rest of the passage, which may supply a name. */
export function differs(claim: string, sentence: string, around = ""): string | undefined {
  const page = `${sentence} ${around}`;
  const dropped = (r: RegExp, r2 = r) => r.test(sentence) && !r2.test(claim);
  const added = (r: RegExp, r2 = r) => r.test(claim) && !r2.test(sentence);
  const said = new Set(numbers(sentence));
  // "One" is also a pronoun, and "one" for "a" changes nothing.
  if (numbers(claim).some((n) => n !== "1" && !said.has(n))) return "number";
  if (UNITS.some((u) => added(u))) return "unit";
  const known = new Set(words(page));
  if (namesIn(claim).some((n) => words(n).some((w) => !known.has(w)))) return "name";
  if (ROLES.some((r) => r.test(claim) && !r.test(page))) return "who it is about";
  if (dropped(ONLY) || added(ONLY)) return "only";
  if (dropped(CONDITION)) return "condition";
  if (dropped(GUESS, POSSIBLE)) return "certainty";
  if (added(DUTY)) return "obligation";
  if (dropped(PART) || added(EVERY) || (added(NONE) && !/\bnot\b|n['’]t\b/i.test(sentence))) return "how many";
  if (dropped(ROUGH)) return "exact amount";
  if (CAUSE.test(claim) && CAUSE.test(sentence)) {
    const [mine, theirs] = [claim, sentence].map((t) => t.split(CAUSE).map((p) => new Set(words(p))));
    const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
    if (shared(mine[1], theirs[1]) < shared(mine[1], theirs[0])) return "cause";
  }
}

export type Bearing = "supports" | "contradicts" | "unclear";
const SURE = 0.95;
/** The model has to be sure, and the fixed checks have to agree. Everything else stays unclear. */
export function bearing(claim: string, sentence: string, around: string, scores: { support: number; against: number }): { relation: Bearing; held?: string } {
  if (scores.support >= SURE) {
    const held = differs(claim, sentence, around);
    return held ? { relation: "unclear", held } : { relation: "supports" };
  }
  if (scores.against >= SURE) {
    // The model also calls unrelated sentences a contradiction. They have to be about the same thing.
    const said = new Set(words(sentence));
    const mine = [...new Set(words(claim))].filter((w) => w.length > 2);
    if (mine.filter((w) => said.has(w)).length >= mine.length * 0.6 && !namesIn(claim).some((n) => words(n).some((w) => !said.has(w)))) return { relation: "contradicts" };
  }
  return { relation: "unclear" };
}
