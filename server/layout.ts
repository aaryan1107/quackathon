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
  /** What the page prints, when text is only the number in it. */
  printed?: string;
}
export interface Table {
  rows: string[][];
  box: number[];
}

const NUMBER = /^[~≈<>]?\s?[-+−]?\s?[$€£¥₹]?\s?(\d[\d,]*(?:\.\d+)?|\.\d+)\s?(?:%|‰|°[CF]?|[kKmMbB]n?|bn|tn|ms|s|x)?$/;
const YEAR = /^(1[5-9]|20)\d\d$/;
/** The heading over values that were matched to their names. It is our wording, not the page's. */
export const MATCHED = ["Label", "Value, matched by position"];
export const isNumber = (text: string) => NUMBER.test(text.trim());
/** More words than any page holds. */
const MAX_WORDS = 20_000;
/** A hostile page can have every line tried against the next 300. Past this many cells, the rest stays as text. */
const MAX_TRIED = 5_000_000;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** A Markdown table. Bars inside a cell are escaped so that they cannot add a column. */
export function markdown(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, c) => (row[c] ?? "").replace(/\s+/g, " ").replace(/\\?\|/g, "\\|")).join(" | ")} |`;
  return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
}

/** Labels lined up on one edge. A chain lets each join its neighbour, so a ragged line stays whole. */
function lines(labels: Label[], by: "x" | "y" | "left" | "right", tolerance: number, chain = false): Label[][] {
  const out: Label[][] = [];
  const at = (l: Label) => l[by] ?? l.x;
  for (const label of [...labels].sort((a, b) => at(a) - at(b))) {
    const last = out.at(-1);
    if (last && Math.abs(at(last.at(chain ? -1 : 0)!) - at(label)) <= tolerance) last.push(label);
    else out.push([label]);
  }
  return out;
}

const UNITS: Record<string, number> = { ms: 1e-3, k: 1e3, m: 1e6, mn: 1e6, b: 1e9, bn: 1e9, tn: 1e12 };
const amount = (text: string) =>
  Number.parseFloat(text.replace(/[−-]\s*(?=[$€£¥₹\d.])/, "-").replace(/[^\d.-]/g, "")) * (UNITS[text.trim().match(/[a-z]*$/i)![0].toLowerCase()] ?? 1);
/** A number a scale that grows by a factor would print: 1, 2, 3 or 5 times a power of ten, or a power of two such as 16 or 4M. */
const round = (v: number) =>
  v > 0 && ([1, 2, 3, 5].includes(Number((v / 10 ** Math.floor(Math.log10(v))).toPrecision(6))) || [v, v / 1000 ** Math.floor(Math.log10(v) / 3)].some((n) => Number.isInteger(Math.log2(n))));
/** Numbers rising in even steps along one line look like the scale of an axis. */
function isScale(values: Label[], along: "x" | "y"): boolean {
  const n = [...values].sort((a, b) => a[along] - b[along]).map((v) => amount(v.text));
  return n.length >= 3 && n[1] !== n[0] && n.every((v, i) => !i || Math.abs(v - n[i - 1] - (n[1] - n[0])) <= Math.abs(n[1] - n[0]) * 0.02);
}

/** Ticks count in round steps. Three values that only happen to be in step, such as 50, 61 and 72, do not. */
function counted(values: number[]): boolean {
  const [low, mid, high] = [...values].sort((a, b) => a - b);
  const [step, other] = [mid - low, high - mid].sort((a, b) => a - b);
  const lead = Number((step / 10 ** Math.floor(Math.log10(step))).toPrecision(6));
  return [1, 1.2, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8].includes(lead) && Math.abs(other / step - Math.round(other / step)) < 1e-6;
}

/** Whether three of these numbers are placed in step with their values, plainly or by powers. */
function inStep(line: Label[], along: "x" | "y", tolerance: number): boolean {
  const points = line.map((l) => ({ at: l[along], value: amount(l.text) }));
  const powers = points.filter((p) => round(p.value)).map((p) => ({ at: p.at, value: Math.log10(p.value) }));
  return [points, powers].some((set, byPowers) =>
    set.some((a) => {
      // Seen from one tick, the others of the same scale all give the same distance for each step in value.
      const slopes = set
        .filter((b) => b.value !== a.value && Math.abs(b.at - a.at) > tolerance)
        .map((b) => ({ b, slope: (b.at - a.at) / (b.value - a.value) }))
        .sort((p, q) => p.slope - q.slope);
      return slopes.some(({ b, slope }, i) => {
        const next = slopes[i + 1]?.b;
        if (!next || Math.abs(next.at - b.at) <= tolerance) return false;
        if (Math.abs(a.at + slope * (next.value - a.value) - next.at) > Math.max(1, Math.abs(next.at - a.at) * 0.03)) return false;
        return Boolean(byPowers) || counted([a.value, b.value, next.value]);
      });
    }),
  );
}

/** The numbers printed along an axis: every number on a line that holds a scale, so a misread tick goes with it. */
function ticks(labels: Label[], tolerance: number): Set<Label> {
  const numbers = labels.filter((l) => isNumber(l.text));
  const out = new Set<Label>();
  for (const across of ["x", "left", "right", "y"] as const) {
    const along = across === "y" ? "x" : "y";
    // Labels of one axis share an edge closely, which values on bars of nearly equal height do not.
    for (const line of lines(numbers, across, tolerance / 2, true)) if (inStep(line, along, tolerance)) for (const l of line) out.add(l);
  }
  return out;
}

/**
 * Whether the values stand where bars of those sizes would put them: a taller bar carries its value higher and a
 * longer one further right. The labels of a pie go round a circle and keep no such order. Values are in the order
 * of their names.
 */
function measured(values: Label[], upright: boolean, tolerance: number): boolean {
  const amounts = values.map((v) => amount(v.text));
  const largest = Math.max(...amounts.map(Math.abs));
  // Which of two values stands further along the bars: 1, -1, or 0 for neither.
  const further = (a: Label, b: Label) => {
    const gaps = upright ? [b.y - a.y] : [(a.left ?? a.x) - (b.left ?? b.x), (a.right ?? a.x) - (b.right ?? b.x)];
    return gaps.every((g) => g > tolerance) ? 1 : gaps.every((g) => g < -tolerance) ? -1 : 0;
  };
  const level = values.every((a) => values.every((b) => !further(a, b)));
  // Lying values may stand in a column. A level row that only rises or only falls reads like an axis.
  if (level) return !upright || ![1, -1].some((way) => amounts.every((n, i) => !i || (n - amounts[i - 1]) * way > 0));
  return values.every((a, i) =>
    values.every((b, j) => {
      const order = further(a, b);
      return order ? (amounts[i] - amounts[j]) * order >= 0 : Math.abs(amounts[i] - amounts[j]) <= largest * 0.1;
    }),
  );
}

/** A chart counts its bars in one unit. A total in the middle of a donut often does not share it. */
const mixed = (values: Label[]) => new Set(values.map((v) => v.text.match(/[%‰$€£¥₹]/)?.[0])).size > 1;
/** A pie prints its shares, which make up the whole. */
const wholePie = (values: Label[]) => values.every((v) => v.text.trim().endsWith("%")) && Math.abs(values.reduce((n, v) => n + amount(v.text), 0) - 100) <= 2;

/**
 * The name under (or to the left of) each bar with the value printed on it. Null unless every name has exactly
 * one value: with two series, or an axis and no printed values, position alone does not say which is which.
 * A number on the scale of an axis is never a value. Two names prove too little, and the categories of a bar
 * chart are evenly spaced where the entries of a legend seldom are.
 */
export function pairValues(labels: Label[], tolerance = 3): Array<[string, string]> | null {
  if (labels.length > 400) return null;
  const short = labels.filter((l) => !isNumber(l.text) && l.text.length <= 24 && l.text.split(" ").length <= 3);
  const scale = ticks(labels, tolerance);
  let best: { names: Label[]; values: Label[] } | null = null;
  for (const [along, across] of [["x", "y"], ["y", "x"], ["y", "right"], ["y", "left"]] as const) {
    for (const names of lines(labels, across, tolerance)) {
      const words = names.filter((l) => !isNumber(l.text)).length;
      const years = names.every((l) => YEAR.test(l.text.trim()));
      if (names.length <= (best?.names.length ?? 2) || (words !== names.length && !years)) continue;
      // A name left on the same line means only part of the chart would be read.
      const edges = across === "y" ? (["y"] as const) : (["x", "left", "right"] as const);
      const apart = (a: Label, b: Label, k: (typeof edges)[number]) => Math.abs((a[k] ?? a.x) - (b[k] ?? b.x));
      if (edges.some((k) => short.some((l) => !names.includes(l) && names.every((n) => apart(n, l, k) <= tolerance)))) continue;
      const row = [...names].sort((a, b) => a[along] - b[along]);
      const at = row.map((l) => l[along]);
      const gaps = at.slice(1).map((v, i) => v - at[i]);
      const spacing = Math.min(...gaps);
      if (!(spacing > 0 && spacing >= Math.max(...gaps) * 0.9)) continue;
      const reach = spacing * 0.3;
      // The scale of an axis is printed beside the bars. A number between them has to belong to one.
      const others = labels.filter((l) => !names.includes(l) && isNumber(l.text));
      const inside = others.filter((l) => l[along] >= at[0] - reach && l[along] <= at.at(-1)! + reach);
      const found = row.map((n) => inside.filter((v) => Math.abs(v[along] - n[along]) <= reach));
      // A value stands almost exactly over or beside its name.
      if (inside.length !== names.length || found.some((f, i) => f.length !== 1 || Math.abs(f[0][along] - row[i][along]) > spacing * 0.12)) continue;
      const values = found.map((f) => f[0]);
      if (values.some((v) => scale.has(v)) || mixed(values) || wholePie(values) || !measured(values, along === "x", tolerance)) continue;
      // Names stand under upright bars and to the left of lying ones. A legend above or beside the chart does not.
      if (!values.every((v, i) => (along === "x" ? v.y < row[i].y : v.x > row[i].x))) continue;
      // Years are the names of an axis, hardly ever the values.
      if (values.every((v) => YEAR.test(v.text.trim()))) continue;
      // A legend can stand level with the scale of an axis, which would give every entry a false value.
      const level = edges.some((k) => {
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
  return rival ? null : chosen.map((n, i) => [n.printed ?? n.text, best!.values[i].printed ?? best!.values[i].text].map((t) => t.trim()) as [string, string]);
}

/** "5 May" and "10 am" name a day and an hour. They measure nothing. */
const MOMENT = /^([ap]\.?m\.?|(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*)$/i;
const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
/**
 * The same labels with "1,200 orders", "2.17 million" and "12 000" read as numbers, for when they are the values of a
 * chart. The unit has to be the same on all of them: "5 apples" beside "7 pears" are two things. A year after a value
 * says when it was so, as in "45% in 2019".
 */
export function measures(labels: Label[]): Label[] {
  const read = labels.map((l) => l.text.trim().replace(/(?<=\S) (in (19|20)\d\d|\((19|20)\d\d\))$/, "").match(/^([-+−]?[$€£¥₹]?(?:\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d[\d,]*(?:\.\d+)?))(%)?(?: ?(thousand|million|billion|trillion)\b)?(?: ?(\p{L}[\p{L}²³/]{0,11}|\p{L}[^;:.!?]{11,40}))?$/u));
  const units = new Set(read.flatMap((m, i) => (m?.[4] && !isNumber(labels[i].text) ? [m[4].toLowerCase().replace(/s$/, "")] : [])));
  // "377 deaths per 100,000 people" is a value when the same words follow the others too.
  const long = read.filter((m) => m?.[4] && m[4].length > 12).length;
  if (units.size > 1 || (long > 0 && long < 3) || [...units].some((u) => MOMENT.test(u))) return labels;
  return labels.map((l, i) => {
    const m = read[i];
    if (!m || isNumber(l.text)) return l;
    const plain = m[1].replace(/ /g, "");
    return { ...l, printed: l.text, text: m[3] ? String(Number((amount(plain) * SCALES[m[3]]).toPrecision(12))) : plain + (m[2] ?? "") };
  });
}

/** A drawn rectangle. */
export interface Bar {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** One label in every band, in the order of the bands, or null. */
function onePerBand(labels: Label[], bands: Array<[number, number]>, along: "x" | "y", slack: number): Label[] | null {
  const held = bands.map(([from, to]) => labels.filter((l) => l[along] >= from - 2 && l[along] <= to + slack));
  return held.every((h) => h.length === 1) && new Set(held.flat()).size === labels.length ? held.flat() : null;
}
const atEnd = (l: Label, b: Bar, upright: boolean) => Math.abs(upright ? l.y - b.y : l.x - b.x - b.width) <= 20;
/**
 * Whether the bars speak against numbers matched by position: each stands over a bar of its own, but away from the end
 * of some, and the bars are not as long as the numbers say. They then belong to a line drawn over the bars.
 */
export function barsDisagree(pairs: Array<[string, string]>, labels: Label[], bars: Bar[]): boolean {
  const printed = (l: Label) => (l.printed ?? l.text).trim();
  const values = pairs.map(([, value]) => labels.filter((l) => printed(l) === value));
  if (bars.length > 400) return false;
  return [true, false].some((upright) => {
    const [names, feet] = [pairs.map(([name]) => labels.filter((l) => printed(l) === name)), new Map<number, Bar[]>()];
    for (const b of bars) {
      const foot = Math.round(upright ? b.y + b.height : b.x);
      feet.set(foot, [...(feet.get(foot) ?? []), b]);
    }
    const holds = (b: Bar, l: Label) => (upright ? l.x >= b.x - 2 && l.x <= b.x + b.width + 2 : l.y >= b.y - 2 && l.y <= b.y + b.height + 4);
    return [...feet.values()].some((row) => {
      if (row.length !== pairs.length || names.some((n) => n.length !== 1)) return false;
      const own = names.map(([n]) => row.filter((b) => holds(b, n)));
      if (own.some((b) => b.length !== 1)) return false;
      const numbers = values.map((v, i) => v.filter((l) => holds(own[i][0], l)));
      if (numbers.some((v) => v.length !== 1)) return false;
      const [sizes, amounts] = [own.map(([b]) => (upright ? b.height : b.width)), numbers.map(([v]) => Math.abs(amount(v.text)))];
      const scaled = sizes.every((n, i) => Math.abs(n / Math.max(...sizes) - amounts[i] / Math.max(...amounts)) <= 0.03);
      const level = numbers.every(([v]) => Math.abs(upright ? v.y - numbers[0][0].y : v.x - numbers[0][0].x) <= 3);
      return !scaled && !level && !numbers.every(([v], i) => atEnd(v, own[i][0], upright));
    });
  });
}
/**
 * The name and the value that stand at each bar, when the bars themselves show which labels go together: names under
 * or to the left of their bars, or above lying ones, and one number for each bar. Bars that are stacked or grouped,
 * a second row of names, and a number that no bar holds leave the chart unread.
 */
export function pairByBars(labels: Label[], bars: Bar[]): Array<[string, string]> | null {
  if (labels.length > 400 || bars.length > 400) return null;
  for (const upright of [true, false]) {
    const along = upright ? "x" : "y";
    const span = (b: Bar): [number, number] => (upright ? [b.x, b.x + b.width] : [b.y, b.y + b.height]);
    const foot = (b: Bar) => (upright ? b.y + b.height : b.x);
    const over = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1;
    for (const base of new Set(bars.map((b) => Math.round(foot(b))))) {
      const row = bars.filter((b) => Math.abs(foot(b) - base) <= 1).sort((a, b) => span(a)[0] - span(b)[0]);
      const bands = row.map(span);
      if (row.length < 3 || bands.some((b, i) => i > 0 && over(b, bands[i - 1]))) continue;
      const [first, last] = [bands[0][0], bands.at(-1)![1]];
      // Any other rectangle behind or on several bars is the background. One on a single bar is part of a stack.
      if (bars.some((b) => !row.includes(b) && bands.filter((band) => over(span(b), band)).length === 1)) continue;
      const slack = upright ? 2 : 4; // text stands on its line
      const inside = labels.filter((l) => l[along] >= first - 2 && l[along] <= last + slack);
      const numbers = inside.filter((l) => isNumber(l.text) && !YEAR.test(l.text.trim()));
      const words = inside.filter((l) => !numbers.includes(l));
      const amounts = (values: Label[]) => values.map((v) => amount(v.text));
      const length = row.map((b) => (upright ? b.height : b.width));
      const toScale = (values: Label[]) => {
        const n = amounts(values).map(Math.abs);
        const most = Math.max(...n);
        return most > 0 && new Set(n).size > 1 && n.every((v, i) => Math.abs(length[i] / Math.max(...length) - v / most) <= 0.03);
      };
      const onBar = (l: Label) => (upright ? l.y <= base + 1 : l.x >= base - 1);
      let values = onePerBand(numbers.filter(onBar), bands, along, slack);
      let names: Label[] | null = null;
      if (upright) {
        const rows = lines(words.filter((l) => l.y > base), "y", 3).filter((r) => r.length > 1);
        names = rows.length === 1 ? onePerBand(rows[0], bands, along, slack) : null;
        // Numbers under the names could be anything, unless the bars are as high as they say.
        if (names && !numbers.some(onBar)) {
          const under = onePerBand(numbers, bands, along, slack);
          if (under && toScale(under)) values = under;
        }
      } else {
        const left = words.filter((l) => l.x < base - 1);
        if (left.length) names = onePerBand(left, bands, along, slack);
        else {
          // Each name stands just above its own bar, always as far from it, and none stands under the last one.
          const gaps = bands.map(([from], i) => words.filter((l) => l.y <= from + 1 && (i ? l.y > bands[i - 1][1] + 1 : true)));
          const head = labels.filter((l) => !isNumber(l.text) && l.y < first + 2);
          gaps[0] = head.filter((l) => Math.abs(first - l.y - (bands[1][0] - (gaps[1][0]?.y ?? NaN))) <= 2 && Math.abs(l.x - (gaps[1][0]?.x ?? NaN)) <= 2);
          const found = gaps.map((g) => g[0]);
          const pitch = bands[1][0] - bands[0][0];
          const even = gaps.every((g) => g.length === 1) && found.every((l, i) => Math.abs(l.x - found[0].x) <= 2 && Math.abs(bands[i][0] - l.y - (first - found[0].y)) <= 2);
          const after = labels.some((l) => !isNumber(l.text) && l.y > last && l.y < last + pitch && even && Math.abs(l.x - found[0].x) <= 2);
          if (even && !after && Math.abs(found[0].x - base) <= 15 && words.length === found.length - (found[0].y < first - 2 ? 1 : 0)) {
            names = found;
            // The value may stand on the line of the name instead of on the bar.
            const beside = labels.filter((l) => isNumber(l.text) && found.some((n) => Math.abs(n.y - l.y) <= 1 && l.x > n.x));
            if (beside.length === found.length && new Set(beside.map((l) => l.y)).size === found.length && numbers.every((l) => beside.includes(l)))
              values = found.map((n) => beside.find((l) => Math.abs(n.y - l.y) <= 1)!);
          }
        }
      }
      if (!names || !values || mixed(values) || names.some((n) => isNumber(n.text) && !YEAR.test(n.text.trim()))) continue;
      // Without bars of the right length, every number has to stand at the end of its own bar.
      if (!toScale(values) && (!values.every((v, i) => atEnd(v, row[i], upright)) || isScale(values, along))) continue;
      return names.map((n, i) => [n.printed ?? n.text, values[i].printed ?? values[i].text].map((t) => t.trim()) as [string, string]);
    }
  }
  return null;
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

/** Answers and marks that fill cells and hardly ever name a column. */
const MARK = /^(yes|no|none|n\/a|not included|[✓✔✅✗✘❌×•●–—-])$/i;
const shape = (text: string) => text.toLowerCase().replace(/\d[\d.,]*/g, "9");

/**
 * Whether the first row reads as column names. A table without a header row must not give up its first row
 * of data for them, so a "name" that looks like one more value in its column turns the table down.
 */
function named([head, ...body]: string[][]): boolean {
  return head.every((name, c) => {
    if (!c) return true;
    const below = body.map((r) => r[c]).filter(Boolean);
    // A value names no column, unless it is a year over something else than years. An address never does.
    if (YEAR.test(name)) return !below.some((v) => YEAR.test(v));
    if (isNumber(name) || (/\d/.test(name) && isValue(name))) return false;
    if (/@[\w-]+\.\w|:\/\//.test(name)) return false;
    // A value that comes round again is data. Only a plan called Free, in a line of prices, repeats as a name.
    const again = body.filter((r) => r[c].toLowerCase() === name.toLowerCase());
    if (again.length && !(/^free$/i.test(name) && again.every((r) => r.some((v) => /[$€£¥₹]\s?\d/.test(v))))) return false;
    if (MARK.test(name) && (!/^(yes|no)$/i.test(name) || below.some((v) => MARK.test(v)))) return false;
    // "5 GB" above "50 GB" and "500 GB" is another amount.
    return !(/\d/.test(name) && below.every((v) => shape(v) === shape(name)));
  });
}

/** A number, a mark, or a number with a short unit: "3", "Yes", "$12", "50 GB". */
const isValue = (text: string) => isNumber(text) || MARK.test(text) || /^\D{0,2}\d[\d.,]*\s?[\p{L}/%]{0,5}$/u.test(text);

/** How a value is written: with a currency, a unit, a percent sign, a limit, or bare. */
const kind = (text: string) => (/[$€£¥₹]/.test(text) ? "$" : text.includes("%") ? "%" : /^[≤≥<>]/.test(text) ? "<" : /\p{L}/u.test(text) ? "unit" : "");
/** The first line of values may be the second line of the heading: "(USD)" or "≤ 50 kg" over "$15" and "$30". */
function isSubheading([first, ...rest]: string[][]): boolean {
  const note = /^(\(.*\)|[≤≥<>].*|(per|in|each)\b.*|[$€£]?0{3}s?|FY\s?\d+|[QHPV]\d+)$/i;
  return first.some((v, c) => {
    const below = rest.map((r) => r[c]).filter(Boolean);
    if (!v || !below.length) return false;
    if (note.test(v) && !below.some((b) => note.test(b))) return true;
    if (YEAR.test(v) && !below.every((b) => YEAR.test(b))) return true;
    return below.length > 1 && isValue(v) && !MARK.test(v) && below.every((b) => isValue(b) && !MARK.test(b) && kind(b) === kind(below[0])) && kind(v) !== kind(below[0]);
  });
}

/**
 * A table has short cells, a name of its own for every column, and at least one column of plain values with an
 * entry in each row. Newsletter columns, addresses and the second line of a wrapped cell do not.
 */
function isTable(rows: string[][] | null): rows is string[][] {
  // With fewer than three rows of values, nothing shows whether the lines are evenly spaced.
  // Two columns are as often a list of facts, such as "Status, Paid" on an invoice, which has no heading at all.
  if (!rows || rows.length < 4 || rows[0].length < 3) return false;
  const [head, ...body] = rows;
  // A name with no cell under it stands beside its own column.
  if (!head.every((_, c) => body.some((r) => r[c]))) return false;
  if (new Set(head.map((name) => name.toLowerCase())).size < head.length) return false;
  const plain = head.map((_, c) => c).filter((c) => c > 0 && body.some((r) => r[c]) && body.every((r) => !r[c] || isValue(r[c])));
  if (!body.every((r) => plain.some((c) => r[c])) || isSubheading(body)) return false;
  // Names after a column of values, with more values after them, may be a second table. A status such as "Included" repeats.
  const differ = (c: number) => new Set(body.map((r) => r[c])).size === body.length;
  if (head.some((_, c) => c > 1 && !plain.includes(c) && plain.includes(c - 1) && plain.some((p) => p > c) && differ(c))) return false;
  // Neither is a text that runs down one side of it.
  const wordy = (c: number) => {
    const side = body.map((r) => r[c]).filter(Boolean);
    return !plain.includes(c) && side.reduce((n, v) => n + v.split(/\s+/).length, 0) / side.length > 3;
  };
  if (wordy(0) || wordy(head.length - 1)) return false;
  const filled = rows.flat().filter(Boolean);
  const words = filled.map((c) => c.split(/\s+/).length);
  return (
    rows[0].filter(Boolean).length >= rows[0].length - 1 &&
    rows[0].slice(1).every(Boolean) &&
    rows.slice(1).every((r) => r[0]) &&
    filled.length >= rows.flat().length * 0.7 &&
    words.reduce((a, b) => a + b, 0) / words.length <= 4 &&
    words.every((n) => n <= 12)
  );
}

const centre = (row: Cell[]) => median(row.map((c) => (c.box[1] + c.box[3]) / 2));

/**
 * Whether a line just above or below belongs to these rows but found no place in them. It may be the rest of a
 * wrapped cell, such as "before 1 May" under "Yes", or a heading over several columns. Without it a row can say
 * the opposite of the page, so the whole table is left as text. A sentence that runs across the columns is separate.
 */
function isCut(rows: Cell[][], from: number, to: number): boolean {
  const at = rows.slice(from, to).map(centre);
  const gaps = at.slice(1).map((y, i) => y - at[i]);
  // Rows of a table are evenly spaced, with the same room or more under the heading. Lines closer together than
  // the rest are one row, or one heading, that wrapped.
  const [under, ...between] = gaps;
  const pitch = median(between);
  if (Math.min(...between) < Math.max(...between) * 0.85 || under < pitch * 0.9 || under > pitch * 2.2) return true;
  // Under the title of a section, the first row is data, and its names stand further up.
  for (let k = from - 1; k >= 0 && at[0] - centre(rows[k]) <= pitch * 5; k--) if (rows[k].length > 1) return true;
  const columns: number[][] = [];
  for (const { box } of rows.slice(from, to).flat().sort((a, b) => a.box[0] - b.box[0])) {
    const last = columns.at(-1);
    if (last && box[0] < last[1]) last[1] = Math.max(last[1], box[2]);
    else columns.push([box[0], box[2]]);
  }
  // A gap much wider than the others parts two tables that stand side by side.
  const gutters = columns.slice(1).map(([a], i) => a - columns[i][1]);
  if (Math.max(...gutters) > median(gutters.length % 2 ? gutters : [...gutters, Math.min(...gutters)]) * 1.8) return true;
  return [[from - 1, from], [to, to - 1]].some(([line, edge]) => {
    const row = rows[line];
    if (!row || Math.abs(centre(row) - centre(rows[edge])) > pitch * 1.2) return false; // the rest of a cell is no further off than a row
    const crossed = columns.filter(([a, b]) => row[0].box[0] < b && row[0].box[2] > a).length;
    return row.length > 1 || crossed < 2 || row[0].box[0] > columns[0][1];
  });
}

/** Words with text and a box that can be measured. */
const placed = (words: Word[]) => words.filter((w) => w.text.trim() && w.box.length === 4 && w.box.every(Number.isFinite));

/** Every table on the page with the area it covers. A title above a table is one cell, so it never starts one. */
export function tables(words: Word[], continued = false): Table[] {
  const usable = placed(words);
  if (usable.length > MAX_WORDS) return [];
  // A border read as a tall letter would stretch the table over the text around it.
  const limit = median(usable.map((w) => w.box[3] - w.box[1])) * 2.5;
  const isTall = (w: Word) => w.box[3] - w.box[1] > limit;
  const rows = rowsOf(usable.filter((w) => !isTall(w)));
  // Prices in large letters are part of the table. Without them it would be wrong, and they would be lost.
  const large = usable.filter((w) => isTall(w) && !/^[|_\[\](){}/\\—–-]+$/.test(w.text));
  const out: Table[] = [];
  let tried = 0;
  // At the top of a later page, a table may go on from the page before, without its names.
  for (let i = continued ? 3 : 0; i < rows.length; i++) {
    // A table starts at the top of its lines. From further down, a row of data would pass for the column names.
    if (rows[i - 1]?.length >= 2 && rows[i + 1] && centre(rows[i]) - centre(rows[i - 1]) <= 2.5 * (centre(rows[i + 1]) - centre(rows[i]))) continue;
    let end = i;
    while (end < rows.length && end - i < 300 && rows[end].length >= 2) end++;
    // The longest run that lines up, so a footnote under the table does not spoil it.
    for (let stop = end; stop - i >= 4 && end - stop < 12; stop--) {
      const run = rows.slice(i, stop);
      if ((tried += run.reduce((n, r) => n + r.length, 0)) > MAX_TRIED) return out;
      const found = grid(run);
      if (!isTable(found)) continue;
      if (!named(found)) {
        // Without names the rows may be a chart or a list. The lines after are data too, so none starts a table.
        while (rows[i + 1]?.length >= 2) i++;
        break;
      }
      if (isCut(rows, i, stop)) continue;
      const boxes = run.flat().map((c) => c.box);
      const edge = (k: number) => boxes.reduce((n, b) => Math[k < 2 ? "min" : "max"](n, b[k]), boxes[0][k]);
      const box = [0, 1, 2, 3].map(edge);
      i = stop - 1;
      if (large.some((w) => w.box[0] < box[2] && w.box[2] > box[0] && w.box[1] < box[3] && w.box[3] > box[1])) break;
      out.push({ rows: found, box });
      break;
    }
  }
  return out;
}

/** A page in its own reading order, with the lines that make up a table replaced by the table. */
export function pageText(lines: Array<Word & { paragraph?: string }>, words: Word[], blank = "", continued = false): string {
  const found = tables(words, continued);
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
  const found = rowsOf(placed(words)).flat();
  const height = median(found.map((c) => c.box[3] - c.box[1]));
  const pairs = pairValues(found.map((c) => ({ text: c.text, left: c.box[0], right: c.box[2], x: (c.box[0] + c.box[2]) / 2, y: (c.box[1] + c.box[3]) / 2 })), height * 0.6);
  return pairs ? markdown([MATCHED, ...pairs]) : "";
}
