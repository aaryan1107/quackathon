// Whether two questions ask the same thing in other words. Fixed rules, no model: each rule rewrites a question in a way
// that keeps its meaning and every word that carries some. What is left must be equal, so a word no rule knows makes two
// questions different. That costs a search. Calling two different questions the same would cost a wrong answer.

export interface Asked {
  query: string;
  question: string;
}
type Kind = "when" | "who" | "where" | "stands" | "means" | "count" | "cause of death" | "other";
interface Reading {
  kind: Kind;
  /** For a date: what it has to contain. */
  grain?: "year" | "month" | "day";
  /** Who did it, when the question says so. "?" when that is what it asks. */
  agent: string;
  /** Everything else, in a fixed order. */
  rest: string;
}

// -------------------------------------------------------------------------------------------------- words

/** Verbs that mean the same of the same thing, with their forms: bare, past, participle and the noun for the event. */
const VERBS: Array<{ id: string; bare: string; past: string; done?: string; event?: string; doer?: string; self?: true }> = [
  { id: "complete", bare: "complete|finish building|finish constructing", past: "completed|finished", event: "completion" },
  { id: "found", bare: "found|establish|set up", past: "founded|co-founded|established|set up", event: "founding|foundation|establishment", doer: "founder|co-founder" },
  { id: "form", bare: "form", past: "formed", event: "formation" },
  { id: "create", bare: "create", past: "created", event: "creation", doer: "creator" },
  { id: "invent", bare: "invent|come up with", past: "invented|came up with", event: "invention", doer: "inventor" },
  { id: "discover", bare: "discover", past: "discovered", event: "discovery", doer: "discoverer" },
  { id: "design", bare: "design", past: "designed", doer: "designer" },
  { id: "build", bare: "build|construct", past: "built|constructed", doer: "builder" },
  { id: "write", bare: "write|author", past: "wrote|penned|authored", done: "written|penned|authored", doer: "writer|author" },
  { id: "paint", bare: "paint", past: "painted", doer: "painter" },
  { id: "compose", bare: "compose", past: "composed", doer: "composer" },
  { id: "direct", bare: "direct", past: "directed" },
  { id: "publish", bare: "publish", past: "published", event: "publication", doer: "publisher" },
  { id: "release", bare: "release", past: "released", event: "release" },
  { id: "come out", bare: "come out", past: "came out", self: true },
  { id: "launch", bare: "launch", past: "launched", event: "launch|launching", self: true },
  { id: "sign", bare: "sign", past: "signed", event: "signing" },
  { id: "kill", bare: "kill|assassinate|murder", past: "killed|assassinated|murdered", event: "assassination|murder|killing", doer: "killer|assassin|murderer" },
  { id: "buy", bare: "buy|acquire|purchase", past: "bought|acquired|purchased", event: "acquisition|purchase" },
  { id: "defeat", bare: "defeat|beat", past: "defeated|beat", done: "defeated|beaten", event: "defeat" },
  { id: "abolish", bare: "abolish", past: "abolished", event: "abolition" },
  { id: "allow", bare: "allow|permit", past: "allowed|permitted" },
  { id: "born", bare: "(?!)", past: "born", event: "birth", self: true },
  { id: "die", bare: "die|pass away", past: "died|passed away", event: "death", self: true },
  { id: "sink", bare: "sink", past: "sank", done: "sunk", event: "sinking", self: true },
  { id: "open", bare: "open", past: "opened", event: "opening", self: true },
  { id: "close", bare: "close", past: "closed", event: "closure|closing", self: true },
  { id: "start", bare: "start|begin|commence|break out", past: "started|began|commenced|broke out", done: "started|begun", event: "start|beginning|outbreak", self: true },
  { id: "end", bare: "end|finish|come to an end", past: "ended|came to an end", done: "ended|over", event: "end|ending", self: true },
  { id: "land", bare: "land", past: "landed", event: "landing", self: true },
];
type Form = "bare" | "past" | "done" | "event" | "doer";
const any = (form: Form) => VERBS.map((v) => (form === "done" ? (v.done ?? v.past) : v[form])).filter(Boolean).join("|");
const FORMS = { bare: any("bare"), past: any("past"), done: any("done"), event: any("event"), doer: any("doer") };
const verbOf = (text: string, form: Form) => VERBS.find((v) => new RegExp(`^(?:${(form === "done" ? (v.done ?? v.past) : v[form]) ?? "(?!)"})s?$`).test(text));

