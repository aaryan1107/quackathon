import { words } from "./rank.js";

/**
 * Finds the sentences to read when no sentence plainly settles a claim, and other figures for the same thing.
 * It never decides that a claim is true. Rules for that were tried on fresh questions and passed too many wrong claims.
 */

/** Words that can stand for each other. Only used to find sentences, so a loose match costs little. */
const ALIKE = [
  "return|refund|reimburse|repay", "cost|price|charge|bill|fee|fare|priced", "keep|retain|store|preserve|hold|kept|held", "begin|start|commence|began", "end|finish|conclude|complete",
  "buy|purchase|bought", "pay|remit|paid", "staff|employee|worker|personnel", "customer|client|buyer|shopper", "receive|obtain|get|got", "delete|erase|purge|remove|discard|dispose|deletion|erasure|removal",
  "offer|provide|include|give|supply|contain", "must|require|need|shall|obligate|mandatory", "can|may|allow|permit|able|let|eligible|entitle", "every|each|per", "annual|yearly|year", "monthly|month", "daily|day",
  "weekly|week", "hourly|hour", "child|kid|children", "doctor|physician", "maximum|max|cap|ceiling|limit", "submit|send|file", "swap|replace|change|exchange", "show|state|say|specify|list", "operate|run",
  "approve|authorize|authorise", "photo|picture|image", "cover|insure", "large|big", "small|little", "quick|fast|rapid", "help|assist", "use|utilize|utilise", "repair|fix", "close|shut", "vehicle|car",
  "join|membership|enrol|enroll|enrollment", "admission|entry|entrance",
  "wage|salary|pay", "leave|depart", "cancel|cancellation", "deliver|delivery", "free|complimentary",
];
const NUMBERS: Record<string, string> = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((w, i) => [w, String(i)]));
Object.assign(NUMBERS, { twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90" });
/** Joining words. They carry no fact. */
const LIGHT = new Set(
  ("a an the and or of to in on at by for from with as is are was were be been being it its this that these those they them their there here which who what when where while during into about than then so such do does did has have had " +
    "will would should can may must also both any all own per under within using use").split(" "),
);
const stemOf = (w: string) => words(w)[0] ?? w;
const canonical = new Map<string, string>();
for (const group of ALIKE) {
  const list = group.split("|").map(stemOf);
  for (const item of list) if (!canonical.has(item)) canonical.set(item, list[0]);
}
const keyOf = (w: string) => canonical.get(stemOf(w)) ?? stemOf(w);
const light = new Set([...LIGHT].map(keyOf));

interface Fact {
  key: string;
  raw: string;
  number: boolean;
  name: boolean;
}
/** The words that carry the facts, in order. "two-year" gives 2 and year. */
function facts(sentence: string): Fact[] {
  const raw = sentence.match(/[$€£₹]?\d+(?:[.,:]\d+)*%?(?![\p{L}\p{N}])|[\p{L}\p{N}]+/gu) ?? [];
  return raw
    .map((r, i): Fact => {
      const spelled = NUMBERS[r.toLowerCase()];
      const number = /^[$€£₹]?\d[\d.,:]*%?$/.test(r) || spelled !== undefined;
      return { key: number ? (spelled ?? r.replace(/(?<=\d),(?=\d{3})/g, "").replace(/\.0+$/, "")) : keyOf(r), raw: r, number, name: !number && i > 0 && /^\p{Lu}/u.test(r) };
    })
    .filter((f) => f.number || f.name || !light.has(f.key));
}

/** How much of the claim a sentence covers, from 0 to 1. */
export function closeness(claim: string, sentence: string): number {
  const wanted = new Set(facts(claim).map((f) => f.key));
  const said = new Set(facts(sentence).map((f) => f.key));
  return wanted.size ? [...wanted].filter((k) => said.has(k)).length / wanted.size : 0;
}

/**
 * The sentence gives another figure for much the same thing. Too loose to call a claim false,
 * but enough to say that two sources disagree when the other one supports it.
 */
export function disputes(claim: string, sentence: string, around: string[]): boolean {
  const [c, s] = [facts(claim), facts(sentence)];
  const said = new Set(s.map((f) => f.key));
  const context = new Set([...said, ...around.flatMap(facts).map((f) => f.key)]);
  const plain = c.filter((f) => !f.name && !f.number);
  if (c.some((f) => f.name && !context.has(f.key)) || plain.filter((f) => said.has(f.key)).length < Math.max(2, plain.length / 2)) return false;
  // About another thing by name, and not about ours.
  if (s.some((f) => f.name && !c.some((x) => x.key === f.key)) && !c.some((f) => f.name && said.has(f.key))) return false;
  return c.some((n, i) => {
    if (!n.number || said.has(n.key) || /^(19|20)\d\d$/.test(n.key)) return false;
    const unit = c.slice(i + 1, i + 3).find((f) => !f.number)?.key;
    return s.some((f, j) => f.number && (unit ? s.slice(Math.max(0, j - 2), j + 3).some((x) => x.key === unit) : /^[$€£₹]|%$/.test(n.raw) && f.raw[0] === n.raw[0]));
  });
}
