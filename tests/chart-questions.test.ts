// A question about a chart is answered only by what the chart itself states. Anything else stays open.
import test from "node:test";
import assert from "node:assert/strict";
import { research } from "../server/research.js";

const T = (x: number, y: number, t: string) => `<text x="${x}" y="${y}">${t}</text>`;
const plans = ["Free", "Team", "Business"].map((n, i) => T(60 + i * 80, 220, n)).join("");
const values = ["28", "55", "41"].map((v, i) => T(60 + i * 80, 100, v)).join("");
const printed = `<svg><title>Customers by plan</title>${plans}${values}</svg>`;
// The scale of an axis, and no value printed on any bar.
const axis = [0, 25, 50].map((v, i) => T(20, 200 - i * 50, String(v))).join("");
const bare = `<svg><title>Customers by plan</title>${axis}${plans}</svg>`;
const points = `<svg aria-label="Chart of customers by plan"><path aria-label="plan: Free; sales: 28"/><path aria-label="plan: Team; sales: 55"/></svg>`;
const table = `<table><caption>Customers by plan</caption><tr><th>Plan</th><th>Customers</th></tr><tr><td>Free</td><td>28</td></tr><tr><td>Team</td><td>55</td></tr></table>`;
const QUESTION = "What value does the chart show for the Team plan?";

let runs = 0;
const ask = (body: string, question: string | string[] = QUESTION, mapTokens?: number) =>
  research({
    project: `chart-question-${++runs}`,
    query: "Customers by plan",
    questions: [question].flat(),
    inputs: [{ kind: "html", url: "https://a.example/customers", content: `<html><head><title>Customers</title></head><body><main><h1>Customers by plan</h1>${body}</main></body></html>` }],
    budget: { maxCalls: 0, ...(mapTokens ? { mapTokens } : {}) },
  });
type Result = Awaited<ReturnType<typeof ask>>;
const candidates = (map: Result) => map.evidence.filter((e) => map.questions[0].candidates.includes(e.id)).map((e) => e.quote);
const reasons = (map: Result) => map.gaps.map((g) => g.reason);
const unexamined = (map: Result, message?: string) => {
  assert.ok(reasons(map).includes("visual_unexamined"), message ?? JSON.stringify(map.gaps));
  assert.notEqual(map.status, "found", message);
};
const answered = (map: Result, quote: string) => {
  assert.ok(candidates(map).includes(quote), JSON.stringify(map.evidence));
  assert.deepEqual(map.gaps, []);
  assert.equal(map.status, "found");
};

test("a value read off a chart's own labels answers a question about the chart", async () => {
  answered(await ask(printed), "| Team | 55 |");
});

test("a point the chart describes for itself answers it too", async () => {
  answered(await ask(points, "What sales does the chart show for the Team plan?"), "plan: Team; sales: 55");
});

test("text on the page that also says chart does not get in the way", async () => {
  answered(await ask(`<p>The chart counts customers at the end of June.</p>${printed}`), "| Team | 55 |");
});

test("a table beside an unread chart may be about something else, so the chart stays unexamined", async () => {
  unexamined(await ask(`<figure><img src="a.png" alt="Bars"></figure>${table}`, "How many customers does the chart show for the Team plan?"));
});

test("bars without printed values leave the question open", async () => {
  unexamined(await ask(bare, "What does the chart show for Team?"));
  unexamined(await ask(bare));
});

test("a caption, an alt text, chart labels or prose near a chart do not answer it, even when quoted", async () => {
  const said = "The value for the Team plan in the chart is 55.";
  const bodies = {
    caption: `<figure><img src="a.png"><figcaption>${said}</figcaption></figure>`,
    alt: `<figure><img src="a.png" alt="${said}"></figure>`,
    canvas: `<canvas aria-label="${said}"></canvas>`,
    labels: `<figure><img src="a.png"><i data-value="${said}"></i></figure>`,
    description: `<figure><svg><title>Customers</title><desc>${said}</desc>${plans}</svg></figure>`,
    prose: `<p>${said}</p>${bare}`,
  };
  for (const [name, body] of Object.entries(bodies)) {
    const map = await ask(body);
    assert.ok(candidates(map).some((q) => q.includes("is 55")), `${name}: ${JSON.stringify(map.evidence)}`);
    unexamined(map, name);
  }
});

test("colour, looks and what is on screen stay unexamined, even when a row was matched", async () => {
  for (const question of [
    "What colour is the Team plan value in the chart?",
    "What value does the chart in the video show for the Team plan?",
    "What value is on screen in the chart for the Team plan?",
    "What value does the slide with the chart show for the Team plan?",
  ]) {
    const map = await ask(printed, question);
    assert.ok(candidates(map).includes("| Team | 55 |"), `${question}: ${JSON.stringify(map.evidence)}`);
    unexamined(map, question);
  }
});

test("a row that did not fit in the result does not count as an answer", async () => {
  // Long answers to other questions come before a second quote for this one, so the row is what gets left out.
  const long = (start: string) => `${start} ${"and the same is written again in the yearly handbook for every office ".repeat(9)}today.`;
  const said = "The value for the Team plan was checked by the plan team.";
  const others = [["parking permit", "renewed"], ["library card", "replaced"], ["fire alarm", "tested"], ["visitor badge", "printed"]];
  const body = `<p>${said}</p>${printed}${others.map(([thing, done]) => `<p>${long(`The ${thing} is ${done} at the front desk`)}</p>`).join("")}`;
  const questions = [QUESTION, ...others.map(([thing, done]) => `Where is the ${thing} ${done}?`)];
  const run = (mapTokens: number) => ask(body, questions, mapTokens);
  const full = await run(4000);
  assert.equal(candidates(full)[0], said, "the prose has to rank first for this to test anything");
  assert.ok(candidates(full).includes("| Team | 55 |"), JSON.stringify(full.evidence));
  assert.ok(!reasons(full).includes("visual_unexamined"), JSON.stringify(full.gaps));
  const short = await run(600);
  assert.ok(!candidates(short).includes("| Team | 55 |"), JSON.stringify(short.evidence));
  unexamined(short);
});

test("review: the heading we put over matched values does not answer a question about something else", async () => {
  const share = ["Norway", "Brazil", "Germany"].map((n, i) => T(60 + i * 80, 220, n)).join("") + ["99.0%", "86.6%", "59.1%"].map((v, i) => T(60 + i * 80, 100 + i * 10, v)).join("");
  const none = async (body: string, question: string) => {
    const map = await ask(body, question);
    assert.deepEqual(candidates(map), [], question);
    assert.notEqual(map.status, "found", question);
  };
  await none(`<svg><title>Share of electricity from renewables</title>${share}</svg>`, "What is the value of Norway's coal share?");
  for (const q of ["What is the value of Team churn?", "What is the value of the Team refund?", "What is the Team plan's storage value?", "What is the label value of Free storage?", "What value does the chart show for Team churn?"]) await none(printed, q);
});

test("review: prose does not answer a question about a chart", async () => {
  const none = async (body: string, question: string) => assert.notEqual((await ask(body, question)).status, "found", question);
  await none(`<p>Our chart of accounts was migrated.</p><h2>Norway</h2><p>Norway recorded 4 storms in May.</p>`, "How many storms does the chart show for Norway?");
  await none(`<p>This chart is updated monthly. The pricing chart is on another page.</p><p>Team support is available by email on weekdays.</p>`, "What does the chart show for Team support?");
});
