import test from "node:test";
import assert from "node:assert/strict";
import { chartText, pageText, pairValues, tables, type Label, type Word } from "../server/layout.js";

const L = (x: number, y: number, text: string): Label => ({ x, y, text });
/** A y axis at this x, one tick every 50 units from the bottom up. */
const yAxis = (x: number, ticks: string[]) => ticks.map((t, i) => L(x, 200 - i * 50, t));
const linear = ["0", "50", "100", "150"];

test("line names beside a y axis never take its ticks, on either side of it", () => {
  for (const ticks of [linear, ["0%", "50%", "100%", "150%"], ["$20", "$40", "$60", "$80"], ["0", "500", "1k", "1.5k"], ["500ms", "1s", "1.5s", "2s"], ["1", "10", "100", "1000"], ["1", "10", "100", "1k"], ["-50", "0", "50", "100"]]) {
    for (const [axisAt, namesAt] of [[20, 5], [20, 200], [420, 5], [420, 400]]) {
      const two = [L(namesAt, 98, "Free"), L(namesAt, 55, "Team")];
      const three = ["Max", "Free", "Team"].map((n, i) => L(namesAt, 150 - i * 50, n));
      for (const names of [two, three]) assert.equal(pairValues([...yAxis(axisAt, ticks), ...names]), null, `${ticks} axis at ${axisAt}, names at ${namesAt}`);
    }
  }
});

/** Three names level with three ticks. */
const three = (x: number, ys = [150, 100, 50]) => ["Max", "Free", "Team"].map((n, i) => L(x, ys[i], n));

test("an axis with a tick missing, unevenly picked log ticks, or ticks on both sides is still an axis", () => {
  assert.equal(pairValues([L(20, 200, "0"), L(20, 100, "100"), L(20, 50, "150"), L(20, 0, "200"), ...three(5, [100, 50, 0])]), null);
  const log = [1, 2, 5, 10, 30, 100].map((v) => L(20, 200 - Math.log10(v) * 100, String(v)));
  assert.equal(pairValues([...log, ...three(5, [200, 100, 0])]), null);
  assert.equal(pairValues([...yAxis(20, linear), ...yAxis(420, linear), ...three(5)]), null);
});

test("an axis that doubles in millions is an axis", () => {
  for (const ticks of [["4M", "8M", "16M"], ["512", "1024", "2048"]])
    assert.equal(pairValues([...ticks.map((t, i) => L(20, 150 - i * 50, t)), ...three(5)]), null, `${ticks}`);
});

test("two axes with different ticks do not each lend a value", () => {
  const right = ["0", "30", "60"].map((t, i) => L(420, 190 - i * 60, t));
  assert.equal(pairValues([...yAxis(20, linear), ...right, ...three(5, [70, 100, 130])]), null);
});

test("ticks of different widths, lined up on their right edge as a picture reports them, are still an axis", () => {
  const word = (right: number, y: number, t: string) => ({ text: t, box: [right - t.length * 7, y, right, y + 12] });
  const scale = ["0", "500", "1,000", "1,500"].map((t, i) => word(60, 194 - i * 50, t));
  assert.equal(chartText([...scale, word(30, 144, "Max"), word(30, 94, "Free"), word(30, 44, "Team")]), "");
});

test("a legend under an x axis never takes its ticks", () => {
  const axis = ["0", "20", "40", "60"].map((t, i) => L(50 + i * 100, 260, t));
  const names = ["Free", "Team", "Max", "Edu"].map((n, i) => L(50 + i * 100, 285, n));
  assert.equal(pairValues([...axis, ...names]), null);
  // Years along the bottom are ticks too.
  const years = ["2021", "2022", "2023"].map((t, i) => L(50 + i * 100, 260, t));
  assert.equal(pairValues([...years, L(50, 285, "Free"), L(150, 285, "Team"), L(250, 285, "Max")]), null);
});

