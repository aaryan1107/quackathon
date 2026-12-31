// Works out rows, columns and chart values from where text sits. Used for SVG charts, OCR and PDF words.
// A wrong pairing is worse than none, so anything that could be read two ways is left as plain text.

export interface Word {
  text: string;
  /** Left, top, right, bottom. */
  box: number[];
}
export interface Label {
  text: string;
  x: number;
  y: number;
  /** Where the text starts and ends, when known. Names beside bars often line up at one end only. */
  left?: number;
  right?: number;
}
export interface Table {
  rows: string[][];
  box: number[];
}

const NUMBER = /^[~≈<>]?\s?[-+−]?\s?[$€£¥₹]?\s?(\d[\d,]*(?:\.\d+)?|\.\d+)\s?(?:%|‰|°[CF]?|[kKmMbB]n?|bn|tn|ms|s|x)?$/;
const YEAR = /^(1[5-9]|20)\d\d$/;
export const isNumber = (text: string) => NUMBER.test(text.trim());
/** More words than any page holds. */
const MAX_WORDS = 20_000;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** A Markdown table. Bars inside a cell are escaped so that they cannot add a column. */
export function markdown(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, c) => (row[c] ?? "").replace(/\s+/g, " ").replace(/\\?\|/g, "\\|")).join(" | ")} |`;
  return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
}

function lines(labels: Label[], by: "x" | "y" | "left" | "right", tolerance: number): Label[][] {
  const out: Label[][] = [];
  const at = (l: Label) => l[by] ?? l.x;
  for (const label of [...labels].sort((a, b) => at(a) - at(b))) {
    const last = out.at(-1);
    if (last && Math.abs(at(last[0]) - at(label)) <= tolerance) last.push(label);
    else out.push([label]);
  }
  return out;
}

const amount = (text: string) => Number.parseFloat(text.replace(/[−-]\s*(?=[$€£¥₹\d.])/, "-").replace(/[^\d.-]/g, ""));
/** Numbers rising in even steps along one line look like the scale of an axis. */
function isScale(values: Label[], along: "x" | "y"): boolean {
  const n = [...values].sort((a, b) => a[along] - b[along]).map((v) => amount(v.text));
  return n.length >= 3 && n[1] !== n[0] && n.every((v, i) => !i || Math.abs(v - n[i - 1] - (n[1] - n[0])) <= Math.abs(n[1] - n[0]) * 0.02);
}

/**
 * The name under (or to the left of) each bar with the value printed on it. Null unless every name has exactly
 * one value: with two series, or an axis and no printed values, position alone does not say which is which.
 */
export function pairValues(labels: Label[], tolerance = 3): Array<[string, string]> | null {
  if (labels.length > 400) return null;
  const short = labels.filter((l) => !isNumber(l.text) && l.text.length <= 24 && l.text.split(" ").length <= 3);
  let best: { names: Label[]; values: Label[] } | null = null;
  for (const [along, across] of [["x", "y"], ["y", "x"], ["y", "right"], ["y", "left"]] as const) {
    for (const names of lines(labels, across, tolerance)) {
      const words = names.filter((l) => !isNumber(l.text)).length;
      const years = names.every((l) => YEAR.test(l.text.trim()));
      if (names.length <= (best?.names.length ?? 1) || (words !== names.length && !years)) continue;
      const row = [...names].sort((a, b) => a[along] - b[along]);
      const at = row.map((l) => l[along]);
      const reach = Math.min(...at.slice(1).map((v, i) => v - at[i])) * 0.3;
      if (!(reach > 0)) continue;
      // The scale of an axis is printed beside the bars. A number between them has to belong to one.
      const others = labels.filter((l) => !names.includes(l) && isNumber(l.text));
      const inside = others.filter((l) => l[along] >= at[0] - reach && l[along] <= at.at(-1)! + reach);
      const found = row.map((n) => inside.filter((v) => Math.abs(v[along] - n[along]) <= reach));
      if (inside.length !== names.length || found.some((f) => f.length !== 1)) continue;
      const values = found.map((f) => f[0]);
      // Names stand under upright bars and to the left of lying ones. A legend above or beside the chart does not.
      if (!values.every((v, i) => (along === "x" ? v.y < row[i].y : v.x > row[i].x))) continue;
      // Years are the names of an axis, hardly ever the values.
      if (values.every((v) => YEAR.test(v.text.trim()))) continue;
      // A legend can stand level with the scale of an axis, which would give every entry a false value.
      const level = (["x", "left", "right", "y"] as const).filter((k) => (k === "y") === (across === "y")).some((k) => {
        const line = (l: Label) => l[k] ?? l.x;
        if (!values.every((v) => Math.abs(line(v) - line(values[0])) <= tolerance)) return false;
        return isScale(values, along) || others.some((o) => !values.includes(o) && Math.abs(line(o) - line(values[0])) <= tolerance);
      });
      if (!level) best = { names: row, values };
    }
  }
  if (!best) return null;
  // Another row of names as long as this one could be the real one, with this one its legend.
  const chosen = best.names;
  const rival = (["x", "y"] as const).some((by) => lines(short.filter((l) => !chosen.includes(l)), by, tolerance).some((g) => g.length >= chosen.length));
  return rival ? null : chosen.map((n, i) => [n.text.trim(), best!.values[i].text.trim()]);
}

type Cell = { text: string; box: number[] };

/** Words on one line, split into cells where the gap is clearly wider than a space. */
function cells(words: Word[]): Cell[] {
  const height = median(words.map((w) => w.box[3] - w.box[1]));
  const out: Cell[] = [];
  for (const w of [...words].sort((a, b) => a.box[0] - b.box[0])) {
    const last = out.at(-1);
    if (last && w.box[0] - last.box[2] <= height * 1.1) {
      last.text += ` ${w.text}`;
      last.box = [last.box[0], Math.min(last.box[1], w.box[1]), Math.max(last.box[2], w.box[2]), Math.max(last.box[3], w.box[3])];
    } else out.push({ text: w.text, box: [...w.box] });
  }
  return out;
}

function rowsOf(words: Word[]): Cell[][] {
  const rows: Array<{ words: Word[]; middle: number; height: number }> = [];
  const middle = (w: Word) => (w.box[1] + w.box[3]) / 2;
  for (const w of [...words].sort((a, b) => middle(a) - middle(b))) {
    const last = rows.at(-1);
    const height = w.box[3] - w.box[1];
    if (last && Math.abs(last.middle - middle(w)) <= Math.max(last.height, height) * 0.45) {
      last.words.push(w);
      last.middle += (middle(w) - last.middle) / last.words.length;
      last.height += (height - last.height) / last.words.length;
    } else rows.push({ words: [w], middle: middle(w), height });
  }
  return rows.map((r) => cells(r.words));
}

/** The cells of these lines placed under shared columns, or null when a cell belongs to two columns. */
function grid(run: Cell[][]): string[][] | null {
  const columns: number[][] = [];
  for (const cell of run.flat().sort((a, b) => a.box[0] - b.box[0])) {
    const last = columns.at(-1);
    if (last && cell.box[0] < last[1]) last[1] = Math.max(last[1], cell.box[2]);
    else columns.push([cell.box[0], cell.box[2]]);
  }
  if (columns.length < 2) return null;
  const out: string[][] = [];
  for (const row of run) {
    const line = Array<string>(columns.length).fill("");
    for (const cell of row) {
      const c = columns.findIndex(([from, to]) => cell.box[0] >= from && cell.box[2] <= to);
      if (c < 0 || line[c]) return null;
      line[c] = cell.text;
    }
    out.push(line);
  }
  return out;
}

/** A table has short cells and a name for every column. Two columns of prose have neither. */
function isTable(rows: string[][] | null): rows is string[][] {
  if (!rows || rows.length < 3) return false;
  const filled = rows.flat().filter(Boolean);
  const words = filled.map((c) => c.split(/\s+/).length);
  return (
    rows[0].filter(Boolean).length >= rows[0].length - 1 &&
    // A number names no column, unless it is a year. Without names, the rows may be a chart or a list.
    rows[0].slice(1).every((c) => c && (!isNumber(c) || YEAR.test(c))) &&
    rows.slice(1).every((r) => r[0]) &&
    filled.length >= rows.flat().length * 0.7 &&
    words.reduce((a, b) => a + b, 0) / words.length <= 4 &&
    words.every((n) => n <= 12)
  );
}

/** Every table on the page with the area it covers. A title above a table is one cell, so it never starts one. */
export function tables(words: Word[]): Table[] {
  const usable = words.filter((w) => w.text.trim() && w.box.length === 4 && w.box.every(Number.isFinite));
  if (usable.length > MAX_WORDS) return [];
  // A border read as a tall letter would stretch the table over the text around it.
  const tall = median(usable.map((w) => w.box[3] - w.box[1])) * 2.5;
  const rows = rowsOf(usable.filter((w) => w.box[3] - w.box[1] <= tall));
  const out: Table[] = [];
  for (let i = 0; i < rows.length; i++) {
    let end = i;
    while (end < rows.length && end - i < 300 && rows[end].length >= 2) end++;
    // The longest run that lines up, so a footnote under the table does not spoil it.
    for (let stop = end; stop - i >= 3 && end - stop < 12; stop--) {
      const found = grid(rows.slice(i, stop));
      if (!isTable(found)) continue;
      const boxes = rows.slice(i, stop).flat().map((c) => c.box);
      const edge = (k: number) => boxes.reduce((n, b) => Math[k < 2 ? "min" : "max"](n, b[k]), boxes[0][k]);
      out.push({ rows: found, box: [0, 1, 2, 3].map(edge) });
      i = stop - 1;
      break;
    }
  }
  return out;
}

/** A page in its own reading order, with the lines that make up a table replaced by the table. */
export function pageText(lines: Array<Word & { paragraph?: string }>, words: Word[], blank = ""): string {
  const found = tables(words);
  const used = new Set<Table>();
  let [text, paragraph] = ["", lines[0]?.paragraph];
  for (const line of lines) {
    const [x, y] = [(line.box[0] + line.box[2]) / 2, (line.box[1] + line.box[3]) / 2];
    const table = found.find(({ box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
    if (table && used.has(table)) continue;
    if (table) {
      used.add(table);
      text = `${text.trimEnd()}\n\n${markdown(table.rows.map((r) => r.map((c) => c || blank)))}\n\n`;
    } else text += `${line.paragraph === paragraph || text.endsWith("\n\n") ? "" : "\n"}${line.text}\n`;
    paragraph = line.paragraph;
  }
  return text.trim();
}

/** The printed values of a chart in a picture, or "" when position does not settle which is which. */
export function chartText(words: Word[]): string {
  const found = rowsOf(words).flat();
  const height = median(found.map((c) => c.box[3] - c.box[1]));
  const pairs = pairValues(found.map((c) => ({ text: c.text, left: c.box[0], right: c.box[2], x: (c.box[0] + c.box[2]) / 2, y: (c.box[1] + c.box[3]) / 2 })), height * 0.6);
  return pairs ? markdown([["Label", "Value, matched by position"], ...pairs]) : "";
}
