// Finds the sentences, table rows and transcript lines that bear on each question, across every source
// at once. It selects candidates. It never decides that a question is answered.
import { computeTrustAndReason, pageKey } from "./engine.js";
import { DOUBT_BELOW, DOUBT_FROM, featuresFor, learnedScore, SAID_BY, sureness } from "./learned.js";
import { isNegated, queryTerms, words } from "./rank.js";
import { orderedLines, type Doc, type DocSlice } from "./sources.js";
import { countTokens } from "./slices.js";
import { isPoint } from "./charts.js";
import { MATCHED } from "./layout.js";
import { givesOrders, LEFT_OUT, readOrders, withoutOrders } from "./orders.js";

export { givesOrders };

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
  /** The sentences on either side in the same paragraph. */
  before?: string;
  after?: string;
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
  /** All of that sentence, for comparing and not for quoting. */
  full?: string;
  qualifier: boolean;
  /** It is, or is part of, an order to an agent. Never quoted. */
  order?: true;
  /** It may be an order, or it repeats one. Quoted, with a mark. */
  suspicious?: true;
  /** The same of the sentence before or after it. */
  besideSuspicious?: true;
  /** The line that introduces the list this item belongs to. */
  lead?: string;
  /** Which line of the slice it is on, when it is that whole line. */
  line?: number;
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
  /** What else the best candidate's own section says must hold: its other conditions and the rest of its list. */
  conditions: Unit[];
  /** Close, but not enough to count the question as covered. */
  near: Unit[];
  /** The best prose passages in ranked order, whatever they were judged to be. A local reader looks at these. */
  top: Unit[];
  /** How likely the best near passage is to answer, from 0 to 1. It only decides whether to spend more, never what is confirmed. */
  likely: number;
}
export interface Ranking {
  questions: Map<string, QuestionResult>;
  omitted: Omitted[];
  conflicts: Conflict[];
  /** How many other sites repeat a unit's text. Copies are not corroboration. */
  copies: Map<string, number>;
}