test("a legend under a numeric x axis never takes its numbers", () => {
  const legend = ["Model A", "Model B", "Model C"].map((n, i) => L(100 + i * 100, 300, n));
  for (const ticks of [["0", "500k", "1M"], ["1", "10", "100"], ["0", "50", "100"]]) assert.equal(pairValues([...ticks.map((t, i) => L(100 + i * 100, 260, t)), ...legend]), null, `${ticks}`);
  assert.equal(pairValues([L(100, 260, "0%"), L(300, 260, "100%"), L(100, 300, "Model A"), L(300, 300, "Model B")]), null);
  // Percentiles and context sizes are not in even steps, but they only ever rise.
  for (const ticks of [["50", "90", "99"], ["8k", "32k", "128k"]]) assert.equal(pairValues([...ticks.map((t, i) => L(100 + i * 100, 260, t)), ...legend]), null, `${ticks}`);
});

test("an axis that shows only its two ends gives no values", () => {
  assert.equal(pairValues([L(420, 200, "0"), L(420, 50, "100"), L(400, 52, "Free"), L(400, 198, "Team")]), null);
  assert.equal(pairValues([L(420, 200, "0%"), L(420, 50, "100%"), L(5, 52, "Free"), L(5, 198, "Team")]), null);
});

test("two names are never enough to read a chart by position", () => {
  assert.equal(pairValues([L(60, 220, "Free"), L(160, 220, "Team"), L(60, 120, "28"), L(160, 60, "55")]), null);
});

/** Names along the bottom at these places, and a value at each point given for the slices of a pie. */
const pie = (at: number[], slices: Array<[number, number, string]>) => [...at.map((x, i) => L(x, 290, ["Desktop", "Mobile", "Tablet"][i])), ...slices.map(([x, y, t]) => L(x, y, t))];

test("a pie or donut with a legend under it gives no values", () => {
  assert.equal(pairValues(pie([145, 255], [[254, 177, "65%"], [146, 123, "35%"]])), null);
  const three: Array<[number, number, string]> = [[256, 128, "38%"], [185, 208, "32%"], [151, 115, "30%"]];
  assert.equal(pairValues(pie([148, 200, 252], three)), null);
  // Counts in place of percentages: two slices at one height cannot be bars of such different sizes.
  assert.equal(pairValues(pie([148, 200, 252], [[252, 125, "420"], [200, 210, "280"], [148, 125, "300"]])), null);
  // Percentages of a whole, even where they happen to stand like bars.
  assert.equal(pairValues(pie([148, 200, 252], [[148, 120, "38%"], [200, 140, "32%"], [252, 160, "30%"]])), null);
});

test("a pie in a picture gives no values either", () => {
  const word = (x: number, y: number, t: string) => ({ text: t, box: [x - t.length * 3.5, y - 6, x + t.length * 3.5, y + 6] });
  const legend = ["Desktop", "Mobile", "Tablet"].map((n, i) => word(148 + i * 52, 290, n));
  assert.equal(chartText([word(256, 128, "380"), word(185, 208, "320"), word(151, 115, "300"), ...legend]), "");
});

test("a legend beside a pie gives no values", () => {
  const legend = ["Desktop", "Mobile", "Tablet"].map((n, i) => L(20, 100 + i * 40, n));
  // Three slice labels that happen to be level with the three legend rows.
  assert.equal(pairValues([...legend, L(260, 100, "300"), L(200, 140, "420"), L(130, 180, "280")]), null);
});

test("a value off to one side of its name is not that name's value", () => {
  const bars = (shift: number) => ["Free", "Team", "Max"].flatMap((n, i) => [L(60 + i * 100, 220, n), L(60 + i * 100 + shift, 160 - i * 40, String(20 + i * 10))]);
  assert.equal(pairValues(bars(8))?.length, 3);
  assert.equal(pairValues(bars(20)), null);
});

test("a donut's total in the middle is not one of the slices", () => {
  const legend = ["Desktop", "Mobile", "Tablet"].map((n, i) => L(170 + i * 80, 314, n));
  assert.equal(pairValues([...legend, L(168, 156, "1438"), L(335, 169, "943"), L(250, 184, "100%")]), null);
});

