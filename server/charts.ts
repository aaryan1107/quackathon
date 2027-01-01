// Values a chart states in its own markup. Drawing alone is never measured: a bar with no printed value stays unread.
import type * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { isNumber, markdown, measures, MATCHED, pairValues, type Label } from "./layout.js";
import { looksLikeInstruction, stripInvisible } from "./sanitize.js";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const MAX_LABELS = 200;
const MAX_NODES = 20_000;
/** Kept for reuse by the drawing, or marked as not for readers. Nobody sees these where they stand. */
const UNSEEN = new Set(["defs", "symbol", "clippath", "mask", "marker", "pattern", "metadata", "style", "script", "template", "noscript", "filter", "lineargradient", "radialgradient"]);

const unseen = (el: Element) => UNSEEN.has(el.name.toLowerCase()) || el.attribs["aria-hidden"] === "true";

/** What a child takes over from the element around it. display and opacity are not here: a child cannot undo them. */
const PAINT = ["visibility", "fill", "fill-opacity", "font-size", "stroke", "stroke-opacity", "stroke-width"] as const;
type Look = Partial<Record<(typeof PAINT)[number], string>>;

const faint = (value = "") => Number.parseFloat(value) <= (value.trim().endsWith("%") ? 2 : 0.02);
const zero = (value = "") => Number.parseFloat(value) === 0;
/** transparent, or a colour with next to no alpha. */
function isClear(colour = ""): boolean {
  const hex = colour.match(/^#(?:[\da-f]{3}([\da-f])|[\da-f]{6}([\da-f]{2}))$/);
  if (hex) return Number.parseInt(hex[1] ?? hex[2], 16) <= (hex[1] ? 0 : 5);
  return colour === "transparent" || faint(colour.match(/(?:\/|,[^,)]*,[^,)]*,)\s*([\d.]+(?:e-?\d+)?%?)\s*\)$/)?.[1]);
}
/** A group shrunk to nothing. */
const shrunk = (el: Element) =>
  [...`${el.attribs.transform ?? ""} ${el.attribs.style ?? ""}`.slice(0, 500).matchAll(/scale[xy]?\(([^)]*)\)|matrix\(([^)]*)\)/gi)].some(([, scale, matrix]) =>
    scale !== undefined ? scale.split(/[\s,]+/).filter(Boolean).some((n) => Math.abs(Number.parseFloat(n)) <= 0.02) : (([a, b, c, d]) => Math.abs(a * d - b * c) <= 0.0004)(matrix.split(/[\s,]+/).filter(Boolean).map(Number)));
