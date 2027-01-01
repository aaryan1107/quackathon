// A row whose asked cell holds nothing is not an answer. The other cells of that row still are.
import test from "node:test";
import assert from "node:assert/strict";
import { research } from "../server/research.js";

const row = (cells: string[], tag = "td") => `<tr>${cells.map((c) => (c.startsWith("<") ? c : `<${tag}>${c}</${tag}>`)).join("")}</tr>`;
const table = (head: string[], ...rows: string[][]) => `<table>${row(head, "th")}${rows.map((r) => row(r)).join("")}</table>`;
/** A bar drawn by a style sheet, as charts.css does it. */
const DRAWN = '<td style="--size:0.8"></td>';

let runs = 0;
async function ask(body: string, question: string, title = "Report") {
  const map = await research({
    project: `blank-${++runs}`, query: question,
    inputs: [{ kind: "html", url: "https://a.example/report", content: `<html><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>` }],
    budget: { maxCalls: 0, localModel: false },
  });
  assert.doesNotMatch(JSON.stringify(map), /0\.8/, "a value from a style sheet is never read");
  return { map, quotes: map.questions[0].candidates.map((id) => map.evidence.find((e) => e.id === id)!.quote) };
}
const open = async (body: string, question: string, reason?: string, title?: string) => {
  const { map, quotes } = await ask(body, question, title);
  assert.deepEqual(quotes, [], question);
  assert.notEqual(map.status, "found", question);
  const gap = map.gaps.find((g) => g.question === "q1");
  assert.ok(gap, question);
  if (reason) assert.equal(gap.reason, reason, question);
};
const answers = async (body: string, question: string, quote: string, title?: string) => {
  const { map, quotes } = await ask(body, question, title);
  assert.equal(quotes[0], quote, question);
  assert.equal(map.status, "found", question);
};

const years = table(["Year", "Progress"], ["2018", "40%"], ["2019", DRAWN], ["2020", "0"]);

test("an empty cell leaves the question open, and a zero answers it", async () => {
  for (const q of ["What was the progress in 2019?", "What is the 2019 progress value?", "How much progress was made in 2019?", "What progress value does the chart show for 2019?"]) await open(years, q, "blank_cell");
  await answers(years, "What was the progress in 2018?", "| 2018 | 40% |");
  await answers(years, "What was the progress in 2020?", "| 2020 | 0 |");
  await answers(`<p>The progress in 2019 was 80%.</p>${years}`, "What was the progress in 2019?", "The progress in 2019 was 80%.");
  await open(table(["Year", "Progress"], ["2019", "(nothing read)"]), "What was the progress in 2019?", "blank_cell");
});

test("only the asked column has to be filled", async () => {
  const plans = table(["Plan", "Price", "Seats", "Storage"], ["Free", "$0", "3", ""], ["Pro", "", "25", "—"], ["Team", "$30", "N/A", "100 GB"]);
  await answers(plans, "What is the price of the Free plan?", "| Free | $0 | 3 |  |");
  await answers(plans, "How many seats does the Pro plan have?", "| Pro |  | 25 | — |");
  for (const q of ["What is the storage of the Free plan?", "What seats and storage does the Free plan have?", "Is storage available on the Free plan?", "What is the price of the Pro plan?", "What is the storage for Pro?", "How many seats does the Team plan have?"]) await open(plans, q, "blank_cell");
});

test("a column with a longer name does not stand in for a blank one", async () => {
  const plans = table(["Plan", "Price", "Price note", "Old price"], ["Free", "$0", "", "$5"], ["Pro", "", "per seat", "$20"]);
  await answers(plans, "What is the price of the Free plan?", "| Free | $0 |  | $5 |");
  await answers(plans, "What was the old price of the Pro plan?", "| Pro |  | per seat | $20 |");
  await open(plans, "What is the price of the Pro plan?", "blank_cell");
  await open(plans, "What is the price note of the Free plan?", "blank_cell");
  await answers(table(["Code", "Meaning", "Owner"], ["a|b", "", "Ops"], ["c|d", "either", "Dev"]), "What is the meaning of code c|d?", "| c\\|d | either | Dev |");
  await open(table(["Code", "Meaning", "Owner"], ["a|b", "", "Ops"], ["c|d", "either", "Dev"]), "What is the meaning of code a|b?");
});