test("a chart is read whole or not at all", () => {
  // Three names line up by their middles, and two more end at the same edge.
  const rows = [["Safari", "91"], ["Free", "80"], ["Team", "72"], ["Edu2", "65"], ["Chrome", "51"]];
  // Each value stands at the end of its bar.
  const labels = rows.flatMap(([n, v], i) => [{ ...L(70 - n.length * 3.5, 20 + i * 30, n), right: 70 }, L(100 + Number(v) * 3, 20 + i * 30, v)]);
  assert.deepEqual(pairValues(labels), rows);
  // With the last bar's value missing, the middle three are not offered on their own.
  assert.equal(pairValues(labels.slice(0, -1)), null);
});

test("names that are not evenly spaced are a legend, not the bars", () => {
  const at = [60, 120, 250];
  assert.equal(pairValues(at.flatMap((x, i) => [L(x, 220, ["Free", "Team", "Max"][i]), L(x, 120 - i * 30, String(10 + i * 7))])), null);
});

test("printed values on rising bars are read, even in even steps and beside an axis", () => {
  const names = ["Free", "Team", "Max"].map((n, i) => L(60 + i * 50, 220, n));
  const values = ["10", "20", "30"].map((v, i) => L(60 + i * 50, 180 - i * 40, v));
  assert.deepEqual(pairValues([...yAxis(20, ["0", "10", "20", "30"]), ...names, ...values]), [["Free", "10"], ["Team", "20"], ["Max", "30"]]);
});

test("printed values beside lying bars are read when they are no axis", () => {
  const rows = [["Free", "91"], ["Team", "80"], ["Max", "72"], ["Edu", "65"]];
  const labels = rows.flatMap(([n, v], i) => [L(10, 20 + i * 30, n), L(300, 20 + i * 30, v)]);
  assert.deepEqual(pairValues(labels), rows);
  // Doubling is not an axis unless the numbers are ones an axis would print.
  const doubled = rows.slice(0, 3).flatMap(([n], i) => [L(10, 20 + i * 30, n), L(300, 20 + i * 30, String(13 * 2 ** i))]);
  assert.deepEqual(pairValues(doubled), [["Free", "13"], ["Team", "26"], ["Max", "52"]]);
});

/** Rows of cells 200 apart, as words on a page. */
const sheet = (rows: string[][]): Word[] =>
  rows.flatMap((row, r) =>
    row.flatMap((cell, c) => {
      let at = c * 200;
      return cell.split(" ").filter(Boolean).map((t) => ({ text: t, box: [at, r * 22, (at += t.length * 7 + 4) - 4, r * 22 + 12] }));
    }),
  );
const found = (rows: string[][]) => tables(sheet(rows)).map((t) => t.rows);

test("a table without a header row does not take its first row as column names", () => {
  assert.deepEqual(found([["Free", "Included", "Email"], ["Team", "Included", "Chat"], ["Business", "Optional", "Phone"]]), []);
  // Nor the second row, when the first is turned down.
  assert.deepEqual(found([["Free", "Yes", "Email"], ["Team", "Yes", "Chat"], ["Business", "No", "Phone"], ["School", "No", "Forum"]]), []);
  assert.deepEqual(found([["Ann", "ann@a.example", "Pune"], ["Bo", "bo@a.example", "Oslo"], ["Cy", "cy@a.example", "Lima"]]), []);
  assert.deepEqual(found([["Free", "5 GB", "Email"], ["Team", "50 GB", "Chat"], ["Business", "500 GB", "Phone"]]), []);
  assert.deepEqual(found([["Free", "✓", "Email"], ["Team", "✗", "Chat"], ["Business", "—", "Phone"]]), []);
  assert.deepEqual(found([["North", "56", "up"], ["South", "Closed", "down"], ["East", "Open", "flat"], ["West", "New", "new"]]), []);
});