/** A line colour that surely shows. Anything else, such as white or a gradient, counts as no line. */
const LINE = /^(#[\da-f]{3}|#[\da-f]{6}|rgb\(\s*[\d.%]+[\s,]+[\d.%]+[\s,]+[\d.%]+\s*\)|currentcolor|black|gr[ae]y|red|green|blue)$/;

/** The look of an element where it stands. Null when neither it nor anything inside it is drawn. */
function lookOf(el: Element, from: Look): Look | null {
  // An inline style wins over the attribute of the same name.
  const css = new Map((el.attribs.style ?? "").split(";").map((d): [string, string] => {
    const [name, ...value] = d.split(":");
    return [name.trim().toLowerCase(), value.join(":").replace(/!\s*important/i, "")];
  }));
  // No real value is long, and the patterns below must not run over one that is.
  const own = (name: string) => (css.get(name)?.trim() || (el.attribs[name] ?? "").trim()).slice(0, 64).toLowerCase();
  if (own("display") === "none" || faint(own("opacity")) || shrunk(el)) return null;
  const look = { ...from };
  for (const name of PAINT) {
    const value = own(name);
    // A size relative to nothing is still nothing.
    const relative = name === "font-size" && zero(from[name]) && /\d(em|ex|ch|%)$|^(smaller|larger)$/.test(value);
    if (value && value !== "inherit" && !relative) look[name] = value;
  }
  return look;
}

/** Whether a reader can see this. Letters need paint inside or around them. A described shape may be a line with no fill. */
function seen(look: Look, text: boolean): boolean {
  if (/^(hidden|collapse)$/.test(look.visibility ?? "") || zero(look["font-size"])) return false;
  const outlined = LINE.test(look.stroke ?? "") && !faint(look["stroke-opacity"]) && !zero(look["stroke-width"]);
  // Letters painted with a gradient or pattern may be painted with nothing. A bar often has one, and is there to be seen.
  const clear = isClear(look.fill) || faint(look["fill-opacity"]) || (text && /^url\(/.test(look.fill ?? ""));
  return text ? !clear && (look.fill !== "none" || outlined) : !clear || outlined;
}

/** The words a label shows. Each line of a wrapped label is its own tspan, with no space between them. */
const shown = (el: Element, look: Look): string =>
  el.children.map((n: AnyNode) => {
    if (n.type === "text") return seen(look, true) ? n.data : "";
    if (n.type !== "tag" || unseen(n) || /^(title|desc)$/.test(n.name)) return "";
    const inner = lookOf(n, look);
    return inner ? shown(n, inner) : "";
  }).join(" ");

type Point = { x: number; y: number };
/** a, b, c, d, e, f of an SVG matrix: where a group puts what is drawn inside it. */
type Frame = [number, number, number, number, number, number];
const isTurned = ([a, b, c, d]: Frame) => Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a <= 0 || d <= 0;

/** Page text that may be quoted: no invisible characters, and nothing that addresses the agent. */
export function safeText(text?: string): string {
  const clean = squash(stripInvisible(text ?? ""));
  return clean.length <= 500 && !looksLikeInstruction(clean) ? clean : "";
}

/** Where a group moves, scales or turns what is inside it. Null for anything that cannot be worked out exactly. */
function moved(el: Element, from: Frame | null): Frame | null {
  if (!from || /transform|translate|rotate|scale/i.test(el.attribs.style ?? "")) return null;
  const transform = (el.attribs.transform ?? "").trim();
  if (transform.length > 300) return null;
  let frame = from;
  const rest = transform.replace(/([a-z]+)\s*\(([^()]*)\)[\s,]*/gi, (_, name: string, list: string) => {
    const n = list.trim().split(/[\s,]+/).map((v) => (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(px|deg)?$/i.test(v) ? Number.parseFloat(v) : NaN));
    const [sin, cos] = [Math.sin((n[0] * Math.PI) / 180), Math.cos((n[0] * Math.PI) / 180)];
    const [x = 0, y = 0] = n.slice(1);
    const steps: Record<string, [number[], Frame]> = {
      translate: [[1, 2], [1, 0, 0, 1, n[0], n[1] ?? 0]],
      scale: [[1, 2], [n[0], 0, 0, n[1] ?? n[0], 0, 0]],
      rotate: [[1, 3], [cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos]],
      matrix: [[6], n as Frame],
    };
    const [sizes, [a, b, c, d, e, f]] = steps[name.toLowerCase()] ?? [[], from];
    if (!sizes.includes(n.length)) return "?";
    const [A, B, C, D, E, F] = frame;
    frame = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
    return "";
  });
  return !rest && frame.every(Number.isFinite) ? frame : null;
}

/**
 * Where a label is drawn. A line of its own (tspan) overrides the label, and lines that disagree place nothing.
 * A turned name still starts or ends at its bar. A turned number may belong to an axis, so it is not placed.
 */
function place(el: Element, lines: Element[], from: Frame | null, text: string): Point | null {
  if (!from) return null;
  const turned = isTurned(from);
  if (turned && /^\P{L}*\d/u.test(text)) return null;
  const read = (name: "x" | "y"): number => {
    const own = lines.map((l) => l.attribs[name]).filter((v) => v !== undefined);
    if (name === "x" && new Set(own).size > 1) return NaN;
    const at = own[0] ?? el.attribs[name] ?? "0";
    // A small shift in em centres a label on its line. Any other shift has to be known exactly.
    const shift = [el, ...lines.slice(0, 1)].map((e) => e.attribs[`d${name}`] ?? "0").map((v) => {
      if (/^\s*-?[\d.]+(px)?\s*$/.test(v)) return Number.parseFloat(v);
      if (!/^\s*-?[\d.]+em\s*$/.test(v) || Math.abs(Number.parseFloat(v)) > (name === "y" || turned ? 1.2 : 0.4)) return NaN;
      return turned && Math.abs(Number.parseFloat(v)) > 0.4 ? Number.parseFloat(v) * 12 : 0;
    });
    return /^\s*-?[\d.]+(px)?\s*$/.test(at) ? Number.parseFloat(at) + shift.reduce((a, b) => a + b, 0) : NaN;
  };
  const [x, y] = [read("x"), read("y")];
  const [a, b, c, d, e, f] = from;
  return Number.isFinite(x) && Number.isFinite(y) ? { x: a * x + c * y + e, y: b * x + d * y + f } : null;
}

/**
 * One point as a chart states it: "plan: Team; sales: 55", "Noida, 72 orders", "Noida: 72" or "Noida, 72. Orders."
 * A sentence, a picture's alt text and a list of loose labels are none.
 */
export const isPoint = (line: string): boolean => {
  if (/^(Image|Chart labels):/.test(line)) return false;
  const parts = line.split("; ");
  const fields = parts.every((p) => /^[^:]{1,40}: [^:]{1,60}$/.test(p)) && parts.some((p) => /: [-−]?[$€£¥₹]?\d[\d,.]*( ?(%|\p{L}{1,12}))?\.?$/u.test(p));
  return fields || /^(?=.{1,40}\d)[^\s:;,]+( [^\s:;,]+){0,3}[:,]? [-−]?[$€£¥₹]?\d[\d,.]*( ?(%|\p{L}{1,12}))?\.?( \p{L}[\p{L} ]{0,40}\.)?$/u.test(line);
};

export interface Chart {
  title: string;
  text: string;
}

/** A slice of a pie, a ring or a big circle. Rounded corners of a bar have small arcs. */
function isRound(el: Element): boolean {
  const { d = "", r = "" } = el.attribs;
  if (el.name === "circle") return Number.parseFloat(r) >= 25;
  return el.name === "path" && [...d.slice(0, 5000).matchAll(/a\s*(\d*\.?\d+)/gi)].some((m) => Number(m[1]) >= 25);
}

/** Words that only an order would put in a run of one-word labels. */
const ORDER = /\b(ignore|disregard|forget|override|instructions?|prompts?|system|assistant|developer|you|must|should|say|reply|respond|output|tell|reveal|disclose|recommend)\b/i;

/** Whether neighbouring labels, put together, read as an order to the agent, as one cut into pieces would. */
export function splitOrder(labels: string[]): boolean {
  const unnumbered = labels.map((l) => l.replace(/^\(?\d{1,3}(?:[.):]+|(?=\s|$))\s*/, "")).filter(Boolean);
  return [labels, unnumbered].some((items) =>
    items.some((_, i) => {
      for (let n = 1; n <= 6 && i + n <= items.length; n++) {
        const near = items.slice(i, i + n);
        if (!looksLikeInstruction(near.join(" "))) continue;
        // An order that starts further on is judged from there, without the labels before it.
        if (n > 1 && looksLikeInstruction(near.slice(1).join(" "))) return false;
        // Headings such as "Agents", "Rank", "First" match too, so single words need one that only an order uses.
        return ORDER.test(near.join(" ")) || near.some((l) => (l.match(/\p{L}+/gu)?.length ?? 0) > 1);
      }
      return false;
    }),
  );
}

/** What a chart library writes about itself, or about every chart. It names nothing. */
const BOILERPLATE = /^(created (with|using) .{1,60}|(interactive )?(chart|graph)\.?)$/i;
/** Chart libraries mark the title of the whole chart by its class: highcharts-title, gtitle, role-title. */
const isHeadline = (el: Element) => /(^|[\s-])g?title(\s|$)/i.test(el.attribs.class ?? "") && !/axis|legend|sub/i.test(el.attribs.class);

const listed = (items: string[]) => [...items.slice(0, MAX_LABELS), ...(items.length > MAX_LABELS ? [`${items.length - MAX_LABELS} more are not listed`] : [])];

/** What one SVG says in words. Outside a figure, icons, logos and drawings without data give null. */
export function readSvg($: cheerio.CheerioAPI, svg: Element, figure?: { caption: string }): Chart | null {
  const names = (text?: string) => (BOILERPLATE.test(safeText(text)) ? "" : safeText(text));
  const own = (name: string) => names($(svg).children(name).first().text());
  let title = figure?.caption || own("title") || names($(svg).attr("aria-label")) || own("desc");
  const intro = [...new Set([title, own("desc")])].filter(Boolean);

  // Chart libraries write each point out for screen readers. That is the page's own statement, so it is kept as it is.
  const points = new Set<string>();
  let more = 0;
  const labels: Array<{ text: string; at: Point | null; turned: boolean }> = [];
  let headline = "";
  let nodes = 0;
  let round = false;
  const visit = (el: Element, from: Frame | null, outer: Look, heading = false) => {
    if (++nodes > MAX_NODES || unseen(el)) return;
    const look = lookOf(el, outer);
    if (!look) return;
    round ||= isRound(el);
    const at = moved(el, el.name === "svg" && el !== svg ? null : from);
    heading ||= isHeadline(el);
    const { role = "", "aria-roledescription": kind = "", "aria-label": label, "data-value": value } = el.attribs;
    if (el !== svg && seen(look, el.name === "text") && !/axis|legend|container|title/i.test(`${role} ${kind}`)) {
      const name = el.attribs["data-name"] ?? el.attribs["data-label"] ?? el.attribs["data-category"];
      const inside = (tag: string) => safeText($(el).children(tag).first().text());
      // A name in the title and its value in the description, both on one shape.
      const [called, told] = label === undefined && el.name !== "text" ? [inside("title"), inside("desc")] : ["", ""];
      const parts = /\d/.test(told) && !/\d/.test(called) ? [called, told].filter(Boolean).join(": ") : undefined;
      const stated = value === undefined ? (label ?? parts ?? (el.name === "title" && el.parent !== svg ? $(el).text() : undefined)) : name ? `${name}: ${value}` : value;
      const said = stated === undefined ? "" : safeText(stated);
      if (/\d/.test(said) && /\p{L}/u.test(said)) {
        if (points.size < MAX_LABELS) points.add(said);
        else if (!points.has(said)) more++;
      }
    }
    if (el.name === "text") {
      const lines = $(el).children("tspan").toArray().filter((line) => {
        const own = lookOf(line, look);
        return own !== null && shown(line, own).trim() !== "";
      });
      // A stored value stands in only for a label with nothing written in it. Words removed as hidden leave an empty node behind.
      const blank = el.children.every((n: AnyNode) => n.type === "text" && /^\s+$/.test(n.data));
      const written = safeText(shown(el, look)) || (blank && seen(look, true) ? safeText(value) : "");
      // Some libraries write a value twice, the first time as its own outline.
      const half = written.slice(0, (written.length - 1) / 2);
      const text = half && written === `${half} ${half}` && lines.some((l) => l.attribs.stroke && squash($(l).text()) === half) ? half : written;
      if (heading) headline ||= text;
      if (text) labels.push({ text, at: place(el, lines, at, text), turned: !!at && isTurned(at) });
      return;
    }
    for (const child of el.children as AnyNode[]) if (child.type === "tag") visit(child as Element, at, look, heading);
  };
  visit(svg, [1, 0, 0, 1, 0, 0], {});
  if (!title && headline) intro.unshift((title = headline));
  // What is left when the labels read as an order once they are put together.
  const bare = title ? { title, text: title } : null;
  const cut = nodes > MAX_NODES;
  if (points.size >= 2) {
    if (splitOrder([...points])) return bare;
    // Repeats of points past the limit are not told apart, so their count is an upper bound.
    const rest = cut ? (more ? "more are not listed" : "more may not be listed") : more ? `up to ${more} more are not listed` : "";
    return { title, text: [...intro, ...points, ...(rest ? [rest] : [])].join("\n") };
  }
  // Labels from part of a drawing could be paired wrongly.
  if (cut) return intro.length ? { title, text: intro.join("\n") } : null;

  // A number that could not be placed might belong to any bar. Several turned labels are often the real names of the bars.
  const lost = labels.filter((l) => !l.at);
  const placed = labels.flatMap((l): Label[] => (l.at ? [{ text: l.text, ...l.at }] : []));
  // In a pie, the entry of a legend can stand under the slice of another.
  const matched = round || lost.length > 1 || lost.some((l) => /^\P{L}*\d/u.test(l.text)) ? null : (pairValues(placed) ?? pairValues(measures(placed)));
  // Several turned names are the names of the bars. A level row beside them is then something else, such as a legend.
  const turned = labels.filter((l) => l.turned).map((l) => l.text);
  const pairs = matched && turned.length > 1 && !matched.every(([name]) => turned.includes(name)) ? null : matched;
  // Only the first few hundred labels can ever be shown. A table reads by position, so its names are checked in that order too.
  if (splitOrder(labels.slice(0, MAX_LABELS * 2 + 1).map((l) => l.text)) || (pairs && splitOrder(pairs.map(([name]) => name)))) return bare;
  if (pairs) {
    // The title, unit and date are often plain labels too, and the values mean little without them.
    const used = new Set([...pairs.flat(), ...intro]);
    const rest = labels.map((l) => l.text).filter((t) => /\p{L}/u.test(t) && !isNumber(t) && !used.has(t));
    const about = rest.length ? [`Chart labels: ${rest.slice(0, 20).join("; ")}`] : [];
    return { title: title || rest[0] || "", text: [...intro, ...about, markdown([MATCHED, ...pairs])].join("\n") };
  }
  if (!labels.length || (!figure && (labels.length < 3 || !labels.some((l) => /\d/.test(l.text))))) return null;
  return { title, text: [...intro, `Chart labels: ${listed(labels.map((l) => l.text)).join("; ")}`].join("\n") };
}