const ALIASES: Array<[RegExp, string]> = [
  [/\b(?:world war (?:ii|two|2)|ww ?(?:ii|2)|(?:the )?second world war)\b/gi, "World War 2"],
  [/\b(?:world war (?:i|one|1)|ww ?(?:i|1)|(?:the )?first world war)\b/gi, "World War 1"],
  [/\b(?:the )?United States of America\b|\b(?:the )?United States\b|\bUSA\b|\bU\.S\.A\.|\bU\.S\.(?=\s|$)|\bUS\b/g, "USA"],
  [/\b(?:the )?United Kingdom\b|\bU\.K\.(?=\s|$)/g, "UK"],
  [/\b(?:gigabytes?|GBs)\b/gi, "GB"], [/\b(?:megabytes?|MBs)\b/gi, "MB"], [/\b(?:terabytes?|TBs)\b/gi, "TB"],
  [/\bdefence\b/g, "defense"], [/\bdad\b/g, "father"], [/\b(?:mom|mum)\b/g, "mother"],
  [/\bbiggest\b/g, "largest"], [/\b(?:movie|motion picture)(s?)\b/g, "film$1"],
  [/\b(did|do|does|was|were|is|are|has|have|had|can|could|would|should)n['’]t\b/gi, "$1 not"],
];
const POLITE = /^(?:please |kindly |(?:can|could|would) you (?:please )?|(?:do|would) you (?:happen to )?know |tell me |find out |i(?: would|'d) like to know |i want to know )+/;
const FRONTED = /^((?:in|at|during|on|after|before) [^,?]+), ((?:what|which|who|whom|when|where|how|why|did|was|were|is|are)\b.+)$/;
/** A name keeps its own words: "Who wrote Finished" is not "Who wrote Completed". The mark keeps every rule off it. */
const NAME = "·";

const RANK = "(?:largest|smallest|tallest|highest|lowest|longest|shortest|oldest|newest|deepest)";
/** Family does not change with time, so "is" and "was" ask the same of it. Of an office they do not. */
const FAMILY = "father|mother|son|daughter|brother|sister|husband|wife|spouse|grandfather|grandmother|uncle|aunt";
/** One order for "Oslo's largest lake", "the largest lake of Oslo" and "which lake is the largest in Oslo". */
function inOrder(text: string): string {
  let t = text.replace(/s' /g, "s's ").replace(/^((?:in|on|at|from|to|for|of|by|with) )?which /, "$1what ");
  // With two owners in a row it is not clear what belongs to whom.
  if (t.match(/'s\b/g)?.length === 1)
    t = t.replace(new RegExp(`((?:${NAME}\\S+ )*[^\\s']+)'s ((?:(?!(?:was|were|is|are|did|does|do|${FORMS.done}|${PLACE})\\b)[^${NAME}\\s]+ ?)+)`),
      (_, owner: string, owned: string) => `${owned.trim()} of ${owner}${owned.endsWith(" ") ? " " : ""}`);
  return t.replace(new RegExp(`^what (\\S+) (is|was) (${RANK}) (?:in|of) `), "what $2 $3 $1 of ").replace(new RegExp(`\\b(${RANK} \\S+) in `, "g"), "$1 of ")
    .replace(/^(who|what) (is|are) (?:current|present) (?=\S+(?: \S+)? of )(?!tense)/, "$1 $2 ")
    .replace(new RegExp(`^who was ((?:${FAMILY}) of )`), "who is $1");
}

/** Lower case, without "the", with names marked. "The Game" keeps its article, as "Game" is another film. Null when capitals say nothing, as in a headline. */
function plain(text: string): string | null {
  let t = text.normalize("NFKC").replace(/[’‘]/g, "'").replace(/["“”]/g, "").replace(/\b(what|who|where|when|how)'s\b/gi, "$1 is");
  for (const [from, to] of ALIASES) t = t.replace(from, to);
  const list = t.split(/\s+/).map((w) => w.replace(/^[(]+|[)?!.;:]+$/g, "")).filter(Boolean);
  const letters = list.filter((w) => /^\p{L}/u.test(w));
  if (letters.length > 4 && letters.filter((w) => /^\p{Lu}/u.test(w)).length > letters.length * 0.8) return null;
  const marked = list.map((w, i) => (i && /^\p{Lu}/u.test(w) && !(w === "I" || (w === "The" && !/^\p{Lu}|^\d/u.test(list[i + 1] ?? ""))) ? NAME : "") + w.toLowerCase());
  t = marked.filter((w) => w !== "the").join(" ").replace(POLITE, "").replace(/,? please$/, "").replace(FRONTED, "$2 $1").trim();
  return inOrder(t);
}
const unmarked = (text: string) => text.replaceAll(NAME, "").replace(/,(?=\s|$)/g, "").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------------------------------------- clauses

const PLACE = "in|at|on|during|from|to|for|with|into|under|after|before|since|until|near";
/** "apollo 11 on moon" is a thing and where. "treaty of versailles" stays whole. */
const split = (text: string): [string, string] => {
  const at = text.search(new RegExp(`(?:^| )(?:${PLACE}) `));
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at)];
};
interface Clause {
  agent: string;
  verb: string;
  object: string;
  more: string;
}
const BE = "was|were|is|are";
const match = (text: string, pattern: string) => text.match(new RegExp(`^(?:${pattern})$`));
const clause = (verb: string, object: string, more = "", agent = ""): Clause => ({
  verb: verb === "come out" ? "release" : verb,
  // Building work that is completed is the building completed.
  object: verb === "complete" ? object.trim().replace(/^(?:construction|building) of /, "") : object.trim(),
  more: more.trim(),
  agent: /^(?:they|people|someone)$/.test(agent.trim()) ? "" : agent.trim(),
});

/** What happened, read from a question after its question word, or from a statement. Null when no known verb fits. */
function clauseOf(text: string): Clause | null {
  let m: RegExpMatchArray | null;
  // "was instagram bought by facebook in 2012", "instagram was bought by facebook"
  for (const shape of [`(?:${BE}) (.+?) (${FORMS.done})(?: (.+))?`, `(.+?) (?:${BE}) (${FORMS.done})(?: (.+))?`])
    if ((m = match(text, shape))) {
      const verb = verbOf(m[2], "done")!;
      const by = m[3]?.match(/^by (.+)$/);
      if (!by) return clause(verb.id, m[1], m[3]);
      const [agent, more] = split(by[1]);
      return clause(verb.id, m[1], more, agent);
    }
  // "was the signing of the treaty", "did the signing of the treaty take place"
  if ((m = match(text, `(?:${BE}) (${FORMS.event}) of (.+)`) ?? match(text, `did (${FORMS.event}) of (.+) (?:take place|happen|occur)`))) {
    const verb = verbOf(m[1], "event")!;
    // "When was the release of hostages" and "when was the end of" fit as well: both name the thing it happened to.
    const [object, more] = split(m[2]);
    return clause(verb.id, object, more);
  }
  // "did facebook buy instagram", "did the titanic sink"
  if ((m = match(text, `did (.+?) (${FORMS.bare})(?: (.+))?`))) {
    const verb = verbOf(m[2], "bare")!;
    const [object, more] = split(m[3] ?? "");
    if (verb.self && !object) return clause(verb.id, m[1], more);
    return clause(verb.id, object, more, m[1]);
  }
  return null;
}
const reading = (kind: Kind, c: Clause, grain?: Reading["grain"]): Reading => ({ kind, grain, agent: unmarked(c.agent), rest: [c.verb, c.object, c.more].map(unmarked).join(" | ") });

const DATE: Array<[string, Reading["grain"]]> = [
  ["when", undefined],
  ["(?:in )?(?:what|which) year", "year"],
  ["(?:in )?(?:what|which) month", "month"],
  ["(?:on )?(?:what|which) (?:exact )?(?:date|day)", "day"],
];
const PLACES = "where|(?:in|at) (?:what|which) (?:place|location)";
/** "Which artist painted it" asks who. A kind of person the verb does not imply would be a further condition. */
const WHO = "who|(?:what|which) (?:person|people)|what is name of person who";
const IMPLIED: Record<string, string> = { write: "author|writer", paint: "artist|painter", discover: "scientist|scientists", invent: "inventor", compose: "composer", design: "designer|architect" };

function readDate(q: string): Reading | null {
  let m: RegExpMatchArray | null;
  for (const [word, grain] of DATE) {
    if ((m = match(q, `(?:${word}) (.+)`))) {
      const body = m[1].replace(/ (?:on|in)$/, ""); // "what date was it signed on"
      const c = clauseOf(body);
      return c ? reading("when", c, grain) : { kind: "when", grain, agent: "", rest: unmarked(body) };
    }
    if ((m = match(q, `(.+?) (?:${word})`))) {
      const c = clauseOf(m[1]);
      if (c) return reading("when", c, grain);
    }
  }
  // "what is the release date of X", "what was the date of the signing of X", "what is X's date of birth"
  const named = `(?:(${FORMS.event}) date|date of (${FORMS.event}))`;
  if ((m = match(q, `what (?:is|was) ${named} of (.+)`))) {
    const [object, more] = split(m[3]);
    return reading("when", clause(verbOf(m[1] ?? m[2], "event")!.id, object, more), "day");
  }
  if ((m = match(q, `what (?:is|was) (.+)'s ${named}`))) return reading("when", clause(verbOf(m[2] ?? m[3], "event")!.id, m[1]), "day");
  return null;
}

function readPlace(q: string): Reading | null {
  let m = match(q, `(?:${PLACES}) (.+)`);
  if (m && !/^(?:was|is) birthplace\b/.test(m[1])) {
    const c = clauseOf(m[1]);
    return c ? reading("where", c) : { kind: "where", agent: "", rest: unmarked(m[1].replace(/^(is|are) (.+) (?:located|situated)$/, "$1 $2")) };
  }
  m = match(q, `(?:what|where) (?:is|was) (?:birthplace|place of birth) of (.+)`) ?? match(q, `what (?:is|was) (.+)'s (?:birthplace|place of birth)`);
  if (m) return reading("where", clause("born", m[1]));
  m = match(q, `(?:what|where) (?:is|was) place of death of (.+)`);
  return m && reading("where", clause("die", m[1]));
}

function readPerson(q: string): Reading | null {
  let m: RegExpMatchArray | null;
  const who = (verb: string, object: string, more = "") => reading("who", { ...clause(verb, object, more), agent: "?" });
  // The object is asked for: "who did england beat", "who was beaten by england".
  if ((m = match(q, `(?:who|whom) did (.+?) (${FORMS.bare})(?: (.+))?`))) return reading("who", clause(verbOf(m[2], "bare")!.id, "?", m[3], m[1]));
  if ((m = match(q, `who (?:${BE}) (${FORMS.done}) by (.+)`))) {
    const [agent, more] = split(m[2]);
    return reading("who", clause(verbOf(m[1], "done")!.id, "?", more, agent));
  }
  // The doer is asked for.
  if ((m = match(q, `(?:who (?:${BE})|by whom (?:${BE})) (.+?) (${FORMS.done})( by)?`)) && /^by whom/.test(q) !== !!m[3]) return who(verbOf(m[2], "done")!.id, m[1]);
  if ((m = match(q, `(.+?) (?:${BE}) (${FORMS.done}) by whom?`))) return who(verbOf(m[2], "done")!.id, m[1]);
  if ((m = match(q, `(?:who|what) (?:${BE}) (${FORMS.doer})s? of (.+)`)) && q.startsWith("who")) return who(verbOf(m[1], "doer")!.id, ...split(m[2]));
  if ((m = match(q, `who (?:${BE}) (.+)'s? (${FORMS.doer})s?`))) return who(verbOf(m[2], "doer")!.id, m[1]);
  const started = (id: string) => (id === "start" ? "found" : id); // of a company. Nobody founds a war.
  if ((m = match(q, `(?:${WHO}) (${FORMS.past}) (.+)`))) return who(started(verbOf(m[1], "past")!.id), ...split(m[2]));
  if ((m = match(q, `(?:what|which) (\\S+) (${FORMS.past}) (.+)`))) {
    const { id } = verbOf(m[2], "past")!;
    if (match(m[1], IMPLIED[id] ?? "(?!)")) return who(id, ...split(m[3]));
  }
  return null;
}

/** "now" only when no year says otherwise. */
const tense = (be: string, rest: string) => (/\b(?:1\d{3}|20\d\d)\b/.test(rest) ? "" : /^(?:is|are|live|does|do|can)$/.test(be) ? "now " : "then ");

function readRest(q: string): Reading | null {
  let m: RegExpMatchArray | null;
  const one = (kind: Kind, rest: string): Reading => ({ kind, agent: "", rest: unmarked(rest) });
  m = match(q, `what (?:does|do) (?:(?:abbreviation|acronym|initials|letters) )?(\\S+) stand for`) ?? match(q, `what is (\\S+) short for`) ??
    match(q, `what is (\\S+) an (?:abbreviation|acronym) (?:of|for)`) ?? match(q, `what is full (?:form|name) of (\\S+)`) ?? match(q, `(\\S+) stands for what`);
  // Only letters can stand for words: "the full name of Madonna" is another matter.
  if (m && /^\p{Lu}[\p{Lu}\p{N}.&-]+$/u.test(m[1].replace(NAME, "").toUpperCase()) && m[1].replace(NAME, "").length <= 8) return one("stands", m[1]);
  if ((m = match(q, `what is (?:definition|meaning) of (.+)`) ?? match(q, `define (.+)`) ?? match(q, `what does (.+) mean`) ?? match(q, `what is meant by (.+)`))) return one("means", m[1]);
  if ((m = match(q, `how did (.+) die`) ?? match(q, `what (?:is|was) cause of death of (.+)`) ?? match(q, `what (?:is|was) (.+)'s cause of death`) ?? match(q, `what did (.+) die (?:of|from)`))) return one("cause of death", m[1]);
  if ((m = match(q, `what (is|was) population of (.+)`) ?? match(q, `how many people (live|lived) in (.+)`))) return one("count", `${tense(m[1], m[2])}population | ${m[2]}`);
  if ((m = match(q, `what (is|was) ([^' ]+(?: [^' ]+)?)'s population(?: (.+))?`))) return one("count", `${tense(m[1], m[3] ?? "")}population | ${m[2]} ${m[3] ?? ""}`);
  // "how many exports does the plan allow", "how many exports are allowed on the plan", "what is the number of exports the plan allows"
  const allowed = (what: string, by: string) => one("count", `allow | ${what} | ${by.replace(/^(·free|free|·pro|pro) plan of (\S+)$/, "$2 $1 plan")}`);
  if ((m = match(q, `how many (.+?) (?:does|do) (.+) (?:allow|permit)`) ?? match(q, `how many (.+?) (?:is|are) (?:allowed|permitted) (?:on|by|in|under|with) (.+)`))) return allowed(m[1], m[2]);
  if ((m = match(q, `what is number of (\\S+) (.+) (?:allows|permits)`))) return allowed(m[1], m[2]);
  if ((m = match(q, `how (?:do i|can i|do you|to) (.+)`))) return one("other", `how to ${m[1]}`);
  return null;
}

/** The question as a fixed form, or null when it cannot be read on its own. */
export function readQuestion(question: string): Reading | null {
  const q = plain(question);
  if (!q || /\b(?:it|its|he|she|his|hers?|him|them|their|theirs|this|that one|these|those|here|there)\b/.test(q)) return null;
  // "In what county was she born" is "what county was she born in".
  const other = unmarked(q.replace(/^(in|on|at|from|to|for|of|by|with) (what .+)$/, "$2 $1"));
  return readDate(q) ?? readPlace(q) ?? readPerson(q) ?? readRest(q) ?? { kind: "other", agent: "", rest: other };
}

// -------------------------------------------------------------------------------------------------- same?

const GENERIC = new Set("a an and of in on for about to by with or is was are were what when where who which how why did does do history facts fact info information details detail background overview research date dates year".split(" "));
const wordsIn = (text: string) => text.normalize("NFKC").replace(/['’]s\b/g, "").match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*(?<![.-])/gu) ?? [];
/** Names and numbers in the search that the question itself leaves out. Null when lower case hides which words are names. */
function setting({ query, question }: Asked): string | null {
  const inQuestion = new Set(wordsIn(question).map((w) => w.toLowerCase()));
  const extra = wordsIn(query).filter((w) => !inQuestion.has(w.toLowerCase()) && !GENERIC.has(w.toLowerCase()) && !/^the$/i.test(w));
  if (extra.length && !/\p{Lu}/u.test(query)) return null;
  return [...new Set(extra.filter((w, i) => /^\p{Lu}|\p{N}/u.test(w) && !(i === 0 && query.startsWith(w) && extra.length === wordsIn(query).length)).map((w) => w.toLowerCase()))].sort().join(" ");
}

const MONTH = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
const HOLDS = {
  year: (t: string) => /\b[12]\d{3}\b/.test(t),
  month: (t: string) => MONTH.test(t) || /\b[12]\d{3}-\d\d\b/.test(t),
  day: (t: string) => new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH.source}|${MONTH.source}\\.? \\d{1,2}(?!\\d)|\\b[12]\\d{3}-\\d\\d-\\d\\d\\b`, "i").test(t),
};

/** Whether what was saved for one question answers the other. quotes is what was saved. */
export function sameQuestion(saved: Asked, asked: Asked, quotes: Array<{ text: string }>): boolean {
  const [a, b] = [readQuestion(saved.question), readQuestion(asked.question)];
  if (!a || !b || a.kind !== b.kind || a.rest !== b.rest) return false;
  const around = setting(saved);
  if (around === null || around !== setting(asked)) return false;
  const said = quotes.map((q) => q.text).join("\n");
  if (a.agent !== b.agent) {
    // "When was penicillin discovered" and "when did Fleming discover it" are one question only if Fleming did.
    if (a.kind !== "when" || a.agent || !quotes.some((q) => wordsIn(b.agent).every((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(q.text)))) return false;
  }
  return !b.grain || b.grain === a.grain || HOLDS[b.grain](said);
}