test("ordinary header rows are still column names", () => {
  for (const rows of [
    [["Plan", "Seats", "Support"], ["Free", "3", "Email"], ["Team", "25", "Chat"], ["Pro", "80", "Phone"]],
    [["Region", "2023", "2024"], ["North", "56", "61"], ["South", "23", "30"], ["East", "41", "44"]],
    [["Question", "Yes", "No"], ["Q1", "40", "60"], ["Q2", "55", "45"], ["Q3", "51", "49"]],
    [["Feature", "Required", "Optional"], ["Login", "✓", "—"], ["Export", "—", "✓"], ["Alerts", "—", "✓"]],
    [["Metric", "Q1 2024", "Q2 2024"], ["Sales", "10", "12"], ["Cost", "8", "9"], ["Staff", "4", "5"]],
    [["", "Basic plan", "Pro plan"], ["Users", "1", "10"], ["Storage", "5 GB", "50 GB"], ["Sites", "1", "4"]],
    // A plan called Free costs "Free".
    [["Feature", "Free", "Pro"], ["Seats", "3", "25"], ["Price", "Free", "$20"], ["Sites", "1", "4"]],
  ])
    assert.deepEqual(found(rows), [rows]);
  // "5 GB" straight under the names could be a second line of the heading, so this one stays text.
  assert.deepEqual(found([["", "Basic plan", "Pro plan"], ["Storage", "5 GB", "50 GB"], ["Users", "1", "10"], ["Sites", "1", "4"]]), []);
  const words = sheet([["Plan", "Seats", "Price"], ["Free", "3", "$0"], ["Team", "25", "$12"], ["Pro", "80", "$49"]]);
  assert.match(pageText(words, words), /^\| Plan \| Seats \| Price \|/);
  // At the top of a later page it may go on from the page before, so its first row may be data.
  assert.deepEqual(tables(words, true), []);
});

test("empty, broken and very large input neither throws nor stalls", () => {
  assert.equal(pairValues([]), null);
  assert.equal(pairValues([L(1, 1, "Free")]), null);
  assert.equal(pairValues([L(1, 1, "5")]), null);
  assert.equal(pairValues([L(NaN, NaN, "Free"), L(NaN, 1, "5"), L(1, NaN, "Team"), L(NaN, NaN, "7")]), null);
  assert.equal(chartText([]), "");
  assert.equal(chartText([{ text: "Free", box: [NaN, NaN, NaN, NaN] }, { text: "5", box: [] }]), "");
  assert.deepEqual(tables([]), []);
  assert.deepEqual(tables([{ text: "Free", box: [NaN, 0, 1, 1] }]), []);
  assert.equal(pageText([], []), "");
  const start = Date.now();
  const many = Array.from({ length: 20_000 }, (_, i) => ({ text: i % 3 ? String(i) : "word", box: [(i % 40) * 40, Math.floor(i / 40) * 20, (i % 40) * 40 + 20, Math.floor(i / 40) * 20 + 12] }));
  tables(many);
  chartText(many);
  // 400 labels: all numbers in one column, all in one row, and scattered among names.
  pairValues(Array.from({ length: 400 }, (_, i) => L(20, i * 10, String(i * i))));
  pairValues(Array.from({ length: 400 }, (_, i) => L(i * 10, 20, String((i * 7919) % 1009))));
  pairValues(Array.from({ length: 400 }, (_, i) => L((i % 20) * 30, Math.floor(i / 20) * 30, i % 2 ? String(i) : `n${i}`)));
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});