test("a printed dash or N/A answers whether there is a value, never what it is", async () => {
  const models = table(["Model", "Warranty"], ["X1", "N/A"], ["X2", "2 years"], ["X3", "—"]);
  await answers(models, "Is the warranty of the X1 model unavailable?", "| X1 | N/A |");
  await open(models, "What is the warranty of the X1 model?", "blank_cell");
  await open(models, "Is the warranty of the X3 model more than 1 year?");
  await answers(table(["Feature", "Free", "Pro"], ["Audit log", "–", "Yes"]), "Does the Free plan include the audit log?", "| Audit log | – | Yes |");
  // An empty cell may be drawn, so it does not even show that there is nothing.
  await open(years, "Is the progress for 2019 blank?", "blank_cell");
});

test("a heading inside a table is not a row of values", async () => {
  await open(`<table>${row(["Year", "Progress"], "th")}${row(["2018", "4%"])}<tr><th colspan="2">2019</th></tr>${row(["Q1", "5%"])}</table>`, "What was the progress in 2019?");
  await open(`<table>${row(["Region", "Orders", "Returns"], "th")}${row(["Kenya", "9", "2"])}<tr><th colspan="3">Europe</th></tr>${row(["France", "5", "1"])}</table>`, "What were the orders in Europe?");
  const note = "All ticket prices exclude VAT of the city";
  await answers(`<table>${row(["Ticket", "Price"], "th")}<tr><td colspan="2">${note}</td></tr>${row(["Adult", "$5"])}</table>`, "Do ticket prices exclude VAT?", `| ${note} | ${note} |`);
});

test("a count belongs to what its column or label names", async () => {
  const channel = table(["asked for", "description", "handle", "name", "view count"], ["id=@3blue1brown", "My name is Grant. Videos here cover maths, for 5 years.", "@3blue1brown", "3Blue1Brown", "816190053"]);
  for (const q of ["How many subscribers does the YouTube channel @3blue1brown have?", "What is the subscriber count of @3blue1brown?"]) await open(channel, q, undefined, "YouTube channel");
  await open(table(["Channel", "Channel views"], ["Alpha", "816190053"]), "How many subscribers does the channel Alpha have?");
  const { quotes } = await ask(channel, "How many views does the YouTube channel @3blue1brown have?", "YouTube channel");
  assert.match(quotes[0], /816190053/);
  await answers(table(["Statistic", "Value"], ["Subscribers", "7.1M"], ["Views", "816190053"]), "How many subscribers does the channel have?", "| Subscribers | 7.1M |", "Channel");
  await answers(table(["Channel", "Subscriber count", "View count"], ["Alpha", "7.1M", "99"]), "How many subscribers does Alpha have?", "| Alpha | 7.1M | 99 |");
  await answers(table(["User", "Limit per hour"], ["Authenticated", "5,000"], ["Guest", "60"]), "How many requests per hour can an authenticated user make?", "| Authenticated | 5,000 |");
  await answers(table(["Plan", "Value"], ["Team", "25"]).replace("<table>", "<table><caption>Customers by plan</caption>"), "How many customers does the Team plan have?", "| Team | 25 |");
});

test("an industrial average does not name an industry", async () => {
  await open("<p>Stripe was compared with the Dow Jones Industrial Average in 2024.</p>", "What industry is Stripe in?");
  await answers("<p>Stripe works in the payments industry.</p>", "What industry is Stripe in?", "Stripe works in the payments industry.");
});
