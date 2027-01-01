// Earlier research answers a question put in other words, and never a different question. Synthetic pages, no network.
import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CallError, DIRECT, projectDir, setTransport } from "../server/cache.js";
import { stabilityOf, type Fact } from "../server/memory.js";
import { namespaceOf, openEvidence, readGraph, research } from "../server/research.js";
import { sameQuestion } from "../server/rewording.js";

const said = (text: string) => [{ text }];
const same = (a: string, b: string, quote = "It was on 4 May 1931.") => sameQuestion({ query: a, question: a }, { query: b, question: b }, said(quote));
interface Item { t: string; p: string; q: string; a: string; same: string[]; diff: Array<[string, string | null]> }
const items = readFileSync(new URL("../bench/rewording/seen.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Item);

test("the same question in other words is recognised", () => {
  const missed = items.flatMap((i) => i.same.filter((q) => !sameQuestion({ query: i.q, question: i.q }, { query: q, question: q }, said(i.p))));
  const all = items.reduce((n, i) => n + i.same.length, 0);
  assert(missed.length <= all * 0.1, `${missed.length} of ${all} missed: ${missed.join(" | ")}`);
});

test("a question that differs in any detail is not the same question", () => {
  for (const i of items) for (const [q] of i.diff) assert(!sameQuestion({ query: i.q, question: i.q }, { query: q, question: q }, said(i.p)), `${i.q} / ${q}`);
  for (const [a, b] of [
    ["Who killed Oswald?", "Who was killed by Oswald?"],
    ["Who killed Oswald?", "Who did Oswald kill?"],
    ["When did Ford buy Jaguar?", "When did Jaguar buy Ford?"],
    ["When did Ford buy Jaguar?", "When was Ford bought by Jaguar?"],
    ["When was the bridge not opened?", "When was the bridge opened?"],
    ["Who wrote Finished?", "Who wrote Completed?"],
    ["Who wrote The Start?", "Who wrote The Beginning?"],
    ["When was the bridge built?", "When was the bridge completed?"],
    ["When was Node.js 18 released?", "When was Node.js 18.1 released?"],
    ["When was the film released?", "When was the film announced?"],
    ["What was the population of Norway in 2011?", "What was the population of Norway?"],
    ["Who founded Acme in 1990?", "Who founded Acme in 1991?"],
    ["When was Henry V born?", "When was Henry VI born?"],
    ["Who was the first director of the CIA?", "Who was the director of the CIA?"],
    ["What does HIV mean?", "What does HIV stand for?"],
    ["When did the club start?", "When did the club start losing?"],
    ["Who directed The Game?", "Who directed Game?"],
  ]) assert(!same(a, b), `${a} / ${b}`);
});

test("whose, which and where can stand in another order, as long as they stay the same", () => {
  for (const [a, b] of [
    ["What is Oklahoma's largest city?", "Which city is the largest in Oklahoma?"],
    ["What is Oklahoma's largest city?", "What is the largest city in Oklahoma?"],
    ["Who is the mayor of Oklahoma's largest city?", "Who is the mayor of the largest city in Oklahoma?"],
    ["Who is India's defence minister?", "Who is the present defense minister of India?"],
    ["What county was Suzanne Reynolds born in?", "In which county was Suzanne Reynolds born?"],
    ["Where did Steve Hillage die?", "What was Steve Hillage's place of death?"],
    ["Who was the dad of Leopold Mozart?", "Who is Leopold Mozart's father?"],
    ["Who was David Rossis' employer?", "Who was the employer of David Rossis?"],
  ]) assert(same(a, b), `${a} / ${b}`);
  for (const [a, b] of [
    ["Who is the mayor of Oslo?", "Who was the mayor of Oslo?"],
    ["Who was the last mayor of Oslo?", "Who was the mayor of Oslo?"],
    ["What is the largest city in Oklahoma?", "What is the second largest city in Oklahoma?"],
    ["What is the largest city in Oklahoma?", "What is the capital of Oklahoma?"],
    ["What is the largest city in Oklahoma?", "What is the largest lake in Oklahoma?"],
    ["What county was Suzanne Reynolds born in?", "What country was Suzanne Reynolds born in?"],
    ["Where did Steve Hillage die?", "Where was Steve Hillage born?"],
    ["Who was Leopold Mozart's father?", "Who was Leopold Mozart's grandfather?"],
    ["Who was the father of Mozart's wife?", "Who was the wife of Mozart's father?"],
    ["Who was Mozart's father's employer?", "Who was Mozart's employer's father?"],
    ["Who is Anna's son?", "Whose son is Anna?"],
    ["What is the present tense of go?", "What is the tense of go?"],
  ]) assert(!same(a, b), `${a} / ${b}`);
});

test("a finer date, or a name the saved quote does not have, is not taken on trust", () => {
  const when = "When was the Meridian Bridge opened?";
  assert(same(when, "What year was the Meridian Bridge opened?", "The Meridian Bridge was opened in 1931."));
  assert(!same(when, "On what date was the Meridian Bridge opened?", "The Meridian Bridge was opened in 1931."));
  assert(!same(when, "In which month was the Meridian Bridge opened?", "The Meridian Bridge was opened in 1931."));
  assert(same(when, "On what date was the Meridian Bridge opened?", "The Meridian Bridge was opened on 4 May 1931."));
  const bought = "When was Jaguar bought?";
  assert(same(bought, "When did Tata buy Jaguar?", "Tata bought Jaguar in 2008."));
  assert(!same(bought, "When did Ford buy Jaguar?", "Tata bought Jaguar in 2008."));
});

test("the search around a question counts when it names something else", () => {
  const ask = (query: string, question: string) => ({ query, question });
  const q = "When was the Old Bridge built?";
  const again = "In what year was the Old Bridge constructed?";
  const quote = said("The Old Bridge was built in 1890.");
  assert(sameQuestion(ask("Old Bridge history", q), ask(again, again), quote));
  assert(sameQuestion(ask("Springfield, Illinois", q), ask("Springfield Illinois", again), quote));
  assert(!sameQuestion(ask("Springfield, Illinois", q), ask("Springfield, Ohio", again), quote));
  assert(!sameQuestion(ask("Springfield, Illinois", q), ask(again, again), quote));
  assert(!sameQuestion(ask("Old Bridge", "When was it built?"), ask("Old Bridge", "In what year was it constructed?"), quote), "it could be anything");
});

test("a one-time event is lasting however it is asked, and what can happen again is not", () => {
  const kind = (q: string, text = "It was in 1912.") => stabilityOf(q, null, [{ text, version: null }]);
  for (const q of ["When did the Titanic sink?", "When did Pierre de Coubertin found the Olympic Committee?", "What year did Eiffel complete the tower?", "Who directed Metropolis?", "When was the telephone patented?", "Who killed Abraham Lincoln?"])
    assert.equal(kind(q), "stable", q);
  for (const q of ["When did the season start?", "Who won the cup?", "Who owns the Mona Lisa?", "When does the boat sink?", "Who bought Jaguar?", "Who approves the design?", "Where can I find the release form?", "When did they release the update?"]) assert.equal(kind(q), "may_change", q);
  assert.equal(kind("When did the Titanic sink?", "The ship has not been found."), "may_change");
});

// -------------------------------------------------------------------------------------------- end to end

const DAY = 86_400_000;
const BRIDGE = "https://bridges.example.org/meridian";
const PLANS = "https://docs.example.org/plans";
let calls: string[] = [];
let pages: Record<string, string> = {};
let hits: string[] = [];
const page = (title: string, body: string) => `<html><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const facts = () => {
  const dir = join(projectDir(namespaceOf(undefined)), "facts");
  try {
    return readdirSync(dir).map((f) => ({ at: join(dir, f), fact: JSON.parse(readFileSync(join(dir, f), "utf8")) as Fact }));
  } catch {
    return [];
  }
};
const quote = (map: any, q = 0) => map.evidence.find((e: any) => e.id === map.questions[q].candidates[0])?.quote;
const later = (days: number) => {
  mock.timers.setTime(Date.now() + days * DAY);
  calls = [];
};

beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T06:00:00Z") });
  process.env.QUACK_CACHE_DIR = mkdtempSync(join(tmpdir(), "quack-rewording-"));
  process.env.QUACK_CACHE_MODE = "live";
  process.env.QUACK_MAX_LIVE_CALLS = "1000";
  process.env.QUACK_SEMANTIC = process.env.QUACK_READER = process.env.QUACK_SEARCH = "off";
  delete process.env.QUACK_NEO4J_PASSWORD;
  calls = [];
  pages = {
    [BRIDGE]: page("Meridian Bridge", "<p>The Meridian Bridge was completed in 1931 after four years of work.</p>"),
    [PLANS]: page("Alder plans", "<h2>Exports</h2><p>The Alder Free plan allows 20 exports per month.</p>"),
  };
  hits = [BRIDGE];
  setTransport(async (route, payload) => {
    calls.push(route === DIRECT ? `GET ${payload.query?.url}` : route);
    if (route !== DIRECT) {
      if (!/search/.test(route)) throw new CallError("provider", "failed", "no such service");
      return { results: hits.map((url) => ({ url, title: "Result" })) };
    }
    const html = pages[String(payload.query?.url)];
    if (!html) throw new CallError("site", "failed", "missing", 404);
    return { status: 200, body: { html } };
  });
});
afterEach(() => {
  mock.timers.reset();
  setTransport(null);
});

test("a reworded question is answered a month later with the saved quote, no call, and says which question it was", async () => {
  await research({ query: "When was the Meridian Bridge completed?" });
  later(30);
  pages = {};
  const asked = "In what year did they finish building the Meridian Bridge?";
  const map = await research({ query: asked });
  assert.deepEqual(calls, []);
  assert.equal(map.status, "found");
  assert.match(quote(map), /completed in 1931/);
  assert.equal(map.sources[0].via, "graph");
  assert.equal(map.questions[0].text, asked);
  assert.equal(map.questions[0].savedAs, "When was the Meridian Bridge completed?");
  assert.equal(facts().length, 1, "another wording is not a second finding");
  const opened = await openEvidence({ task: map.trace, id: map.questions[0].candidates[0] });
  assert(opened.content.includes("completed in 1931"));
});

test("a near miss is searched and not answered from memory", async () => {
  await research({ query: "When was the Meridian Bridge completed?" });
  for (const query of ["Why was the Meridian Bridge completed?", "When was the Meridian Bridge repainted?", "When was the Meridian Tunnel completed?"]) {
    later(30);
    hits = [];
    const map = await research({ query });
    assert(calls.length > 0, query);
    assert(!map.sources.some((s) => s.via === "graph"), query);
  }
});

test("a reworded question about something that may change rereads the page for free and takes what it says now", async () => {
  hits = [PLANS];
  await research({ query: "How many exports does the Alder Free plan allow?" });
  later(3);
  pages[PLANS] = page("Alder plans", "<h2>Exports</h2><p>The Alder Free plan allows 5 exports per month.</p>");
  const map = await research({ query: "How many exports are allowed on the Alder Free plan?" });
  assert.deepEqual(calls, [`GET ${PLANS}`]);
  assert.match(quote(map), /5 exports/);
});

test("a live question in other words is never answered from memory", async () => {
  await research({ query: "When was the Meridian Bridge completed?" });
  later(30);
  await research({ query: "When was the current Meridian Bridge completed?" });
  assert(calls.length > 0);
});

test("a brief result, which agents get by default, is saved and reused like a full one", async () => {
  await research({ query: "When was the Meridian Bridge completed?", detail: "brief" });
  assert.equal(facts().length, 1);
  assert.equal(facts()[0].fact.question, "When was the Meridian Bridge completed?");
  later(30);
  const map = await research({ query: "What year was the Meridian Bridge finished?", detail: "brief" });
  assert.deepEqual(calls, []);
  assert.match(quote(map), /1931/);
  assert.equal(map.questions[0].savedAs, "When was the Meridian Bridge completed?");
});

// ------------------------------------------------------------------------------------------- transcripts

const TALK = "https://www.youtube.com/watch?v=abcdefghijk";
const speak = (...lines: string[]) =>
  setTransport(async (route, payload) => {
    calls.push(route === DIRECT ? `GET ${payload.query?.url}` : route);
    if (route === "supadata:get:/transcript") return { body: { lang: "en", content: lines.map((text, i) => ({ text, offset: i * 10_000 + 3000, duration: 9000 })) } };
    if (/search/.test(route)) return { results: [{ url: TALK, title: "The story of the Meridian Bridge" }] };
    throw new CallError("site", "failed", "missing", 404);
  });

test("a lasting finding from a transcript is saved with its moment and answers later with no call", async () => {
  speak("Welcome back to the history channel everyone.", "The Meridian Bridge was completed in 1931 after four years of work.", "Thank you for watching this episode.");
  const first = await research({ query: "When was the Meridian Bridge completed?" });
  assert.match(quote(first), /1931/);
  assert.equal(facts().length, 1);
  later(30);
  setTransport(async (route) => {
    calls.push(route);
    throw new CallError("provider", "failed", "down");
  });
  const map = await research({ query: "What year was the Meridian Bridge finished?" });
  assert.deepEqual(calls, []);
  const [e] = map.evidence;
  assert.match(e.quote, /completed in 1931/);
  assert.equal(e.startSeconds, first.evidence[0].startSeconds);
  assert.equal(e.link, first.evidence[0].link);
  assert(e.link?.includes("t=13s"), e.link);
  assert.equal(map.sources[0].kind, "timed_transcript", "speech stays labelled as speech");
  const { questions } = (await readGraph({ find: "Meridian Bridge", format: "json" })) as any;
  const node = (await readGraph({ node: questions[0].id, format: "json" })) as any;
  assert.equal(node.quotes[0].url, e.link, "the graph leads to the moment too");
});

test("what a video says about something that changes is not saved", async () => {
  speak("Hello and welcome to the product demo.", "The Alder Free plan allows 20 exports per month on every account.", "Thank you for watching this demo.");
  const map = await research({ query: "How many exports does the Alder Free plan allow?" });
  assert.match(quote(map), /20 exports/);
  assert.equal(facts().length, 0);
});

test("a saved moment that was tampered with is ignored", async () => {
  speak("Welcome back to the history channel everyone.", "The Meridian Bridge was completed in 1931 after four years of work.");
  await research({ query: "When was the Meridian Bridge completed?" });
  const [{ at, fact }] = facts();
  const [q] = fact.quotes;
  for (const segments of ["x", [{ text: "The Meridian Bridge was completed in 1950.", start: 3, end: 9 }], [{ text: q.text, start: "13", end: 20 }], [{ text: q.text, start: -1, end: 20 }]]) {
    writeFileSync(at, JSON.stringify({ ...fact, quotes: [{ ...q, passage: { ...q.passage, segments } }] }));
    later(30);
    await research({ query: "When was the Meridian Bridge completed?", project: undefined });
    assert(calls.length > 0, JSON.stringify(segments));
  }
});