test("review: a table whose cells wrap, or that has no plain values, stays text", () => {
  const at = [10, 160, 300, 440];
  const put = (rows: string[][], pitch = 20): Word[] =>
    rows.flatMap((row, y) => row.flatMap((cell, c) => { let x = at[c]; return cell.split(" ").filter(Boolean).map((text) => { const box = [x, y * pitch, x + text.length * 6, y * pitch + 11]; x = box[2] + 4; return { text, box }; }); }));
  const text = (rows: string[][]) => assert.deepEqual(tables(put(rows)), [], JSON.stringify(rows));
  text([["Ticket", "Refundable", "Exchange"], ["Flexible", "Yes", "Yes"], ["Saver", "Yes", "No"], ["", "before 1 May"], ["Promo", "No", "No"], ["Group", "Yes", "No"]]);
  text([["Visitor", "Weekday", "Weekend"], ["Child", "$4", "$6"], ["Senior", "$5", "$7"], ["Adults who are", "$18", "$22"], ["not members"], ["Members", "$9", "$11"]]);
  text([["", "Europe", "", "Asia"], ["Product", "Q1", "Q2", "Q3"], ["Apples", "10", "20", "30"], ["Pears", "11", "21", "31"]]);
  text([["Product", "Q1", "Q2", "Q1"], ["Apples", "10", "20", "30"], ["Pears", "11", "21", "31"]]);
  text([["Dogs are welcome on", "Parking charges at", "The library closes"], ["the beach but they", "the harbour rise in", "for repairs in June"], ["are banned there", "visitors pay thirty", "until it reopens in"]]);
  text([["Late fee", "Twenty pounds"], ["Renewal fee", "Ten pounds"], ["Lost card fee", "Five pounds"]]);
  assert.equal(tables(put([["Ticket", "Refundable", "Price"], ["Flexible", "Yes", "$40"], ["Saver", "No", "$20"], ["Promo", "No", "$10"]])).length, 1);
});

test("review: a heading on two lines is not split, and no row of data becomes the heading", () => {
  const at = [10, 160, 300];
  const put = (rows: Array<[number, string[]]>): Word[] =>
    rows.flatMap(([y, row]) => row.flatMap((cell, c) => { let x = at[c]; return cell.split(" ").map((text) => { const box = [x, y, x + text.length * 6, y + 10]; x = box[2] + 4; return { text, box }; }); }));
  assert.deepEqual(tables(put([[100, ["Service", "Standard", "Priority"]], [112, ["(USD)", "≤ 50 kg", "> 50 kg"]], [136, ["Domestic", "$15", "$40"]], [160, ["Express", "$30", "$75"]], [184, ["Insured", "$45", "$95"]]])), []);
  assert.deepEqual(tables(put([[88, ["Product", "Release", "Current"]], [100, ["Name", "Year", "Status"]], [128, ["Alpha", "2022", "Retired"]], [148, ["Beta", "2023", "Legacy"]], [168, ["Gamma", "2024", "Active"]], [188, ["Delta", "2025", "Preview"]]])), []);
  assert.deepEqual(tables(put([[100, ["Service", "Standard", "Priority"]], [120, ["(USD)", "≤ 50 kg", "> 50 kg"]], [140, ["Domestic", "$15", "$40"]], [160, ["Express", "$30", "$75"]]])), []);
  // A heading with more room under it is ordinary.
  assert.equal(tables(put([[100, ["Product", "Year", "Price"]], [130, ["Alpha", "2022", "$5"]], [150, ["Beta", "2023", "$6"]], [170, ["Gamma", "2024", "$7"]]]))[0].rows.length, 4);
});

