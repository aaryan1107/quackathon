import { isNegated, words } from "./rank.js";

/** How a sentence bears on a claim that says the same thing in other words. */
export type Bearing = "support" | "partial" | "against";

/** Words that can stand for each other in a statement of fact. Kept to common, one-meaning uses. */
const ALIKE = [
  "return|bring back|give back", "cost|price|charge|bill|fee|priced", "keep|retain|store|preserve|hold|kept|held", "begin|start|commence|began", "end|finish|conclude",
  "buy|purchase|bought", "pay|remit|paid", "staff|employee|worker|personnel", "customer|client|buyer|shopper", "receive|obtain|get|got",
  "delete|erase|purge|remove|discard|dispose|prune|deletion|erasure|removal", "offer|provide|include|give|supply|contain|carry|come with|feature|includes", "locate|situate|found in",
  "must|require|need|have to|has to|shall|obligate|mandatory|required", "can|may|allow|permit|able|let|eligible|entitle", "every|each|per", "annual|yearly|year",
  "monthly|month", "daily|day", "weekly|week", "hourly|hour", "child|kid|children", "doctor|physician", "maximum|max|cap|ceiling|capped", "minimum|min",
  "reimburse|refund|repay", "submit|send|file", "swap|replace|change|exchange", "show|state|say|specify|list", "operate|run", "approve|authorize|authorise", "photo|picture|image",
  "cover|insure", "large|big", "small|little", "quick|fast|rapid", "help|assist", "use|utilize|utilise", "repair|fix", "close|shut", "happen|occur|take place", "vehicle|car", "finish|complete",
  "permanently|permanent", "within|inside", "automatic|automatically", "serve|served", "wage|salary", "leave|depart", "arrive|arrival", "cancel|cancellation", "deliver|delivery",
];
/** Saying one where the page says the other reverses the statement. */
const OPPOSITE: [string, string][] = [
  ["before", "after"], ["open", "close"], ["increase", "decrease"], ["free", "paid"], ["require", "optional"], ["maximum", "minimum"], ["include", "exclude"], ["allow", "prohibit"], ["allow", "forbid"],
  ["accept", "refuse"], ["approve", "reject"], ["enable", "disable"], ["indoor", "outdoor"], ["above", "below"], ["more", "less"], ["always", "never"], ["raw", "cooked"], ["hot", "cold"], ["public", "private"],
  ["win", "lose"], ["won", "lost"], ["rise", "fall"], ["full", "partial"], ["safe", "unsafe"], ["wet", "dry"],
];
const NUMBERS: Record<string, string> = Object.fromEntries("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, String(i)]));
Object.assign(NUMBERS, { fifteen: "15", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", ninety: "90", half: "0.5", twice: "2", once: "1" });
/** Joining words. They carry no fact, so a claim may add or drop them. */
const LIGHT = new Set(
  ("a an the and of to in on at by for from with as is are was were be been being it its this that these those they them their there here which who whom whose what when where while during into onto upon over about than then so such do does did has have had will would " +
    "also both any all own via per each every either or must can may should shall require allow need able currently directly simply itself themselves according under within using use used made make takes take taken total standard official").split(" "),
);
/** A claim with one of these says something about every case, or only some. The page has to say it too. */
const SCOPE = /^(all|every|always|never|only|solely|exclusively|entire|entirely|any|both|most|some|first|last|sole|guaranteed|unlimited|free)$/;
/** In the page and not in the claim, these limit what was said. */
const LIMITS =
  /\b(only|unless|except(ing)?|excluding|provided (that)?|providing|as long as|subject to|if|however|but|although|may|might|could|usually|typically|generally|normally|often|sometimes|up to|at least|at most|no more than|between|about|around|approximately|nearly|almost|estimated|expected|planned|proposed|reportedly|until|limited to|prior approval|must first|for eligible|depending|while supplies last|when|whenever|once|optional(ly)?|on request|by appointment)\b/gi;
/** Who or when a rule is for. Leaving it out makes the claim wider than the page. */
const FOR_SOME = /^(adult|child|pediatric|paediatric|infant|senior|junior|student|graduate|undergraduate|member|nonmember|resident|visitor|guest|weekday|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter|trial|pilot|temporary|parttime|fulltime|new|existing|domestic|international|selected|certain|registered|licensed|premium|annual|yearly|monthly|weekly|holiday|night|evening|morning|afternoon)$/;

const PEOPLE = /^(customer|client|user|member|resident|guest|visitor|student|pupil|employee|staff|worker|contractor|adult|child|children|patient|parent|family|families|senior|tenant|owner|holder|passenger|driver|subscriber|admin|administrator|manager|team|account|workspace|people|person|household|graduate|undergraduate|veteran|citizen|cardholder|buyer|driver|applicant|order|purchase|booking)s?$/i;
/** "for members", "with a receipt": who gets it or what it takes. After a comma it only adds a detail. */
function reserved(sentence: string, claimed: Set<string>): boolean {
  for (const [, link, rest] of sentence.matchAll(/(?<!,) (with|without|for|to|among) ((?:(?:an?|the|all|any|its|their) )?(?:[\p{L}-]+ ?){1,3})/gu)) {
    const list = heavy(units("x " + rest).slice(1));
    if (!list.length || list.some((u) => claimed.has(u.key))) continue;
    if (link.startsWith("with") || list.some((u) => PEOPLE.test(u.raw))) return true;
  }
  // "Members who have passed the test".
  for (const [, rest] of sentence.matchAll(/[\p{L}]+ (?:who|whose|that)\b ?((?:[\p{L}\d'’-]+ ?){1,6})/gu)) {
    const list = heavy(units("x " + rest).slice(1));
    if (list.length && list.filter((u) => claimed.has(u.key)).length < list.length / 2) return true;
  }
  return false;
}
/** "7 days on Starter and 30 days on Team" as two statements. */
const clauses = (sentence: string) => sentence.split(/[;:]\s|,\s|\s(?:and|while|whereas|but|versus|vs\.?|or|compared (?:with|to))\s/i);

const stemOf = (w: string) => words(w)[0] ?? w;
const canonical = new Map<string, string>();
const pairs: [string, string][] = [];
for (const group of ALIKE) {
  const list = group.split("|");
  for (const item of list) {
    const parts = item.split(" ").map(stemOf);
    if (parts.length === 1) canonical.has(parts[0]) || canonical.set(parts[0], stemOf(list[0]));
    else pairs.push([parts.join(" "), stemOf(list[0])]);
  }
}
const light = new Set([...LIGHT].map((w) => canonical.get(stemOf(w)) ?? stemOf(w)));
const opposite = new Map<string, Set<string>>();
for (const [a, b] of OPPOSITE) {
  const [x, y] = [a, b].map((w) => canonical.get(stemOf(w)) ?? stemOf(w));
  for (const [p, q] of [[x, y], [y, x]]) opposite.set(p, (opposite.get(p) ?? new Set()).add(q));
}

interface Unit {
  key: string;
  raw: string;
  number: boolean;
  /** Written as a name: a capital inside the sentence, or letters with digits. */
  name: boolean;
  first: boolean;
  /** Written with 's. */
  owner: boolean;
}
/** These happen once, so another year contradicts them, and a missing year limits nothing. */
const HAPPENED = /\b(found|establish|born|open|launch|built|build|die|creat|releas|acquir|sign|publish|invent|discover|won)\w*\b/i;
const NAMED_BY_NUMBER = /^(plan|version|v|phase|chapter|section|page|step|level|room|model|type|class|part|number|no|article|line|route|gate|platform|unit|tier|stage|release|grade|floor|zone)$/;
const NUMBER = /^[$€£₹]?\d[\d.,:]*%?$/;

/** The words that carry the facts, in order. "two-year" gives 2 and year. */
export function units(sentence: string): Unit[] {
  const plain = sentence.replace(/\b(?:bring|give|send|hand|take)(s?)((?: [\p{L}'’]+){1,3}) back\b/giu, "return$1$2");
  const raw = plain.replace(/(\d)\s*°/g, "$1 °").match(/[$€£₹]?\d+(?:[.,:]\d+)*%?(?![\p{L}\p{N}])|[\p{L}\p{N}]+(?:['’]\p{L}*)?/gu) ?? [];
  const list = raw.map((r, i): Unit => {
    const bare = r.replace(/['’]s?$/, "");
    const spelled = NUMBERS[bare.toLowerCase()];
    const number = NUMBER.test(bare) || spelled !== undefined;
    const key = number ? (spelled ?? bare.replace(/(?<=\d),(?=\d{3})/g, "").replace(/[.,:]+$/, "").replace(/\.0+$/, "")) : (canonical.get(stemOf(bare)) ?? stemOf(bare));
    return { key, raw: bare, number, name: !number && (/^\p{Lu}/u.test(bare) || /\d/.test(bare)) && i > 0, first: i === 0, owner: /['’]s?$/.test(r) || /['’]s$/.test(r) };
  });
  for (const [phrase, key] of pairs) {
    const parts = phrase.split(" ");
    for (let i = 0; i + parts.length <= list.length; i++) if (parts.every((p, n) => stemOf(list[i + n].raw) === p)) list.splice(i, parts.length, { ...list[i], key });
  }
  return list;
}
const isLight = (u: Unit) => !u.number && !u.name && light.has(u.key);
const heavy = (list: Unit[]) => list.filter((u) => !isLight(u));

/** Runs of capitalised words: "Growth", "Harbor Reports". */
function names(list: Unit[]): Unit[][] {
  const runs: Unit[][] = [];
  let run: Unit[] = [];
  for (const u of list) {
    if (u.name) run.push(u);
    else {
      if (run.length) runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}
const ACTION = /(ed|built|wrote|written|won|made|led|sold|bought|held|ran|run|drew|drawn|sang|sung|taught|paid|gave|given|took|taken|chose|chosen|founded)$/i;
/** The names that did what the word at `at` says: after "by", or else just before it. */
function doer(list: Unit[], at: number): Unit[] {
  const by = list.slice(at + 1, at + 5).findIndex((u) => u.raw.toLowerCase() === "by");
  if (by >= 0) {
    const run: Unit[] = [];
    for (const u of list.slice(at + 2 + by, at + 12 + by)) {
      if (u.name) run.push(u);
      else if (run.length) break;
    }
    return run;
  }
  const back = list.slice(Math.max(0, at - 3), at).reverse();
  if (back.some((u) => /^(was|were|is|are|been|being|be)$/i.test(u.raw))) return [];
  const start = back.findIndex((u) => u.name);
  if (start < 0) return [];
  const run: Unit[] = [];
  for (let i = at - 1 - start; i >= 0 && list[i].name; i--) run.push(list[i]);
  return run;
}
/**
 * Names that another passage may supply: the rest of a name this passage uses ("Sunburst" for "Sunburst Ferments"), or its owner ("Dunmore Club's course").
 * Never a place or a person the claim merely mentions: "workers in Indiana" needs a passage that says Indiana.
 */
function lent(claim: Unit[], linked: string[], here: Set<string>): Set<string> {
  const there = new Set(linked.flatMap(units).filter((u) => u.name).map((u) => u.key));
  const owned = names(claim).filter((run, i) => run.some((u) => here.has(u.key)) || (i === 0 && run[run.length - 1].owner));
  return new Set(owned.flat().map((u) => u.key).filter((k) => there.has(k)));
}
/**
 * The sentence is about someone or something else that shares part of the name: "Director Ana Ruiz" for "Director Ivo Lund",
 * "Flex plan" for "Unlimited plan", or another year.
 */
function mistaken(claim: Unit[], said: Unit[]): boolean {
  const keys = new Set(said.map((u) => u.key));
  const mine = new Set(claim.map((u) => u.key));
  const theirs = names(said);
  for (const run of names(claim)) {
    for (const [i, b] of run.slice(1).entries()) {
      const a = run[i];
      const together = said.some((u, j) => u.key === a.key && said.slice(j + 1, j + 3).some((x) => x.key === b.key));
      if (keys.has(a.key) && keys.has(b.key) && !together) return true;
      // One half is there, joined to another name in the place of the other half.
      if (keys.has(a.key) !== keys.has(b.key)) {
        const half = keys.has(a.key) ? a.key : b.key;
        const uses = theirs.filter((r) => r.some((u) => u.key === half));
        if (uses.length && uses.every((r) => r.some((u, j) => !mine.has(u.key) && !isLight(u) && (r[j - 1]?.key === half || r[j + 1]?.key === half)))) return true;
      }
    }
  }
  const year = (list: Unit[]) => list.filter((u) => /^(19|20)\d\d$/.test(u.key)).map((u) => u.key);
  const [asked, given] = [year(claim), year(said)];
  return asked.length > 0 && given.length > 0 && !asked.some((y) => given.includes(y)) && !HAPPENED.test(said.map((u) => u.raw).join(" "));
}
/** "Rather than immediately" denies the word that follows it. */
const DENIED = /\b(?:rather than|instead of|as opposed to)\b[^,.;]*/gi;
/** "90 grams of cornmeal": the amount goes with the cornmeal, whatever other grams there are. */
const thingOf = (list: Unit[], at: number) => (list[at + 2]?.raw.toLowerCase() === "of" ? heavy(list.slice(at + 3, at + 6)).filter((u) => !u.number).map((u) => u.key) : []);
function inOrder(a: string[], b: string[]): number {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const next = [0];
    b.forEach((y, j) => next.push(x === y ? row[j] + 1 : Math.max(row[j + 1], next[j])));
    row = next;
  }
  return row[b.length];
}
/** The month is not the word "may". */
const count = (text: string, pattern: RegExp) => new Set((text.replace(/\bMay (?=\d)|(?<=\b(in|of|since|until|by|\d) )May\b/g, "").toLowerCase().match(pattern) ?? []).map((m) => m.trim()));

/** Limits in the sentence that the claim leaves out. "May" is a permission where the claim says "can". */
function unspoken(claim: string, sentence: string): string[] {
  const mine = count(claim, LIMITS);
  const allowed = /\b(can|allow(s|ed)?|let|lets|permit(s|ted)?|able)\b/i.test(claim);
  return [...count(sentence, LIMITS)].filter((l) => !mine.has(l) && !(l === "may" && allowed));
}

/**
 * Compares a claim with one sentence of a passage, when no near copy was found.
 * `around` is the rest of the passage: it may name what the sentence calls "it" or leaves out.
 * `linked` are sentences of other passages about the same thing. Only names are taken from them.
 * It must miss a true claim sooner than pass a false one, so every number, name and fact word has to be accounted for.
 */
export function reworded(claim: string, sentence: string, around: string[], linked: string[] = []): Bearing | null {
  // "Team A scored 5 and Team B scored 3" is two claims, and each has to hold.
  const halves = claim.split(/;\s|\s(?:and|while|whereas|but)\s/i);
  if (halves.length > 1 && halves.every((h) => units(h).some((u) => u.number) && units(h).length > 3)) {
    const each = halves.map((h) => compare(h, sentence, around, linked));
    return each.includes("against") ? "against" : each.includes(null) ? null : each.includes("partial") ? "partial" : "support";
  }
  const whole = compare(claim, sentence, around, linked);
  if (whole === "support") return whole;
  // "According to the 2024 report, ..." says where it was stated, not a limit.
  const [frame] = /^(?:According to [^,]+, |.{0,140}?\b(?:states?|stated|says|said|reports?|reported|finds|found|shows?|showed|announced|confirms?|confirmed|notes?|noted|explains?) that )/i.exec(sentence) ?? [""];
  return (frame && compare(claim, sentence.slice(frame.length), [...around, frame], linked)) || whole;
}
function compare(claim: string, sentence: string, around: string[], linked: string[]): Bearing | null {
  const c = units(claim);
  const s = units(sentence.replace(DENIED, ""));
  const refused = new Set((sentence.match(DENIED) ?? []).flatMap(units).map((u) => u.key));
  if (s.length > 90 || c.length > 60) return null;
  const elsewhere = around.flatMap(units);
  // The first word has a capital anyway. It is a name if the page writes it as one inside a sentence, or another name follows.
  for (const list of [s, c]) {
    const known = new Set([...s, ...elsewhere].filter((u) => u.name).map((u) => u.key));
    const [head, next] = list;
    if (head && !head.number && !isLight(head) && (known.has(head.key) || next?.name)) head.name = true;
  }

  const said = new Set(s.map((u) => u.key));
  const context = new Set(elsewhere.map((u) => u.key));
  const nearby = lent(c, linked, new Set([...said, ...context]));
  const facts = heavy(c);
  if (facts.length < 3) return null;

  if (mistaken(c, s)) return null;
  // Names. One the sentence leaves out must be in the passage, and the sentence must not be about a rival.
  const ours = new Set(names(c).flat().map((u) => u.key));
  const theirs = names(s);
  for (const u of facts.filter((f) => f.name)) if (!said.has(u.key) && !context.has(u.key) && !nearby.has(u.key)) return null;
  const absent = [...ours].filter((k) => !said.has(k));
  const present = [...ours].some((k) => said.has(k));
  const after = (list: Unit[], run: Unit[]) => list[list.indexOf(run[run.length - 1]) + 1]?.key;
  // A rival is another name in the same place: "Oak Room" for "Elm Room", "Plus plan" for "Basic plan", or any name when ours are all missing.
  const lacking = names(c).filter((run) => run.some((u) => absent.includes(u.key)));
  const rivals = theirs.filter(
    (run) =>
      run.some((u) => !ours.has(u.key) && !isLight(u)) &&
      (!present || lacking.some((mine) => mine.some((u) => run.some((x) => x.key === u.key)) || (after(c, mine) !== undefined && after(c, mine) === after(s, run)))),
  );
  // "Pro Max" is not "Pro", and "H200-UV" is not "H200".
  const longer = theirs.some((run) => run.some((u) => ours.has(u.key)) && run.some((u) => !ours.has(u.key) && !new Set(facts.map((f) => f.key)).has(u.key)));
  if (absent.length && rivals.length) return null;
  if (longer && !names(c).some((run) => run.length > 1 && run.every((u) => said.has(u.key)))) return null;

  // Every other word of fact, in this sentence or, for a noun, in the rest of the passage.
  const plain = facts.filter((f) => !f.name && !f.number);
  const missing = plain.filter((f) => !said.has(f.key));
  const reversed = missing.filter((f) => [...(opposite.get(f.key) ?? [])].some((k) => said.has(k)));
  const unsaid = missing.filter((f) => !reversed.includes(f) && !context.has(f.key));
  const borrowed = missing.filter((f) => !reversed.includes(f) && context.has(f.key));
  const found = plain.length - missing.length;
  if (found < 2 && !(found && facts.some((f) => f.number && said.has(f.key)))) return null;
  if (borrowed.length > Math.max(1, plain.length * 0.25)) return null;

  // Order: "Ada hired Ben" is not "Ben hired Ada". Names from other sentences do not count.
  const shared = facts.filter((f) => said.has(f.key)).map((f) => f.key);
  const there = heavy(s).map((u) => u.key);
  const people = facts.filter((f) => f.name && said.has(f.key)).map((f) => f.key);
  const passive = (text: string) => /\b(is|are|was|were|been|be|being)\b.{0,40}\bby\b/i.test(text);
  if (passive(claim) === passive(sentence) && inOrder(shared.filter((k) => !people.includes(k)), there) < 0.6 * (shared.length - people.length)) return null;
  if (new Set(people).size > 1 && passive(claim) === passive(sentence) && inOrder(people, there) < people.length * 0.75 && !/^(at|in|on|under|for|with|from)\b/i.test(claim) && !/^(at|in|on|under|for|with|from)\b/i.test(sentence)) return null;

  // Who did it. "Founded by Clara, while Devon designed it" does not say that Devon founded it.
  for (const [i, u] of c.entries()) {
    if (u.name || u.number || isLight(u) || !said.has(u.key) || !ACTION.test(u.raw)) continue;
    const mine = doer(c, i);
    if (!mine.length) continue;
    const others = s.flatMap((x, j) => (x.key === u.key ? [doer(s, j)] : [])).filter((run) => run.length);
    if (others.length && !others.some((run) => run.some((x) => mine.some((m) => m.key === x.key)))) return HAPPENED.test(u.raw) && !missing.length ? "against" : null;
  }

  // Numbers, each with the thing it counts.
  const wrong: Unit[] = [];
  for (const n of c.filter((u) => u.number)) {
    const at = c.indexOf(n);
    // "Plan 1" and "Route 4" are names. Another number there is another thing.
    const before = c[at - 1];
    if (before && !said.has(n.key) && (before.name || NAMED_BY_NUMBER.test(before.raw.toLowerCase()))) return null;
    // A year or a named number has no unit to compare.
    if (said.has(n.key) && (/^(19|20)\d\d$/.test(n.key) || (before && (NAMED_BY_NUMBER.test(before.raw.toLowerCase()) || (before.name && s.some((u, i) => u.key === n.key && s[i - 1]?.key === before.key)))))) continue;
    const unit = heavy(c.slice(at + 1, at + 4)).find((u) => !u.number && !u.name)?.key;
    const same = (list: Unit[], i: number) => !unit || heavy(list.slice(i + 1, i + 4)).some((u) => u.key === unit) || /^[$€£₹]|%$/.test(n.raw);
    const here = s.flatMap((u, i) => (u.number && same(s, i) ? [i] : []));
    const exact = here.filter((i) => s[i].key === n.key);
    if (exact.length) {
      const things = thingOf(c, at);
      if (things.length && !exact.some((i) => heavy(s.slice(i + 1, i + 8)).some((u, k, list) => things.includes(u.key) && !list.slice(0, k).some((x) => x.number)))) return null;
      // With several such numbers, the right one belongs to the name nearest to it.
      const split = clauses(sentence).map(units);
      if (split.length > 1 && theirs.length > 1 && ours.size) {
        const labels = (list: Unit[]) => list.filter((u) => theirs.some((run) => run.some((x) => x.key === u.key && x.raw === u.raw)));
        const own = split.filter((list) => list.some((u) => u.number && u.key === n.key));
        // Names that every clause shares say nothing. The rest have to match in the clause with the number.
        const telling = own.map((list) => labels(list).filter((u) => split.some((other) => other !== list && labels(other).length && !other.some((x) => x.key === u.key))));
        if (telling.some((list) => list.length) && !telling.some((list) => list.some((u) => ours.has(u.key)))) {
          if (split.some((list) => !own.includes(list) && list.some((u) => u.number) && labels(list).some((u) => ours.has(u.key)))) wrong.push(n);
          else return null;
        }
      } else if (here.length > 1) {
        const lead = heavy(c.slice(0, at)).reverse().find((u) => !u.name && !u.number && said.has(u.key))?.key;
        const from = s.slice(0, exact[0]).map((u) => u.key).lastIndexOf(lead ?? "");
        if (lead && from >= 0 && here.some((i) => i > from && i < exact[0])) return null;
      }
      continue;
    }
    if (!here.length) return null;
    wrong.push(n);
  }

  const denied = isNegated(claim) !== isNegated(sentence);
  const limits = unspoken(claim, sentence);
  // "$5 per month" where the claim only says $5. "Each passenger may bring a bag" is not a rate.
  const rate = s.some((u, i) => u.key === "every" && s.slice(Math.max(0, i - 3), i).some((x) => x.number && said.has(x.key)) && s[i + 1] && !c.some((x) => x.key === s[i + 1].key) && !/^(person|customer|user)$/.test(s[i + 1].key));
  const strict = !unsaid.length && !borrowed.some((b) => b.number);

  if (wrong.length) {
    const years = wrong.every((n) => /^(19|20)\d\d$/.test(n.key));
    return strict && !denied && !reversed.length && wrong.length === 1 && !rate && (!years || HAPPENED.test(sentence)) && !/\b(at least|at most|up to|more than|less than|over|under|between|from)\b/i.test(sentence + " " + claim) ? "against" : null;
  }
  if (denied || reversed.length) return strict && Number(denied) + reversed.length === 1 && !(denied && limits.length) ? "against" : null;
  if (rate) return null;

  // The claim speaks for more cases than the page does.
  if (c.some((u) => SCOPE.test(u.raw.toLowerCase()) && !s.some((x) => x.raw.toLowerCase() === u.raw.toLowerCase()) && !(/^(any|every|all)$/i.test(u.raw) && said.has("every")))) return null;
  if (unsaid.length && unsaid.every((u) => refused.has(u.key)) && !borrowed.length) return "against";
  if (unsaid.length) {
    // One stated part and one that no sentence gives: "is free and has a bar".
    const cut = claim.search(/,? and |, /i);
    if (cut < 0) return null;
    const joined = claim.slice(cut).split(/,? and |, /i).filter(Boolean);
    const lost = new Set(unsaid.map((u) => u.key));
    const part = joined.find((j) => units(j).some((u) => lost.has(u.key)));
    return part && units(claim.slice(0, cut)).every((u) => !lost.has(u.key)) && heavy(units(claim.slice(0, cut))).filter((u) => said.has(u.key)).length >= 3 ? "partial" : null;
  }
  const claimed = new Set(c.map((u) => u.key));
  const dated = s.some((u, i) => u.number && /^(19|20)\d\d$/.test(u.key) && !claimed.has(u.key) && /^(in|since|until|during|from|for)$/i.test(s[i - 1]?.raw ?? "")) && !HAPPENED.test(sentence);
  const narrower = dated || reserved(sentence, claimed) || s.some((u) => FOR_SOME.test(u.raw.toLowerCase().replace(/s$/, "")) && !c.some((x) => x.key === u.key));
  return limits.length || narrower ? "partial" : "support";
}

/**
 * A claim that joins facts from two or three sentences of one passage. No single sentence states it,
 * so every fact word, name and number has to be there, neighbours have to stand together, and nothing used may deny or limit it.
 */
export function gathered(claim: string, statements: string[], linked: string[] = []): { relation: "support" | "partial"; quotes: string[] } | null {
  if (statements.length < 2 || statements.length > 12 || isNegated(claim)) return null;
  const c = units(claim);
  const parts = statements.map((text) => ({ text, list: units(text.replace(DENIED, "")), keys: new Set(units(text.replace(DENIED, "")).map((u) => u.key)) }));
  const known = new Set(parts.flatMap((p) => p.list).filter((u) => u.name).map((u) => u.key));
  if (c[0] && !c[0].number && !isLight(c[0]) && (known.has(c[0].key) || c[1]?.name)) c[0].name = true;
  const facts = heavy(c);
  const plain = facts.filter((f) => !f.name);
  if (plain.length < 5 || c.length > 70) return null;
  const everywhere = new Set(parts.flatMap((p) => [...p.keys]));
  const nearby = lent(c, linked, everywhere);
  const lost = facts.filter((f) => !everywhere.has(f.key) && !(f.name && nearby.has(f.key)));
  // One plain word may be the writer's own in a long claim. A name or a number may not.
  if (lost.some((f) => f.name || f.number) || lost.length > (plain.length >= 9 ? 1 : 0) || lost.some((f) => opposite.has(f.key) || SCOPE.test(f.raw.toLowerCase()))) return null;
  if (c.some((u) => SCOPE.test(u.raw.toLowerCase()) && !parts.some((p) => p.list.some((x) => x.raw.toLowerCase() === u.raw.toLowerCase())) && !(/^(any|every|all)$/i.test(u.raw) && everywhere.has("every")))) return null;

  // Each number stands beside the same things as in the claim, in one sentence.
  for (const [i, n] of c.entries()) {
    if (!n.number) continue;
    if (c[i - 1]?.name && parts.some((p) => p.list.some((u, j) => u.key === n.key && p.list[j - 1]?.key === c[i - 1].key))) continue;
    const following = new Set(heavy(c.slice(i + 1, i + 8)).map((u) => u.key));
    const next = heavy(c.slice(i + 1, i + 6)).filter((u) => !u.number).slice(0, 2);
    const back = heavy(c.slice(Math.max(0, i - 5), i)).reverse().filter((u) => !u.number).slice(0, 2);
    const holds = parts.some((p) =>
      p.list.some((u, j) => {
        if (!u.number || u.key !== n.key) return false;
        const ahead = new Set(p.list.slice(j + 1, j + 8).map((x) => x.key));
        const behind = new Set(p.list.slice(Math.max(0, j - 8), j).map((x) => x.key));
        // Another number between the two means the noun belongs to that one.
        const clear = (key: string) => {
          const at = p.list.findIndex((x, k) => k > j && x.key === key);
          return at < 0 || !p.list.slice(j + 1, at).some((x) => x.number);
        };
        const things = thingOf(c, i);
        if (things.length) return things.some((k) => ahead.has(k) && clear(k));
        const counted = heavy(p.list.slice(j + 1, j + 4)).find((x) => !x.number)?.key;
        if (counted && following.has(counted) && back.some((x) => behind.has(x.key))) return true;
        const near = next.filter((x) => ahead.has(x.key) && clear(x.key)).length;
        return near === next.length || (near >= 1 && back.some((x) => behind.has(x.key) || ahead.has(x.key))) || (!next.length && back.some((x) => behind.has(x.key)));
      }),
    );
    if (!holds) return null;
  }
  // Neighbouring facts of the claim stand in the same sentence, apart from the joins between sentences.
  const steps = facts.slice(1).map((f, i) => [facts[i], f]).filter(([a, b]) => !lost.includes(a) && !lost.includes(b) && !a.name && !b.name);
  const joined = steps.filter(([a, b]) => parts.some((p) => p.keys.has(a.key) && p.keys.has(b.key))).length;
  if (joined < 0.8 * steps.length) return null;

  // The fewest sentences that cover the claim.
  const left = new Set(plain.filter((f) => !lost.includes(f)).map((f) => f.key));
  const used: typeof parts = [];
  while (left.size && used.length < 3) {
    const best = parts.filter((p) => !used.includes(p)).map((p) => ({ p, n: [...left].filter((k) => p.keys.has(k)).length })).sort((a, b) => b.n - a.n)[0];
    if (!best?.n) break;
    used.push(best.p);
    for (const k of best.p.keys) left.delete(k);
  }
  if (left.size) return null;
  used.sort((a, b) => parts.indexOf(a) - parts.indexOf(b));
  const claimed = new Set(c.map((u) => u.key));
  const ours = new Set(facts.filter((f) => f.name).map((f) => f.key));
  for (const p of used) {
    // A denial in a sentence it leans on, or a sentence about another name of the same kind.
    if (isNegated(p.text) || mistaken(c, p.list)) return null;
    const mine = names(p.list);
    if (mine.some((run) => run.every((u) => !ours.has(u.key)) && p.list[p.list.indexOf(run[run.length - 1]) + 1] && claimed.has(p.list[p.list.indexOf(run[run.length - 1]) + 1].key) && !mine.some((r) => r.some((u) => ours.has(u.key))))) return null;
    const shared = facts.filter((f) => f.name && p.keys.has(f.key)).map((f) => f.key);
    if (new Set(shared).size > 2 && inOrder(shared, p.list.filter((u) => u.name).map((u) => u.key)) < 0.7 * new Set(shared).size) return null;
    for (const [i, u] of c.entries()) {
      if (u.name || u.number || !ACTION.test(u.raw) || !p.keys.has(u.key)) continue;
      const who = doer(c, i);
      const said = p.list.flatMap((x, j) => (x.key === u.key ? [doer(p.list, j)] : [])).filter((run) => run.length);
      if (who.length && said.length && !said.some((run) => run.some((x) => who.some((m) => m.key === x.key)))) return null;
    }
  }
  const limited = used.some((p) => unspoken(claim, p.text).length > 0 || reserved(p.text, claimed) || p.list.some((u) => FOR_SOME.test(u.raw.toLowerCase().replace(/s$/, "")) && !claimed.has(u.key)));
  return { relation: limited || lost.length ? "partial" : "support", quotes: used.map((p) => p.text) };
}