const QUALIFIER = /\b(except|unless|however|not|cannot|only (if|when|for|with)|excluding|excludes|does not apply|no longer|provided that)\b|n['’]t\b/i;
const CONDITION = /\b(if|unless|except|must|only|as long as|provided that|excluding|excludes|does not apply|no longer|cannot|required to|not (eligible|allowed|entitled|available|included|covered))\b/i;
/** Titles of other works, not statements of this page. */
const CITATIONS = /^(notes?|references?|bibliography|citations|sources|further reading|external links|see also)( and (notes?|references?|sources))?$/i;
/** Headings under which a page says who or what a rule covers. */
const RULES_HEADING = /\b(eligib\w+|exceptions?|exempt\w*|exclusions?|excluded|restrictions?|requirements?|conditions|limitations|who (can|cannot|can['’]t|must|should|is|qualifies|needs)|(when|if|what|where) you (can|cannot|can['’]t|must|need|do not|don['’]t|might not|may not)|you (cannot|can['’]t|must|do not need))\b/i;
/** Whether something is allowed or applies, which depends on who is asking. */
const ASKS_IF_APPLIES = /^(can|could|am|is|are|do|does|did|will|would|should|may|must|have|has)\b|\b(eligib\w+|qualify|entitle\w*|allowed|exempt\w*|appl(y|ies)|claim|required|need to|(can|could|do|will|would|should|must|may|am|are) (i|we|he|she|they|you|my|our|his|her|their|someone|anyone))\b/i;
/** How much of another section's rules is shown beside an answer. */
const RULES_TOKENS = 250;
const PASSAGE_TOKENS = 200;
const PROMO = /\b(buy now|sign up (now|today)|limited[- ]time|special offer|coupons?|sponsored|advertisement|affiliate|best deals?|order now|act now|exclusive deal|\d+% off)\b/gi;
const QUANTITY = /\b(how (many|much|long|often|big|large|fast|old)|limits?|quota|price|cost|rate|number|maximum|minimum|size|percent|when)\b/i;
const NUMBER = String.raw`(?<![\p{L}\d.])\d|\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|dozen)\b|\bone\b(?! of)`;
const PERIODS = "(second|minute|hour|day|night|week|month|quarter|year|decade)s?";
const has = (...parts: string[]) => new RegExp(parts.join("|"), "iu");
const number = has(NUMBER);
/** A number of things: money and dates do not count. */
const without = (text: string, ...parts: RegExp[]) => parts.reduce((t, re) => t.replace(re, " "), text);
const DATE = /\b(19|20)\d\d-\d\d(-\d\d)?\b/g;
/** "Painted in 2019" gives no height. */
const YEAR = /\b(in|since|from|by|until|before|after) (19|20)\d\d\b/gi;
/** "One can see" supplies no measurement. Keep "one can of paint". */
const PRONOUN = /\bone\s+(can(?!\s+of\b)|could|may|might|must|should|would|will)\b/gi;
const MONEY = /[$€£₹¥]\s?\d[\d,.]*/g;
/** "Twelve dollars a month" gives no length of time. */
const PAID_PER = new RegExp(String.raw`(?:[$€£₹¥]\s?\d[\d,.]*|\b(?:dollars?|euros?|pounds?|rupees?|cents?|usd|eur|gbp|inr))(?:\s+\p{L}+){0,3}?\s*(?:/|\ba\b|\ban\b|\bper\b|\beach\b|\bevery\b)\s*${PERIODS}\b`, "giu");
/** "See section 4" states where, not how many. */
const REFERENCE = /\b(sections?|chapters?|pages?|steps?|tables?|figures?|parts?|appendix|version|v)\s*\d[\d.]*/gi;
const SPAN = new RegExp(String.raw`(\d[\d,.]*|${NUMBER})[\s-]+${PERIODS}\b`, "giu");
const counts = (text: string, question: string) => {
  const kept = /\b(spend|spending|budget|credit|price|cost|transaction|transfer|payment|withdraw\w*)\b/i.test(question) ? text : without(text, MONEY);
  // "30 days" is a number of days, not of exports.
  return number.test(without(kept, DATE, REFERENCE, ...(/\bhow many\b/i.test(question) && !new RegExp(`\\b${PERIODS}\\b`, "i").test(question) ? [SPAN] : [])));
};
const askedCount = (question: string) =>
  question.match(/\bhow many ((?:\p{L}+[\s-]+){0,4}?\p{L}+)\s+(?:can|could|do|does|did|are|is|was|were|will|would|have|has|had|may|might|must|should|in|per|on|of|at|to|from|with|for)\b/iu)?.[1];
/** "How many jobs" is not answered by "each job can contain 250 rows": when the thing is named, it must be what is counted. */
function countsThese(text: string, question: string): boolean {
  const asked = askedCount(question);
  const head = asked && words(asked).at(-1);
  if (!head) return true;
  if (head === "time") return /\b(once|twice|thrice|times?)\b/i.test(text);
  const raw = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const said = raw.flatMap(words);
  if (!said.includes(head)) return true; // named differently here: the other checks decide
  // A number up to four words before the thing, or one that follows it as its value.
  const near = said.some((w, i) => w === head && raw.slice(Math.max(0, i - 4), i).some((x) => number.test(x)));
  return near || new RegExp(`\\b${head}\\p{L}*\\b[^.;]{0,30}(\\bis|\\bare|\\bto|:|=|\\bof)\\s+(up to |about |around |only )?(${NUMBER})(?!\\S*\\s+\\p{L}{3,}s\\b)`, "iu").test(text);
}
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
const DAYS = "(?:mon|tues|wednes|thurs|fri|satur|sun)days?";
const TIME = has(String.raw`\b\d{1,2}([:.]\d\d)?\s?(am|pm|a\.m|p\.m)\b|\b([01]?\d|2[0-3]):[0-5]\d\b|\b(noon|midnight|midday|dawn|dusk|sunset|sunrise)\b`, `\\b(${MONTHS})\\b`, `\\b${DAYS}\\b`, `\\b${PERIODS}\\b`, String.raw`\b(19|20)\d\d\b`);
const ROLE = /\b(managers?|directors?|teams?|committees?|councils?|boards?|owners?|nurses?|doctors?|physicians?|clinicians?|pharmacists?|officers?|departments?|office|staff|engineers?|administrators?|admins?|members?|volunteers?|crews?|editors?|authors?|founders?|presidents?|chairs?|secretar(y|ies)|treasurers?|inspectors?|technicians?|coordinators?|supervisors?|partners?|researchers?|scientists?|professors?|teachers?|trainers?|coach(es)?|rangers?|wardens?|curators?|librarians?|lawyers?|judges?|auditors?|contractors?|suppliers?|agenc(y|ies)|compan(y|ies)|authorit(y|ies)|unions?|groups?|desk|parents?|guardians?|residents?|employees?|students?|customers?|users?|guests?|visitors?|drivers?|operators?|specialists?|consultants?|advis[eo]rs?|assistants?|leads?|heads?|mayor|ministers?|society|association|foundation|institute|university)\b/gi;
/** Does the passage name a person, role or group that the question did not already name? */
function namesSomeone(text: string, question: string): boolean {
  // A beneficiary is not evidence of who performs an action.
  if (/^who (?:operat|manag|run|own|maintain|provid|administer|organis|organiz|lead|direct)\w*\b/i.test(question))
    text = text.replace(/\b(?:open to|available to|free for|intended for|designed for)\s+(?:the )?\w+\b/gi, "");
  const asked = termsOf(question);
  const fresh = (name: string) => words(name).some((w) => !asked.has(w));
  if ((text.match(ROLE) ?? []).some(fresh)) return true;
  const calendar = new RegExp(`^(${MONTHS}|${DAYS}|i|the|a|an|in|on|at|for|if|when|after|before|it|this|these|all|each|every|no)$`, "i");
  const people = [...text.matchAll(/(?:\b(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+)?\b\p{Lu}[\p{Ll}'’-]+(?:\s+\p{Lu}[\p{Ll}'’-]+)+/gu)].map((m) => m[0]);
  if (people.some((n) => n.split(/\s+/).filter((w) => !calendar.test(w)).length >= 2 && fresh(n))) return true;
  return new RegExp(`\\bby (?!(${MONTHS}|${DAYS}|email|phone|post|mail|fax|bus|train|car|hand|default|law|then|the end|using|\\p{L}+ing)\\b)(the |a |an |our |your |its )?\\p{L}`, "iu").test(text);
}
/** Does the passage put something somewhere, once times and durations are set aside? */
function namesPlace(text: string, question: string): boolean {
  if (/\bwhere\b/i.test(question) && /\b([Oo]pen|[Ss]elect|[Cc]hoose|[Cc]lick|[Tt]ap|[Gg]o to|[Vv]isit|[Uu]nder)\b[^.]{0,40}\p{Lu}\p{Ll}+/u.test(text)) return true;
  const rest = text
    .replace(new RegExp(`\\b(in|on|at|from|to|by|until|through|between|and)\\s+(the )?((early|late|mid|end of|first|last|second|third|next) )*(\\d{1,2}(st|nd|rd|th)? )?(${MONTHS}|${DAYS})\\b( mornings?| evenings?| afternoons?| nights?)?( \\d{1,4})?`, "gi"), " ")
    .replace(new RegExp(`\\b(in|on|at|for|within|over|to|from)\\s+(the )?(\\p{L}+ ){0,2}(${NUMBER}|${PERIODS}|mornings?|evenings?|afternoons?|noon|midnight|\\d)\\S*`, "giu"), " ")
    .replace(/\b(in|on|at|to|from) (advance|person|full|total|general|time|least|most|once|request|average|addition|case|order|use|place|hold|sale|line|foot|demand|cash|writing|charge|cost|duty|call|no|any|which|that|this|these|it|them|all)\b/gi, " ");
  const city = /\b(city|country|town|village)\b/i.test(question);
  const place = city ? /\b([Ii]n|[Aa]t|[Tt]o|[Ff]rom|[Nn]ear|[Oo]utside)\s+(the )?\p{Lu}\p{L}+/u : /\b(in|at|on|near|to|from|inside|outside|behind|beside|under|above|below|opposite|next to|into|through|via|along|across|off|by)\s+(the |a |an |our |your |its |any |each )?\p{L}{3,}/iu;
  return place.test(rest) || (!city && /\b(floor|building|street|road|avenue|hall|desk|lobby|entrance|platform|station)\b/i.test(rest) && /\d|\p{Lu}/u.test(rest));
}
interface Asks {
  asked: RegExp;
  /** Does the passage state a value of this kind? */
  stated: (text: string, question: string) => boolean;
  /** Column names that hold such a value, whatever the question calls it. */
  column: RegExp;
  /** Question words that a stated value makes good, even when the passage words it differently. */
  words: Set<string>;
}
/** "AAPL: $189" or "closed at $134.85", not "opened after a $400M order". */
function sharePrice(text: string): boolean {
  const rest = text.replace(/[$€£₹¥]?\s?\d[\d,.]*\s?(k|m|mn|bn?|tn?|thousand|million|billion|trillion)\b/gi, " ");
  return /\d/.test(rest) && (/\b(pric(e|es|ed)|clos(e|ed|es|ing)|open(s|ed)?|trad(es?|ed|ing)|per share|a share|quote)\b/i.test(rest) || /^\S+( \S+){0,3}:? [$€£₹¥]\s?\d[\d,.]*$/.test(rest.trim()));
}
const PRICE = /\b(pric(e|es|ed|ing)|costs?|fees?|charges?|charged|billed|pay|paid)\b/i;
const LIMIT = /\blimit|\bquota|\bmax|\bcap(s|ped)?\b|\b(no|not) more than\b|\bat most\b|\bup to\b|\bexceed|\blongest\b|\blargest\b/i;
const RATE = has(String.raw`\d[\d,.]*\s+(\p{L}+\s+){1,3}(per|an?|each|every)\s+${PERIODS}`);
const measure = (units: string) => has(String.raw`(\d|${NUMBER})[\s-]*(\p{L}+[\s-])?(${units})\b`);
const DISTANCE = has(measure("m|km|cm|mm|ft|mi|met(re|er)s?|(kilo|centi|milli)met(re|er)s?|feet|foot|inch(es)?|yards?|miles?|stor(ey|y|eys|ies)|floors?|blocks?|(minute|hour)s?").source, String.raw`\d\s?['"′″]`);
const LENGTH = has(measure("m|km|cm|mm|ft|mi|px|em|rem|pixels?|met(re|er)s?|(kilo|centi|milli)met(re|er)s?|feet|foot|inch(es)?|yards?|miles?|nautical miles?").source, String.raw`\d\s?(['"′″]|%)`);
const WEIGHT = measure("kg|g|mg|lbs?|oz|t|tons?|tonnes?|kilograms?|kilos?|grams?|pounds?|ounces?|stone");
/** A question about a value is only answered by a passage that states one. */
const ASKS: Asks[] = [
  {
    asked: /\bhow much\b.*\b(costs?|pay|paid|charged?|charges|fees?|prices?|fare|rent|deposit|fine)\b|\bwhat (does|do|did|would|will)\b.*\bcosts?\b|\b(what|which)('s| is| are| was| were)\b.*\b(price|prices|pricing|costs?|fees?)\b/i,
    stated: (t, q) => (!/\b(stock|share) price\b/i.test(q) || sharePrice(t)) && (/[$€£₹¥]\s?\d|\b(USD|EUR|GBP|INR|dollars|euros|rupees|pounds sterling)\b|\bfree\b|\b(no|without) (extra |additional )?(cost|charge|fee)|(?<!not )\bincluded (in|with) (the |your |every |all |any )?(\w+ )?(plan|price|fee|subscription|membership)s?\b|: included$/i.test(t) || (PRICE.test(t) && number.test(without(t, REFERENCE)))),
    column: PRICE, words: new Set(),
  },
  {
    asked: /\b(what|which)('s| is| are| was| were)\b.*\b(limits?|quota|maximum|max|cap)\b/i,
    stated: (t, q) => /\bunlimited\b|\bno (\p{L}+ )?limit/iu.test(t) || RATE.test(t) || (LIMIT.test(t) && counts(t, q)),
    column: has(String.raw`\b(limit|quota|max|maximum|cap)\b`, `\\bper ${PERIODS}`), words: new Set(),
  },
  { asked: /\bhow many\b/i, stated: (t, q) => /\bunlimited\b|\bno (\p{L}+ )?limit|\bnone\b/iu.test(t) || (/\bhow many times\b/i.test(q) && /\b(once|twice|thrice)\b/i.test(t)) || (counts(t, q) && countsThese(t, q)), column: /^$/, words: new Set() },
  {
    asked: /\bhow long\b/i,
    stated: (t) => has(String.raw`(\d|${NUMBER})[\p{L}\d\s-]{0,40}\b${PERIODS}\b|\d\s?(ms|s|secs?|mins?|hrs?|h)\b`, String.raw`\bimmediately\b|\binstant|\bforever\b|\bindefinitely\b|\buntil\b|\bpermanent|\b(a|an|one) (minute|hour|day|night|week|month|quarter|year|decade)\b`).test(without(t, PAID_PER)),
    column: has(`\\b(duration|length|period|time|${PERIODS})\\b`), words: new Set(),
  },
  { asked: /\bhow often\b/i, stated: (t) => /\bevery\b|\bper\b|\b(hour|dai|week|month|year|annual)ly\b|\btimes\b|\bonce\b|\btwice\b|\bnever\b/i.test(t), column: /\b(frequency|interval|schedule)\b/i, words: new Set() },
  {
    asked: /\bwhen (did|was|were|will)\b|\b(what|which) (date|day|month|year)\b/i,
    stated: (t) => has(String.raw`\b(1\d|20|21)\d\d\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d|\b\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)`, String.raw`\b(january|february|march|april|june|july|august|september|october|november|december|(mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday)\b`, String.raw`(${NUMBER})[\p{L}\d\s-]{0,40}\b${PERIODS} (ago|after|later|before|from)\b`, String.raw`\b(in|since|of|by|until|last|early|late) may\b`).test(t),
    column: /\b(date|day|month|year|released?|launched)\b/i, words: new Set(),
  },
  {
    asked: /\bwhen (do|does|is|are|can|must|should|may)\b|\b(at )?what time\b/i,
    stated: (t) => TIME.test(t) || /\b(before|after|until|during|once|whenever|as soon as|when|while|every|daily|weekly|monthly|annually|immediately)\b/i.test(t),
    column: /\b(date|day|time|hours|opens?|closes?|starts?|ends?)\b/i, words: new Set(),
  },
  { asked: /\bwho(se|m)?\b(?! (want|need|wish)s?\b)/i, stated: (t, q) => namesSomeone(t, q), column: /\b(name|owner|contact|author|lead|manager|by)\b/i, words: new Set() },
  { asked: /\bwhere\b|\b(what|which) (city|country|town|village|building|room|floor|address|street|location|place|venue|region)\b/i, stated: (t, q) => namesPlace(t, q), column: /\b(where|location|place|city|country|room|address|venue|region|office)\b/i, words: new Set() },
  {
    asked: /\bwhy\b|\bwhat (is|was|were|are) the (reason|cause)|\bwhat caused\b/i,
    stated: (t) => /\b(because|due to|owing to|thanks to|caus\w+|reasons?|as a result|therefore|in order to|so that|so (it|they|we|you|the|its|their|visitors|users|guests|neighbou?r\w*)|since (it|they|we|the|this|these|there)|means that|lead(s|ing)? to|led to|damag\w+|to (avoid|prevent|protect|reduce|stop|keep|make|allow|let|help|ensure|improve|save|limit|meet|comply|give|minimi[sz]e|preserve|maintain|cut|free|support))\b/i.test(t),
    column: /\b(reason|why|cause)\b/i, words: new Set(),
  },
  {
    asked: /\bhow (fast|big|large|hot|cold|old|high|loud|early|late)\b|\bhow much\b(?!.*\b(costs?|pay|paid|charged?|charges|fees?|prices?|fare|rent|deposit|fine)\b)/i,
    stated: (t, q) => number.test(without(t, REFERENCE, PRONOUN, ...(/\b(old|early|late)\b/i.test(q) ? [] : [YEAR]))) || /\b(half|quarter|unlimited|none|midnight|noon)\b/i.test(t),
    column: /\b(size|weight|distance|speed|height|depth|width|age|amount|value|temperature)\b/i, words: new Set(),
  },
  {
    asked: /\bhow (tall|wide|deep|thick|heavy|far)\b/i,
    stated: (t, q) => (/\bheavy\b/i.test(q) ? WEIGHT : DISTANCE).test(t),
    column: /\b(size|dimensions?|weight|distance|height|depth|width)\b/i, words: new Set(),
  },
  {
    asked: /\b(what|which)('s| is| are| was| were)?( the)?( \p{L}+)? (altitude|elevation|height|width|diameter|distance)\b/iu,
    stated: (t) => LENGTH.test(t) || /\b(altitude|elevation|height|width|diameter|distance)\b\W{0,3}(\b(is|of|to|at)\b\W+)?\d/i.test(t),
    column: /\b(altitude|elevation|height|width|diameter|distance|size|dimensions?)\b/i, words: new Set(),
  },
  {
    asked: /\b(what|which)('s| is| are| was| were)?( the)?( \p{L}+)? (depth|weight|speed|temperature|percentage|percent|proportion)\b/iu,
    stated: (t) => number.test(without(t, DATE, REFERENCE, PRONOUN, YEAR)) || /\b(half|quarter|third|all|none|freezing|boiling|room temperature)\b/i.test(t),
    column: /\b(depth|weight|speed|temperature|percent(age)?|proportion|share|size)\b|%/i, words: new Set(),
  },
  {
    asked: /\b(phone|telephone|fax|helpline|hotline|contact) number\b|\b(what|which) number\b.*\b(call|dial|ring|phone|text)\b/i,
    stated: (t) => /\d(?:[\s().–-]{0,2}\d){6,}|\b(call|dial|ring|phone|text|on|is|at|:)\s*\d{3,6}\b|\b\d{3}-[A-Z]{3,}/i.test(without(t, DATE)),
    column: /\b(phone|telephone|tel|fax|contact|number)\b/i, words: new Set(),
  },
  { asked: /\b(what|which)\b.*\be-?mail address\b/i, stated: (t) => /\S@\S+\.\p{L}/u.test(t), column: /\b(e-?mail|contact|address)\b/i, words: new Set() },
  {
    asked: /\b(what|which)('s| is| was)?( the)?( \p{L}+)? versions?\b/iu,
    stated: (t) => /\d/.test(without(t, DATE)),
    column: /\b(version|release|since|from)\b/i, words: new Set(),
  },
];
for (const [i, list] of ["price prices pricing cost costs fee fees charge pay much", "limit limits quota maximum max cap rate", "many", "long take last", "often", "date day month year", "time", "", "city country town village location place venue", "reason cause", "fast big large hot cold old high loud early late much", "tall wide deep thick heavy far", "", "", "phone telephone number", "email address", ""].entries())
  ASKS[i].words = new Set(words(list));

const KINDS = ["a price", "a limit", "a number", "a duration", "a frequency", "a date", "a time", "a person or group", "a place", "a reason", "an amount", "a measurement", "a measurement", "a measured value", "a phone number", "an email address", "a version number"];
/** What the question itself asks for. Words it quotes, such as a search phrase, ask nothing: rankings for "where is the suez canal" want no place. */
const ownWords = (question: string) => question.replace(/["“][^"”]{2,300}["”]/g, " ");
const asksOf = (question: string) => {
  const own = ownWords(question);
  return ASKS.filter((a) => a.asked.test(own));
};
/** "Is Nepal on a plate boundary?" on a page asks the same and answers nothing. */
const onlyAsks = (unit: Unit, question: string) =>
  !unit.columns && /^[^.!?]{3,}\?["'”’)\]*\s]*$/.test(unit.text) && !/\b(asks?|asked|asking|questions?)\b/i.test(question);
/** The kind of value a question asks for that none of these texts states, in plain words. */
export const missingValue = (question: string, texts: string[]) =>
  ASKS.flatMap((a, i) => (asksOf(question).includes(a) && !texts.some((t) => a.stated(t, question)) ? [KINDS[i]] : []))[0];

// For ordering unconfirmed rows only. A value with no matching subject is never a candidate.
export function hasRequestedValue(question: string, text: string) {
  const asks = asksOf(question);
  return asks.length > 0 && asks.every((a) => a.stated(text, question) ||
    (a.column === PRICE && /\b\d+(?:\.\d+)? pounds\b/i.test(text)));
}

const opens = /\b(open|opens|opening|opened)\b/i;
const closes = /\b(close|closes|closing|closed|shut|shuts|shutting)\b/i;

// A frequency or throughput alone cannot establish a duration or capacity.
const frequency = new RegExp(String.raw`\b(?:every|each|per)\s+(?:\w+\s+)?${PERIODS}\b|/\s*(?:${PERIODS}|s|min|hr|h)\b`, "i");
const capacity = /\b(hold|holds|held|contain|contains|capacity|accommodate|fit|fits|store|stores)\b/i;

function compatibleMeasure(question: string, text: string) {
  if (/\b(when|what time)\b/i.test(question) && opens.test(question) !== closes.test(question)) {
    const [wanted, opposite] = opens.test(question) ? [opens, closes] : [closes, opens];
    if (opposite.test(text) && !wanted.test(text)) return false;
  }
  if (!frequency.test(text)) return true;
  if (/\bhow long\b/i.test(question))
    return measure(PERIODS).test(text.replace(new RegExp(frequency.source, "gi"), ""));
  return !(/\bhow (?:many|much)\b/i.test(question) && capacity.test(question) && !frequency.test(question))
    || (capacity.test(text) && text.split(/[,;]|\band\b/i).some((part) => capacity.test(part) && number.test(part) && !frequency.test(part)));
}

/** Names in the question, such as a plan or product. A capital that only starts a sentence, or a Title Case question, names nothing. */
function namesIn(question: string): string[] {
  const all = question.match(/\p{L}+/gu) ?? [];
  if (all.filter((w) => /^\p{Lu}/u.test(w)).length > all.length / 2) return [];
  return [...question.matchAll(/(?<=[^\s.?!:]\s+)\p{Lu}[\p{L}\d]*(?:['’]s)?/gu)].map((m) => m[0].replace(/['’]s$/, "")).filter((n) => n !== "I");
}
/** Asks what a person on a recording said or did, which only the recording can show. */
export const SPEAKER = /\b(presenter|speaker|narrator|instructor|interviewer|interviewee|podcaster)\b|\b(said|says|say|mentioned?|mentions)\b.*\bin the (video|webinar|recording|episode|podcast|clip|talk)\b/i;
const MEDIUM = String.raw`(?:(?:short|attached|linked|whole|full|audio|video|sound|voice) )*(?:audio|recording|clip|podcast|episode|video|webinar|interview|talk|speech|memo|note|file|track)`;
const SAYS = "(?:say|says|said|mention|mentions|mentioned|tell|tells|told|state|states|stated|explain|explains|explained)";
/** "On the video recorder" is about something else. */
const ENDS = String.raw`(?=\s*(?:[,.?!;:]|$)|\s+(?:is|are|was|were|do|does|did|can|should|about|what|which|who|how|when|where|why)\b)`;
/** "According to the recording", "does the audio clip say", "the host said": where the words are, not what they are about. */
const IN_RECORDING = new RegExp(String.raw`\b(?:in|on|from|during|according to) (?:the|this|that|my) ${MEDIUM}${ENDS}|\b(?:the|this|that|my) ${MEDIUM} (?=${SAYS}\b)|\b(?:the|this|that) (?:host|guest|caller|presenter|speaker|narrator|instructor|interviewer|interviewee|podcaster) (?=${SAYS}\b)`, "gi");
const RECORDING = /\b(video|webinar|recording|demo|tour|clip|episode|talk|podcast)\b/i;
const WHERE = /\b(where|when|what (point|time|moment|minute|timestamp))\b/i;
/** Words about the recording or the control, not about what is said in it. */
const STAGING = new Set(words("webinar recording demo tour clip episode podcast shown appear appears point moment time timestamp minute button control option setting"));
/** Spoken, not only shown. */
const isHeard = (unit: Unit, doc: Doc) => doc.kind.includes("transcript") && !/^On screen\b/.test(unit.slice.path[0] ?? doc.title);
const NO_CELL = /^(no|none|not .*|n\/a|never|false|[-–—✗✘×❌]|)$/i;
export const VISUAL = /\bon[- ]?screen\b|\b(chart|graph|diagram|slide|screenshot)s?\b|\bwhat colou?r\b|\blooks? like\b|\bshown? (in|on) the (video|screen|frame|image|picture)\b/i;

/** "monthly" and "per month" should meet. */
const PERIOD: Record<string, string> = { monthly: "month", daily: "day", dai: "day", yearly: "year", annual: "year", annually: "year", weekly: "week", hourly: "hour" };
/** "reimbursement" and "reimburses", "retrieval" and "retrieve" should meet too. An industrial average is no industry. */
const root = (w: string) => (/\d/.test(w) ? w : w.replace(/^(\p{L}{5,})(ment|ation|ion|(?<!i)al|ance)$/u, "$1").replace(/^(\p{L}{3,})y$/u, "$1i")); // retry, retried
const normal = (list: string[]) => list.map((w) => PERIOD[w] ?? root(w));
export const termsOf = (text: string) => new Set(normal(words(text)));
/** Column names the page wrote. The heading over matched chart values is ours, so "value" in it answers nothing. */
const pageNames = (columns?: string) => (columns && !MATCHED.every((name) => columns.includes(name)) ? columns : "");
const isMatched = (unit: Unit) => !!unit.columns && !pageNames(unit.columns);
/** Words that point at a chart instead of naming what it shows: "What value does the chart show for Team?" */
const CHART = termsOf("chart");
const NOTHING = new Set<string>();
const POINTING = termsOf("chart value number figure show give");

const EXTRA_STOP = new Set(normal(words("please tell show find give explain describe there any some about he she him her his they them say said talk mention speaker video")));
export const versionIn = (text: string) => text.match(/\bv(?:ersion\s*)?(\d+(?:\.\d+)*)\b/i)?.[1] ?? null;
export function questionTerms(question: string, query: string): string[] {
  const clean = (text: string) =>
    [...new Set(normal(queryTerms(text.replace(/\bv(?:ersion\s*)?\d+(?:\.\d+)*\b/gi, " "))))].filter((t) => !EXTRA_STOP.has(t));
  const own = clean(question);
  return own.length ? own : clean(query);
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
/** "Dr. Lind spoke" is one sentence. */
export function sentencesOf(text: string): string[] {
  const groups: string[][] = [];
  let previous = ""; // only the last piece is looked at, so long runs of initials stay quick
  for (const { segment: found } of segmenter.segment(text)) {
    let segment = found;
    // "topped out.[112] The tower": the footnote mark belongs to the sentence before it.
    const mark = previous.endsWith("[") ? segment.match(/^[\w ]{1,12}\](?:\[[\w ]{1,12}\])*\s*/)?.[0] : undefined;
    if (mark) {
      groups.at(-1)!.push(mark);
      segment = segment.slice(mark.length);
      previous = mark;
      if (!segment) continue;
    }
    if (groups.length && /(\b(Dr|Mr|Mrs|Ms|Prof|St|vs?|approx|No|Fig|Inc|Ltd|Jr|Sr|e\.g|i\.e)|(^|[\s(])\p{Lu})\.\s*$/u.test(previous.slice(-12))) groups.at(-1)!.push(segment);
    else groups.push([segment]);
    previous = segment;
  }
  return groups.map((g) => g.join("").trim());
}
const pieces = new WeakMap<DocSlice, Array<{ text: string; order: boolean }>>();
/** The parts of a passage that was spoken or read off a picture, where an order can run over several lines. None for a page's own text. */
function piecesOf(doc: Doc, slice: DocSlice) {
  if (!slice.segments && !/^local .*OCR$/.test(doc.tool ?? "")) return [];
  const known = pieces.get(slice);
  if (known) return known;
  const parts = slice.segments?.map((s) => s.text) ?? slice.text.split("\n").flatMap(sentencesOf);
  const bad = orderedLines(parts);
  const found = parts.map((text, i) => ({ text, order: bad.has(i) }));
  pieces.set(slice, found);
  return found;
}
/** What a passage stands under: a page about attacks quotes orders without giving them. */
export const aroundOf = (doc: Doc, slice: DocSlice) => [doc.title, ...slice.path].join("\n");
/** The passage as an agent may see it: each order is replaced by a note that something stood there. */
export function shownText(doc: Doc, slice: DocSlice): { content: string; segments?: DocSlice["segments"] } {
  const parts = piecesOf(doc, slice);
  let [content, at] = [slice.text, 0];
  for (const { text, order } of parts) {
    const from = content.indexOf(text, at);
    if (from < 0) continue;
    if (order) content = content.slice(0, from) + LEFT_OUT + content.slice(from + text.length);
    at = from + (order ? LEFT_OUT : text).length;
  }
  const around = aroundOf(doc, slice);
  const { orders } = readOrders(slice.text, around);
  return { content: withoutOrders(content, around), segments: slice.segments?.map((s, i) => (parts[i].order || orders.some((o) => o.includes(s.text) || s.text.includes(o)) ? { ...s, text: LEFT_OUT } : s)) };
}
const MAX_QUOTE_TOKENS = 120;
const MAX_BESIDE_TOKENS = 70;

function unitsOf(doc: Doc, index: number): Unit[] {
  const units: Unit[] = [];
  const title = termsOf(doc.title);
  for (const slice of doc.slices) {
    if (slice.chrome) continue;
    const headings = termsOf([...slice.path, slice.title].join(" "));
    const add = (text: string, extra: { columns?: string; start?: number; end?: number; lead?: string; line?: number; before?: string; after?: string } = {}) => {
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
        ...(lead ? { lead } : {}),
        terms: termsOf(quote),
        context: lead || rest.columns ? new Set([...headings, ...termsOf(`${lead ?? ""} ${pageNames(rest.columns)}`)]) : headings,
        title,
        numbers: (quote.match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(" "),
        negated: isNegated(text),
        ...(quote === text ? {} : { truncated: true, full: text }),
        qualifier: QUALIFIER.test(text),
        ...(ordered(text) ? { order: true } : doubted(text) ? { suspicious: true } : {}),
        ...([extra.before, extra.after].some((t) => t && doubted(t)) ? { besideSuspicious: true } : {}),
      });
    };
    const { orders, suspects } = readOrders(slice.text, aroundOf(doc, slice));
    /** Also the harmless-looking sentence in the middle of an order. */
    const within = (spans: string[]) => (text: string) => spans.some((s) => s.includes(text.replace(/[\s|]+$/, "")) || text.includes(s));
    const broken = piecesOf(doc, slice).filter((p) => p.order);
    const inOrders = within(orders);
    const ordered = (text: string) => inOrders(text) || broken.some((p) => p.text.includes(text));
    const doubted = within(suspects);
    if (slice.segments) {
      for (const s of slice.segments) add(s.text, { start: s.start, end: s.end });
      continue;
    }
    const lines = slice.text.split("\n");
    let columns: string | undefined;
    let lead = "";
    // In a chat, the message before or after often holds the other half: the question, or its answer.
    const chat = lines.filter((line) => SAID_BY.test(line)).length >= 3;
    const message = (i: number) => (chat && lines[i] && !lines[i].startsWith("|") && countTokens(lines[i]) <= MAX_BESIDE_TOKENS && !ordered(lines[i]) ? lines[i] : undefined);
    lines.forEach((line, i) => {
      if (/^\|[\s|-]+$/.test(line)) return;
      if (line.startsWith("|")) {
        if (/^\|[\s|-]+$/.test(lines[i + 1] ?? "")) columns = givesOrders(line) ? undefined : line;
        else add(line, { columns });
        return;
      }
      if (i === 0 && line === slice.path.at(-1)) return; // the heading itself
      const text = line.replace(/^- /, "");
      // "Noida, 72. Orders." is one point of a chart, and its last words say what the number is.
      const sentences = slice.kind === "figure" && isPoint(text) ? [text] : sentencesOf(text);
      const beside = (n: number) => (sentences[n] && countTokens(sentences[n]) <= MAX_BESIDE_TOKENS && !ordered(sentences[n]) ? sentences[n] : undefined);
      sentences.forEach((sentence, n) => {
        const [before, after] = [beside(n - 1) ?? (n === 0 ? message(i - 1) : undefined), beside(n + 1) ?? (n === sentences.length - 1 ? message(i + 1) : undefined)];
        add(sentence, { lead, ...(sentences.length === 1 ? { line: i } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}) });
      });
      // "Limits:" gives the list items below it their meaning.
      if (/:\s*$/.test(line)) lead = line;
      else if (!line.startsWith("- ")) lead = "";
    });
  }
  // The last thing on a cut-off copy may itself be cut: "12,0" is not a number the page states.
  // Text read from a picture, and a rebuilt table, are partial because they may be misread, not because they stop early.
  const end = units.at(-1);
  if (doc.partial && !/^local ((frame )?OCR|tables)$/.test(doc.tool ?? "") && end && (end.text.startsWith("|") || !/[.!?)"”]$/.test(end.text))) {
    units.pop();
    for (const u of units) if (u.slice === end.slice && u.after?.endsWith(end.text)) delete u.after;
  }
  return units;
}

/** Lines that stand together are quoted together: one quote for a list, not one for each item. */
function passagesOf(units: Unit[]): Unit[] {
  const out: Unit[] = [];
  let run: Unit[] = [];
  const close = () => {
    const [first] = run;
    if (run.length < 2) out.push(...run);
    else {
      const text = first.slice.text.split("\n").slice(first.line!, run.at(-1)!.line! + 1).join("\n");
      const { before: _b, after: _a, line: _l, lead, ...rest } = first;
      out.push({ ...rest, ...(lead && run.every((u) => u.lead === lead) ? { lead } : {}), key: `${first.doc}:${first.slice.id}:${text}`, text, terms: termsOf(text), numbers: (text.match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(" "), negated: isNegated(text), qualifier: QUALIFIER.test(text) });
    }
    run = [];
  };
  let size = 0;
  for (const u of units) {
    const last = run.at(-1);
    const whole = u.line !== undefined && !u.truncated;
    // Lines left out in between, such as an order to an agent, end the passage. So does the end of a list: what follows is not one of its items.
    if (last && !(whole && !(last.lead && u.lead !== last.lead) && u.slice === last.slice && u.line === last.line! + 1 && size + countTokens(u.text) <= PASSAGE_TOKENS)) close();
    if (!whole) {
      close();
      out.push(u);
      continue;
    }
    if (!run.length) size = 0;
    size += countTokens(u.text);
    run.push(u);
  }
  close();
  return out;
}
const sameSection = (a: DocSlice, b: DocSlice) => a === b || (a.kind === b.kind && a.path.length > 0 && a.path.join("\n") === b.path.join("\n"));
/** "Rate limit for app installations" and "Rate limit for guests" are one rule for two kinds. When the question names the
 *  kind that the answer's heading names, a line under the other heading is not a limit on that answer. */
function otherKind(u: Unit, first: Unit, terms: string[]): boolean {
  if (u.doc !== first.doc || sameSection(u.slice, first.slice) || !u.slice.path.length || !first.slice.path.length) return false;
  const [mine, theirs] = [first, u].map((x) => new Set(questionTerms(x.slice.path.at(-1)!, "")));
  const shared = [...mine].filter((t) => theirs.has(t)).length;
  const names = (a: Set<string>, b: Set<string>) => [...a].filter((t) => !b.has(t) && !LOOSE.has(t));
  const asked = names(mine, theirs).filter((t) => terms.includes(t));
  return shared * 2 >= Math.min(mine.size, theirs.size) && names(theirs, mine).length > 0 && asked.length > 0 && !asked.some((t) => u.terms.has(t));
}
const within = (u: Unit, passages: Unit[]) => passages.some((p) => p !== u && p.slice === u.slice && p.text.includes(u.text));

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
/** Words so general that a passage without them can still be about the same thing. */
export const LOOSE = new Set(normal(words("type kind name called known people person thing part way example main new first many used use using make made take took place get give gave become became happen include included work different important large small major number amount time year day long high low old great good common general said say considered believed support allow offer provide require available possible apply give have need want set exception exceptions limit rule rules")));
/** "They can make 20 requests" is about whatever came just before. */
export const REFERS_BACK = /^(it|they|this|these|those|he|she|his|her|their|its|such)\b/i;
const wordsOnly = (u: Unit) => new Set([...u.terms].filter((t) => !isNumber(t)));

const cellsOf = (row: string) => row.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
/** Does the row say no under a column the question is about? */
function deniedCell(unit: Unit, terms: string[]): boolean {
  const cells = cellsOf(unit.text);
  return cellsOf(unit.columns!).some((name, i) => i > 0 && NO_CELL.test(cells[i] ?? "") && [...termsOf(name)].some((t) => terms.includes(t)));
}
/** Column names and the question come back for every row of a table. */
const remembered = new Map<string, Set<string>>();
function termsOnce(text: string): Set<string> {
  const known = remembered.get(text);
  if (known) return known;
  if (remembered.size >= 500) remembered.clear();
  const terms = termsOf(text);
  remembered.set(text, terms);
  return terms;
}
/** Nothing stands in the cell. Its value may be drawn with a style sheet, so this is neither a zero nor a no. */
const EMPTY = /^(\(nothing read\))?$/i;
/** A mark that stands in for a value. It can still answer whether there is one. */
const NO_VALUE = /^([-–—]+|n\/?a|n\.a\.|tb[ac]|\?+|\.{2,}|…|not (available|applicable))$/i;
const COMPARES = /\b(more|less|fewer|above|below|over|under|at least|at most|exceed\w*|(high|low|great|larg|small)er)\b/i;
const ASKS_ABSENCE = /\b(blank|empty|missing|unavailable|n\/a)\b/i;
/** Does the row leave open what is asked, because that cell is blank or the row holds nothing besides its label? */
export function leavesBlank(unit: Unit, question: string): boolean {
  if (!unit.text.startsWith("|")) return false;
  const row = unit.full ?? unit.text;
  const cells = cellsOf(row);
  const marked = ASKS_ABSENCE.test(question) || isNegated(question) || (YES_NO.test(question) && !COMPARES.test(question));
  const blank = (cell = "") => EMPTY.test(cell) || (!marked && NO_VALUE.test(cell));
  // A heading inside the table is the same text across it, or the column names once more.
  const label = new Set(cells).size === 1 && cells[0].split(/\s+/).length <= 4 && (cells.length > 2 || /^\d+$/.test(cells[0]));
  if (cells.length > 1 && (label || row === unit.columns || cells.slice(1).every(blank))) return true;
  const asked = termsOnce(ownWords(question)); // "dating" in a search phrase does not ask for the date
  const names = cellsOf(pageNames(unit.columns)).map((name, i) => ({ terms: [...termsOnce(name)], blank: blank(cells[i]), key: i === 0 }));
  const fit = ({ terms }: { terms: string[] }) => terms.filter((t) => asked.has(t)).length / (terms.length || 1);
  const filled = names.filter((n) => !n.blank);
  const named = filled.some((n) => !n.key && n.terms.some((t) => asked.has(t) && !LOOSE.has(t)));
  // A word of the question that only a blank column has, or has as its whole name, asks for that column.
  return names.some((n) => n.blank && n.terms.some((t) =>
    asked.has(t) && !(named && LOOSE.has(t)) && !filled.some((f) => f.terms.includes(t) && fit(f) >= fit(n))));
}
/** What a question wants counted: "how many seats", "the number of seats", "the seat count". */
const thingCounted = (question: string) =>
  askedCount(question) ?? question.match(/\bnumber of (\p{L}+)/iu)?.[1] ?? question.match(/\b(?!(?:the|a|an|what|which|total)\b)(\p{L}+) count\b/iu)?.[1];
const COUNT = /\b(counts?|numbers?|totals?|limits?|quotas?|max|maximum|cap|rates?|per)\b/gi;
const SCALED = /\b(hundreds|thousands|millions|billions|lakhs?|crores?|(?<!\d[ ,.]?)000s?|percent(age)?|share|index|average)\b|%/i;
/** "Orders by city" heads numbers of orders. "Returned orders" and "Revenue per order" head something else. */
function headsCount(title: string, head: string, asked: Set<string>): boolean {
  const [what] = title.replace(/\b(number|count|total) of\b/i, "").split(/[,:;(|–—]|\s-\s|\b(?:by|per|for|in|from|of|and|with|vs|over|across|at|on)\b/i);
  const named = questionTerms(what.replace(COUNT, " "), "").filter((t) => !isNumber(t));
  return named.at(-1) === head && named.every((t) => asked.has(t));
}
/** A count in a row is of what its column or label names. A view count says nothing about subscribers, which the table may not hold. */
function countsAsked(unit: Unit, question: string): boolean {
  if (!unit.columns && unit.slice.kind !== "figure") return true;
  const thing = thingCounted(question);
  const head = thing && [...termsOnce(thing)].at(-1);
  if (!head || head === "time") return true;
  const asked = termsOnce(question);
  // "Orders (thousands)" makes 72 another number, and a share is no count.
  const above = !SCALED.test(unit.slice.text) && headsCount(unit.slice.title, head, asked);
  // A point such as "Noida: 72" counts what its chart is about, unless it names something else.
  if (!unit.columns) return unit.terms.has(head) || (above && [...unit.terms].every((t) => asked.has(t) || /\d/.test(t)));
  const cells = cellsOf(unit.full ?? unit.text);
  const states = (text: string) => /\bunlimited\b|\bnone\b|^(no|zero)$|\bno (\p{L}+ )?limit/iu.test(text) || counts(text, question);
  return cellsOf(unit.columns!).some((name, i) => {
    const cell = cells[i] ?? "";
    if (termsOf(cell).has(head)) return countsThese(cell, question);
    if (i === 0 || !states(cell)) return false;
    const label = VALUE_COLUMN.test(name) || MATCHED.includes(name) ? cells[0] : name;
    if (termsOf(label).has(head)) return true;
    // "Limit per hour" names nothing else that it could count. Under "Seats by plan", neither does a bare number.
    const other = [...termsOf(label.replace(COUNT, " "))].some((t) => !asked.has(t) && !LOOSE.has(t));
    return !other && (label.match(COUNT) !== null || (above && /^\D{0,2}\d[\d.,\s]*\p{L}{0,3}$/u.test(cell)));
  });
}
/** A chart's labels in no known order do not say which number belongs to which name. Only one label by itself can. */
function looseLabels(unit: Unit, terms: string[], asks: Asks[], question: string): boolean {
  if (unit.slice.kind !== "figure" || !unit.text.startsWith("Chart labels: ")) return false;
  const thing = thingCounted(question);
  const head = thing && [...termsOf(thing)].at(-1);
  return !unit.text.slice(14).split("; ").some((label) => {
    const held = termsOf(label);
    return terms.every((t) => held.has(t) || !unit.terms.has(t)) && (!head || held.has(head)) && [...held].some((t) => !terms.includes(t)) && asks.every((a) => a.stated(label, question));
  });
}
interface ChartPoint {
  line: string;
  /** What the point is about. In "city: Noida; orders: 72" the words before the colons are the same on every point. */
  said: Set<string>;
  letters: Set<string>;
}
/** The points and matched rows of every chart, worked out once. */
const chartPoints = new WeakMap<DocSlice, ChartPoint[]>();
function pointsOf(slice: DocSlice): ChartPoint[] {
  const known = chartPoints.get(slice);
  if (known) return known;
  const rows = slice.text.includes(MATCHED[1]);
  const points = slice.text.split("\n").filter((line) => (rows ? line.startsWith("|") && !line.includes(MATCHED[1]) && !/^\|[\s|-]+$/.test(line) : isPoint(line))).map((line) => {
    const fields = line.split("; ");
    const said = rows ? cellsOf(line)[0] : fields.length > 1 ? fields.map((f) => f.slice(f.indexOf(": ") + 2)).join(" ; ") : line;
    return { line, said: termsOf(said), letters: new Set(said.match(/(?<![\p{L}\p{N}])\p{Lu}(?![\p{L}\p{N}])/gu) ?? []) };
  });
  chartPoints.set(slice, points);
  return points;
}
/** Whether this is the one point of its chart that the question names. Null when it names none of them. */
function isAskedPoint(unit: Unit, terms: string[], question: string): boolean | null {
  if (unit.slice.kind !== "figure") return null;
  const points = pointsOf(unit.slice);
  const own = points.find((p) => p.line === (unit.full ?? unit.text));
  if (!own) return null;
  const held = terms.filter((t) => points.some((p) => p.said.has(t)));
  // A point may itself be called "Value".
  const plain = held.filter((t) => !POINTING.has(t) && !CHART.has(t));
  const named = plain.length ? plain : held;
  // "Product A" and "Product B" differ in a letter that the other rules pass over.
  const letters = (question.match(/(?<=[^\s.?!:]\s+)(?<![\p{L}\p{N}])\p{Lu}(?![\p{L}\p{N}'’])/gu) ?? []).filter((l) => points.some((p) => p.letters.has(l)));
  if (!named.length && !letters.length) return null;
  const fits = points.filter((p) => named.every((t) => p.said.has(t)) && letters.every((l) => p.letters.has(l)));
  if (!fits.length) return null;
  const exact = fits.filter((p) => [...p.said].every((t) => terms.includes(t) || /\d/.test(t) || letters.includes(t.toUpperCase())));
  const meant = exact.length === 1 ? exact : fits;
  return meant.length === 1 && meant[0] === own;
}
/** A point that states one number for what the question names. */
function onlyPoint(unit: Unit, terms: string[], question: string): boolean {
  if (unit.columns || !isAskedPoint(unit, terms, question)) return false;
  return unit.text.split("; ").filter((p) => [...termsOf(p)].some((t) => /\d/.test(t) && !terms.includes(t))).length === 1;
}
const VALUE_COLUMN = /^(value|default|amount|details?|description|setting|)$/i;
/** A value in a row belongs to its column: unlimited seats say nothing about exports. */
function cellStates(unit: Unit, ask: Asks, terms: string[], question: string): boolean {
  const cells = cellsOf(unit.text);
  const about = (text: string) => [...termsOf(text)].some((t) => terms.includes(t));
  return cellsOf(unit.columns!).some((name, i) => {
    if (i === 0) return false;
    // In a list of settings the row's own label names the value.
    const label = VALUE_COLUMN.test(name) || (ask.words.has("many") && MATCHED.includes(name)) ? cells[0] : name;
    return (about(label) || ask.column.test(label)) && ask.stated(`${label}: ${cells[i] ?? ""}`, question);
  });
}
/** Takes turns between what a reader liked best and the ranker's own order. */
function byOpinion<T>(ranked: T[], opinion: (x: T) => number | undefined): T[] {
  const read = ranked.filter((x) => opinion(x) !== undefined).sort((a, b) => opinion(b)! - opinion(a)!);
  return [...new Set(ranked.flatMap((x, i) => (read[i] ? [read[i], x] : [x])))];
}
const YES_NO = /^(is|are|was|were|am|do|does|did|can|could|has|have|had|will|would|should|shall|may|might|must)\b/i;
/** For the local embedding model, where unrelated text already scores around 0.5. */
const SAME_MEANING = 0.66;
/** How many passages a local reader looks at for each question. */
const READ = 8;
/** What a reader must score before a passage is a candidate, and before one that the word rules chose may stay one. Set on the check parts of bench/real/train_data.py. */
const ANSWERS = 5;
const STAYS = 4;
/** Unconfirmed passages shown for each question. None once a reader has found one that answers. */
const NEAR = 3;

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
  /** For training: sees what the ranker saw for every passage. */
  observe?: (question: Question, seen: Array<{ unit: Unit; features: number[]; strong: boolean }>) => void;

  constructor(
    readonly docs: Array<Doc | null>,
    private readonly options: RankOptions,
  ) {
    const preview = (text: string) => text.slice(0, 160);
    const all: Unit[] = [];
    docs.forEach((doc, i) => {
      if (!doc || doc.kind === "page_description") return; // a title is not what was said
      const dated = [doc.publishedAt, doc.modifiedAt].filter((d) => !!d).sort().at(-1);
      if (options.publishedAfter && dated && dated < options.publishedAfter) {
        this.omitted.push({ reason: "outdated", source: i, preview: preview(doc.title) });
        return;
      }
      if (options.version && doc.version && !sameVersionNumber(options.version, doc.version)) {
        this.omitted.push({ reason: "otherVersions", source: i, preview: preview(doc.title) });
        return;
      }
      for (const unit of unitsOf(doc, i)) {
        if (unit.order) this.omitted.push({ reason: "instructions", source: i, slice: unit.slice.id });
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

  /** A list is one statement: its items stand or fall together. Prose counts when it says what must hold. */
  private conditionsOf(first: Unit, listOnly = false): Unit[] {
    if (first.columns || first.start !== undefined) return [];
    const section = this.units.filter((u) => u.doc === first.doc && sameSection(u.slice, first.slice) && u !== first && !u.columns && !this.isPromo(u));
    const introduces = /:\s*$/.test(first.text);
    // A long section is cut into several slices, and a list goes on into the next one without its opening line.
    const goesOn = (u: Unit) => u.slice !== first.slice && !u.lead && u.line !== undefined && u.slice.text.split("\n")[u.line].startsWith("- ");
    const listed = (u: Unit) => (u.lead ? (introduces ? u.lead.endsWith(first.text) : u.lead === first.lead) : (introduces || !!first.lead) && goesOn(u));
    return passagesOf(section.filter((u) => listed(u) || (!listOnly && CONDITION.test(u.text))));
  }

  /** The page's own rules on who it covers often stand under another heading. The section closest to the question is shown. */
  private rulesFor(first: Unit, question: string, terms: string[]): Unit[] {
    if (first.columns || first.start !== undefined || !ASKS_IF_APPLIES.test(question)) return [];
    const sections = new Map<DocSlice, Unit[]>();
    for (const u of this.units) {
      if (u.doc !== first.doc || sameSection(u.slice, first.slice) || u.columns || this.isPromo(u)) continue;
      sections.set(u.slice, [...(sections.get(u.slice) ?? []), u]);
    }
    const titled = (slice: DocSlice) => RULES_HEADING.test(slice.path.at(-1) ?? slice.title);
    const heading = (slice: DocSlice) => termsOf(slice.path.join(" "));
    const [best] = [...sections].filter(([slice, units]) => titled(slice) || units.some((u) => u.lead && CONDITION.test(u.lead))).map(([slice, units]) => {
      const named = heading(slice);
      const said = new Set(units.flatMap((u) => [...u.terms]));
      return { units, score: terms.filter((t) => named.has(t)).length * 2 + terms.filter((t) => said.has(t)).length + (titled(slice) ? 2 : 0) };
    }).sort((a, b) => b.score - a.score);
    if (!best) return [];
    let left = RULES_TOKENS;
    const kept: Unit[] = [];
    for (const u of passagesOf(best.units.filter((u) => u.lead || /:\s*$/.test(u.text) || CONDITION.test(u.text)))) {
      const cost = countTokens(u.text);
      if (cost > left) break;
      left -= cost;
      kept.push(u);
    }
    return kept;
  }

  /** similarity is question id -> unit key -> cosine, when a model ranked by meaning. read is the same for what a local reader made of each passage. */
  rank(similarity?: Map<string, Map<string, number>>, read?: Map<string, Map<string, number>>): Ranking {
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
      const recorded = this.docs.some((d) => d?.kind.includes("transcript"));
      const asking = recorded ? question.text.replace(IN_RECORDING, " ") : question.text;
      const located = WHERE.test(question.text) && RECORDING.test(question.text) && recorded;
      const inRecording = asking !== question.text;
      const all = inRecording ? questionTerms(asking, "") : questionTerms(question.text, this.options.query);
      const spoken = all.filter((t) => !STAGING.has(t));
      const terms = located && spoken.length ? spoken : all;
      const quantity = QUANTITY.test(question.text);
      const asks = asksOf(question.text);
      const questionNames = namesIn(question.text);
      const names = questionNames.map((n) => [...termsOf(n)]);
      // Token overlap loses the ordering of symbolic names such as X-Y-Z.
      const symbols = (question.text.match(/\b[A-Z](?:-[A-Z]){2,}\b/g) ?? [])
        .map((code) => new RegExp("\\b" + code + "\\b"));
      // "Cedar West school" may be a different entity from "Cedar school".
      const namesWithNoun = [...question.text.matchAll(/\b(\p{Lu}\p{L}+)\s+(\p{Ll}{3,})\b/gu)]
        .filter((m) => questionNames.includes(m[1]))
        .map(([, name, noun]) => ({
          exact: new RegExp(`\\b${name}\\s+${noun}\\b`, "iu"),
          extended: new RegExp(`\\b${name}\\s+\\p{Lu}\\p{L}+\\s+${noun}\\b`, "u"),
        }));
      const anchors = similarity ? namesWithNoun.filter(({ exact }) => distinct.some((u) => exact.test(u.text))) : [];
      const speaker = SPEAKER.test(question.text);
      const idf = new Map(
        terms.map((t) => {
          const df = distinct.filter((u) => u.terms.has(t) || u.context.has(t) || u.title.has(t)).length;
          return [t, Math.log(1 + (distinct.length - df + 0.5) / (df + 0.5))];
        }),
      );
      const total = [...idf.values()].reduce((a, b) => a + b, 0) || 1;
      const version = versionIn(question.text);
      // "What is the limit, and which keys are the exception?" asks two things. A passage may answer either.
      const parts = asking
        .split(/,?\s+and\s+(?=(?:which|what|who|whose|how|when|where|why|is|are|does|do|can)\b)/i)
        .map((p) => new Set(questionTerms(p, "")))
        .filter((p) => p.size);
      // Where each question word turns up, so a passage that lacks one can be compared with the rest of its page.
      const elsewhere = new Map(terms.map((t) => [t, new Set(this.units.filter((u) => u.terms.has(t)).map((u) => u.doc))]));
      const scored = this.units.map((unit) => {
        const doc = this.docs[unit.doc]!;
        const columns = termsOf(pageNames(unit.columns));
        const said = `${unit.slice.path.join(" ")} ${unit.slice.title} ${pageNames(unit.columns)} ${unit.text}`;
        const stated = asks.filter((a) => (unit.columns ? cellStates(unit, a, terms, question.text) : a.stated(unit.text, question.text)));
        const answered = stated.length === asks.length && compatibleMeasure(question.text, unit.text);
        // A row is read under its column names, and a stated value covers the words that asked for it.
        const own = terms.filter((t) => unit.terms.has(t) || columns.has(t) || stated.some((a) => a.words.has(t)));
        const above = terms.filter((t) => !own.includes(t) && unit.context.has(t));
        const near = own.length + above.length;
        const titled = terms.filter((t) => !own.includes(t) && !unit.context.has(t) && unit.title.has(t));
        const placed = (t: string) => unit.terms.has(t) || termsOf([...unit.slice.path, unit.slice.title].join(" ")).has(t);
        const about = termsOf(`${doc.title} ${doc.url} ${said}`);
        // A row of a chart need not repeat the words that only point at the chart.
        const point = isMatched(unit) || (terms.some((t) => CHART.has(t)) && onlyPoint(unit, terms, question.text));
        const pointing = terms.filter((t) => !own.includes(t) && !above.includes(t) && (point && terms.some((o) => CHART.has(o)) ? POINTING : unit.slice.kind === "figure" ? CHART : NOTHING).has(t));
        const asked = terms.length - (point ? pointing.length : 0);
        // In "What does the chart show for A?" only the letter names the point.
        const byLetter = !asked && isAskedPoint(unit, terms, question.text) === true;
        // The page speaks of "contractors" in another line, so a line without them is about someone else.
        const lacking = terms.filter((t) => !own.includes(t) && !above.includes(t) && !titled.includes(t) && !isNumber(t) && !LOOSE.has(t) && !pointing.includes(t) && elsewhere.get(t)!.has(unit.doc));
        const versions = [...unit.text.matchAll(/\bv(?:ersion\s*)?(\d+(?:\.\d+)*)\b/gi)].map((m) => m[1]);
        const otherVersion = !!version && versions.length > 0 && !versions.some((v) => sameVersionNumber(version, v));
        // Partial matches spread across separate list items can invent a relation.
        const splitMatch = !unit.columns && !(unit.slice.kind === "figure" && isPoint(unit.text)) && parts.length <= 1 && near + titled.length < terms.length &&
          own.length >= 2 && unit.text.includes(";") && unit.text.split(";").every((item) => {
            const local = termsOf(item);
            return own.filter((t) => local.has(t)).length + above.length + titled.length <= terms.length / 2;
          });
        const same = !otherVersion && !onlyAsks(unit, question.text) && !leavesBlank(unit, question.text) && countsAsked(unit, question.text) && !looseLabels(unit, terms, asks, question.text) && isAskedPoint(unit, terms, question.text) !== false &&
          namesWithNoun.every(({ exact, extended }) => !extended.test(unit.text) || exact.test(unit.text)) &&
          symbols.every((code) => code.test(said) || code.test(doc.title));
        const allowed =
          answered && !splitMatch && same &&
          (!lacking.length || REFERS_BACK.test(unit.text) || (parts.length > 1 && parts.some((p) => !lacking.some((t) => p.has(t)) && own.some((t) => p.has(t))))) && (!speaker || isHeard(unit, doc)) && (!inRecording || doc.kind.includes("transcript")) && names.every((name) => name.every((t) => about.has(t)));
        // The page title can complete a match but not carry it: it says the same about every line on the page.
        const covers = byLetter ||
          own.length > 0 &&
          near / asked >= 0.5 &&
          (near + titled.filter((t) => asked === terms.length || !pointing.includes(t)).length) / asked >= 0.6 &&
          terms.filter(isNumber).every(placed);
        // A reader understands other wording, but passes over a different number, version or measure.
        const beside = termsOf(`${unit.before ?? ""} ${unit.after ?? ""}`);
        const readable = same && !speaker && compatibleMeasure(question.text, unit.text) && countsThese(unit.text, question.text) && terms.filter(isNumber).every((t) => placed(t) || beside.has(t) || unit.title.has(t));
        const cosine = similarity?.get(question.id)?.get(unit.key) ?? 0;
        const sum = (list: string[]) => list.reduce((n, t) => n + idf.get(t)!, 0);
        const weight = sum(own) + 0.5 * sum(above) + 0.25 * sum(titled);
        const denied = unit.columns !== undefined && !isNegated(question.text) && deniedCell(unit, terms);
        const lexical = (weight / total) * (quantity && /(?<![\p{L}\d])\d/u.test(unit.text) ? 1.3 : 1) * (denied ? 0.5 : 1);
        const nameless = !names.every((name) => name.every((t) => about.has(t)));
        const states = asks.length ? answered : null;
        return { unit, own: own.length, covers, allowed, readable, reading: 0, strong: covers && allowed, denied, lexical, weight: weight / total, cosine, score: 0, states, nameless, lacking: lacking.length / (terms.length || 1), features: [] as number[] };
      });
      const top = (pick: (s: (typeof scored)[number]) => number) => scored.reduce((n, s) => Math.max(n, pick(s)), 0) || 1;
      const [bestLexical, bestCosine] = [top((s) => s.lexical), top((s) => s.cosine)];
      const featuresOf = featuresFor(question.text, terms);
      const share = (held: (t: string) => boolean) => terms.reduce((n, t) => n + (held(t) ? idf.get(t)! : 0), 0) / total;
      const sections = new Map<DocSlice, Set<string>>();
      for (const { unit } of scored) {
        const held = sections.get(unit.slice) ?? new Set<string>();
        sections.set(unit.slice, held);
        for (const t of terms) if (unit.terms.has(t)) held.add(t);
      }
      scored.forEach((s, i) => {
        const sides = [scored[i - 1], scored[i + 1]].filter((o) => o?.unit.slice === s.unit.slice);
        s.features = featuresOf({
          text: s.unit.text, terms: s.unit.terms, coverage: Math.min(1, s.weight), relative: s.lexical / bestLexical, own: Math.min(1, s.own / (terms.length || 1)),
          beside: share((t) => !s.unit.terms.has(t) && sides.some((o) => o.unit.terms.has(t))),
          section: share((t) => sections.get(s.unit.slice)!.has(t)),
          states: s.states, covers: s.covers, lacking: s.lacking, nameless: s.nameless,
        });
      });
      this.observe?.(question, scored);
      // Trained on long pages, where chance matches are common. A sentence with every word of the question needs no second opinion.
      if (scored.length >= DOUBT_FROM) for (const s of scored) s.strong &&= !!s.unit.columns || s.unit.start !== undefined || s.own >= terms.length || sureness(s.features) >= DOUBT_BELOW;
      const learned = scored.map((s) => learnedScore(s.features));
      const bestLearned = learned.reduce((n, x) => Math.max(n, x), -Infinity);
      const floor = similarity ? scored.reduce((n, s) => Math.min(n, s.cosine), 1) : 0;
      for (const [i, s] of scored.entries()) {
        const lexical = s.lexical ? Math.exp(learned[i] - bestLearned) : 0;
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
        for (const s of scored)
          s.strong ||= s.allowed && s.cosine >= SAME_MEANING && s.cosine >= bestCosine - 0.03 &&
            anchors.every(({ exact }) => exact.test(s.unit.text));
      const leading = scored.filter(({ unit }) => !unit.columns && unit.start === undefined && !this.isPromo(unit)).slice(0, READ).map((s) => s.unit);
      const opinions = read?.get(question.id);
      // The readers look for one short answer. They cannot turn down a passage for a yes or no question, or for one that asks two things.
      const simple = parts.length <= 1 && !YES_NO.test(question.text);
      if (opinions) {
        for (const s of scored) {
          const opinion = opinions.get(s.unit.key);
          if (opinion === undefined) continue;
          s.reading = opinion;
          s.strong = (s.readable && opinion >= ANSWERS) || (s.strong && (opinion >= STAYS || !simple));
        }
        // What was read and found to answer comes first, the surest first.
        const sure = (s: (typeof scored)[number]) => (s.strong ? s.reading : 0);
        scored.sort((a, b) => sure(b) - sure(a) || b.score - a.score);
      }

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
      const point = terms.filter((t) => !first?.title.has(t));
      const qualifiers = first
        ? scored
            .filter(
              ({ unit, own }) =>
                unit.qualifier &&
                !CITATIONS.test(unit.slice.path.at(-1) ?? "") &&
                unit !== first &&
                (unit.doc === first.doc || candidates.includes(unit)) &&
                own >= Math.max(1, Math.ceil(terms.length * 0.4)) &&
                !this.isPromo(unit) &&
                !otherKind(unit, first, terms) &&
                // Naming the page's subject is not enough: it must share what is asked about it.
                (sameSection(unit.slice, first.slice) || point.length === 0 || point.some((t) => unit.terms.has(t))),
            )
            .sort((a, b) => b.own - a.own || b.score - a.score)
            .map((s) => s.unit)
            .slice(0, 2)
        : [];

      const conditions = first ? [...this.conditionsOf(first), ...this.rulesFor(first, question.text, terms)].filter((u) => !qualifiers.includes(u)) : [];
      const said = qualifiers.filter((u) => !within(u, conditions));

      const ranked = scored.filter((s) => !this.isPromo(s.unit));
      // The engine cannot tell whether other words mean the same. It shows the best passages and says they are unconfirmed.
      const shown = new Set(candidates.map((u) => u.text));
      const near = (opinions && !first ? byOpinion(ranked, (s) => opinions.get(s.unit.key)) : ranked)
        .filter((s) => !s.strong && !qualifiers.includes(s.unit) && !conditions.includes(s.unit) && !within(s.unit, conditions) && (opinions?.has(s.unit.key) || s.covers || s.cosine >= 0.55 || s.own >= 2 || (s.own > 0 && s.weight >= 0.2)))
        .filter((s) => !shown.has(s.unit.text) && !!shown.add(s.unit.text)) // the same line under three headings is one line
        .slice(0, NEAR)
        .map((s) => s.unit);
      // An unconfirmed line that opens a list is unreadable without the list.
      if (!first && near[0]) conditions.push(...[...this.conditionsOf(near[0], true), ...this.rulesFor(near[0], question.text, terms)].filter((u) => !near.includes(u)));
      const likely = Math.max(0, ...ranked.filter((s) => near.includes(s.unit)).map((s) => sureness(s.features)));
      questions.set(question.id, { likely, top: leading, candidates, qualifiers: said, conditions, near: opinions && first ? [] : near.filter((u) => u === near[0] || !within(u, conditions)) });

      const heads = candidates.slice(0, 5);
      pairs: for (let i = 0; i < heads.length; i++)
        for (let j = i + 1; j < heads.length; j++) {
          const [a, b] = [heads[i], heads[j]];
          // Same wording under different headings is about different things.
          const [wording, setting] = [similar(wordsOnly(a), wordsOnly(b)), similar(a.context, b.context)];
          // unless the sentences name the subject themselves.
          const explicit = [a, b].every((u) => terms.filter((t) => u.terms.has(t)).length >= Math.max(2, 0.6 * terms.length));
          // Two releases of one project may well differ, and each names its own version.
          const [mine, theirs] = [a, b].map((u) => this.docs[u.doc]!.url.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\//)?.[0]);
          if (mine && mine === theirs) continue;
          if (a.doc === b.doc || wording < 0.6 || (setting < 0.5 && !(explicit && wording >= 0.8))) continue;
          const on = a.negated !== b.negated ? "negation" : a.numbers && b.numbers && a.numbers !== b.numbers ? "numbers" : null;
          if (!on) continue;
          conflicts.push({ question: question.id, units: [a, b], on });
          break pairs;
        }

      // "What is said in the clip?" names nothing to look for. All of a short recording is the answer, and the start of a long one is shown.
      if (inRecording && !terms.length) {
        const heard = this.units.filter((u) => isHeard(u, this.docs[u.doc]!));
        const whole = heard.length <= NEAR && !asks.length && /^\W*what\b/i.test(question.text) && heard.every((u) => !this.docs[u.doc]!.partial);
        Object.assign(questions.get(question.id)!, { [whole ? "candidates" : "near"]: heard.slice(0, NEAR) });
      }
    }
    return { questions, omitted, conflicts, copies };
  }
}