test("review: only a regular table is rebuilt, and no word is lost when it is not", () => {
  type Row = [top: number, height: number, cells: Array<[text: string, left: number, right: number]>];
  const put = (rows: Row[]): Word[] => rows.flatMap(([y, h, row]) => row.map(([text, a, b]) => ({ text, box: [a, y, b, y + h] })));
  const kept = (name: string, rows: Row[]) => {
    const words = put(rows);
    assert.deepEqual(tables(words), [], name);
    const text = pageText(words, words);
    for (const w of words) assert.ok(text.includes(w.text), `${name}: ${w.text}`);
  };
  const lines = (rows: string[][], left: number[], right: number[]): Row[] => rows.map((row, i) => [10 + i * 20, 12, row.map((t, c) => [t, left[c], right[c]])]);
  kept("a heading on two lines, a little closer", [[10, 12, [["Region", 0, 50], ["Actual", 100, 145], ["Budget", 200, 250]]], [24, 12, [["Code", 0, 35], ["2024", 100, 130], ["2025", 200, 230]]], [42, 12, [["North", 0, 40], ["120", 100, 125], ["150", 200, 225]]], [60, 12, [["South", 0, 40], ["140", 100, 125], ["180", 200, 225]]], [78, 12, [["East", 0, 40], ["141", 100, 125], ["181", 200, 225]]]]);
  kept("no heading, amounts", lines([["Weight", "1.2 kg"], ["Battery", "18 hr"], ["Warranty", "2 yr"], ["Display", "14 in"]], [0, 120], [45, 155]));
  kept("no heading, years", lines([["Inception", "2010"], ["Interstellar", "2014"], ["Dunkirk", "2017"], ["Tenet", "2020"]], [0, 120], [60, 150]));
  kept("two tables side by side", lines([["Region", "Sales", "Product", "Units"], ["North", "$120", "Widget", "50"], ["South", "$140", "Gadget", "80"], ["East", "$150", "Gizmo", "90"]], [0, 100, 250, 350], [45, 135, 300, 385]));
  kept("tables of different length side by side", lines([["Product", "Price", "Region", "Sales"], ["Bolt", "$1", "North", "$120"], ["Nut", "$2", "South", "$140"], ["Pin", "$3", "East", "$150"], ["Cap", "$4", "West", "$160"]], [0, 100, 250, 350], [45, 135, 300, 385]));
  kept("a second table that starts with a year", lines([["Asset", "Weight", "Year", "Return"], ["Gold", "10", "2021", "4"], ["Silver", "12", "2022", "5"], ["Copper", "13", "2023", "6"]], [0, 100, 250, 350], [45, 135, 290, 385]));
  kept("facts on an invoice", lines([["Status", "Paid"], ["Subtotal", "$450.00"], ["Shipping", "$15.00"], ["Tax", "$36.00"], ["Total", "$501.00"]], [0, 120], [60, 180]));
  kept("a section inside a table", [...lines([["Feature", "Free", "Pro", "Enterprise"], ["Users", "1", "10", "Unlimited"]], [0, 150, 220, 300], [60, 180, 250, 370]), [50, 12, [["Security & Compliance", 0, 170]]], ...lines([["Audit logs", "Basic", "Standard", "Advanced"], ["SSO", "No", "No", "Yes"], ["SAML", "No", "No", "Yes"], ["SCIM", "No", "No", "Yes"]], [0, 150, 220, 300], [70, 190, 280, 370]).map(([y, h, row]): Row => [y + 60, h, row])]);
  kept("a line far above", [[10, 12, [["Acme Corp", 0, 80], ["Confidential", 300, 400], ["2027", 420, 450]]], ...lines([["Subtotal", "$450.00", "1"], ["Tax", "$36.00", "2"], ["Total", "$486.00", "3"]], [0, 320, 420], [70, 390, 430]).map(([y, h, row]): Row => [y + 190, h, row])]);
  kept("a centred name beside short codes", [[10, 12, [["Country", 50, 95], ["Revenue", 120, 165], ["Margin", 200, 240]]], ...["US", "UK", "DE"].map((c, i): Row => [30 + i * 20, 12, [[c, 0, 18], [`$${6 + i}M`, 120, 150], [`${12 + i}%`, 200, 225]]])]);
  kept("prices in large letters", [[10, 12, [["Starter", 100, 150], ["Pro", 200, 230], ["Team", 300, 340]]], [36, 32, [["$19", 100, 145], ["$49", 200, 245], ["$99", 300, 345]]], ...["Users", "Storage", "Seats"].map((n, i): Row => [80 + i * 24, 12, [[n, 0, 50], [`${i + 5}`, 100, 110], [`${i + 25}`, 200, 220], [`${i + 100}`, 300, 325]]])]);
});
