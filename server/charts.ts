// Values a chart states in its own markup. Drawing alone is never measured: a bar with no printed value stays unread.
import type * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { isNumber, markdown, pairValues, type Label } from "./layout.js";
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

/** Page text that may be quoted: no invisible characters, and nothing that addresses the agent. */
export function safeText(text?: string): string {
  const clean = squash(stripInvisible(text ?? ""));
  return clean.length <= 500 && !looksLikeInstruction(clean) ? clean : "";
}

/** The move a group makes. Null for anything else, such as a scale or a turn, because positions inside are then unknown. */
function moved(el: Element, from: Point | null): Point | null {
  if (!from || /transform|translate|rotate|scale/i.test(el.attribs.style ?? "")) return null;
  const transform = el.attribs.transform?.trim();
  if (!transform) return from;
  const move = transform.match(/^translate\(\s*(-?[\d.]+)(?:px)?(?:[\s,]+(-?[\d.]+)(?:px)?)?\s*\)$/);
  return move ? { x: from.x + Number(move[1]), y: from.y + Number(move[2] ?? 0) } : null;
}

/** Where a label is drawn. A line of its own (tspan) overrides the label, and lines that disagree place nothing. */
function place(el: Element, lines: Element[], from: Point | null): Point | null {
  if (!from) return null;
  const read = (name: "x" | "y"): number => {
    const own = lines.map((l) => l.attribs[name]).filter((v) => v !== undefined);
    if (name === "x" && new Set(own).size > 1) return NaN;
    const at = own[0] ?? el.attribs[name] ?? "0";
    // A small shift in em centres a label on its line. Any other shift has to be known exactly.
    const shift = [el, ...lines.slice(0, 1)].map((e) => e.attribs[`d${name}`] ?? "0").map((v) => {
      if (/^\s*-?[\d.]+(px)?\s*$/.test(v)) return Number.parseFloat(v);
      return /^\s*-?[\d.]+em\s*$/.test(v) && Math.abs(Number.parseFloat(v)) <= (name === "y" ? 1.2 : 0.4) ? 0 : NaN;
    });
    return /^\s*-?[\d.]+(px)?\s*$/.test(at) ? Number.parseFloat(at) + shift.reduce((a, b) => a + b, 0) : NaN;
  };
  const [x, y] = [read("x"), read("y")];
  return Number.isFinite(x) && Number.isFinite(y) ? { x: x + from.x, y: y + from.y } : null;
}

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

const listed = (items: string[]) => [...items.slice(0, MAX_LABELS), ...(items.length > MAX_LABELS ? [`${items.length - MAX_LABELS} more are not listed`] : [])];

/** What one SVG says in words. Outside a figure, icons, logos and drawings without data give null. */
export function readSvg($: cheerio.CheerioAPI, svg: Element, figure?: { caption: string }): Chart | null {
  const own = (name: string) => safeText($(svg).children(name).first().text());
  const title = figure?.caption || own("title") || safeText($(svg).attr("aria-label")) || own("desc");
  const intro = [...new Set([title, own("desc")])].filter(Boolean);

  // What is left when the labels read as an order once they are put together.
  const bare = title ? { title, text: title } : null;

  // Chart libraries write each point out for screen readers. That is the page's own statement, so it is kept as it is.
  const points = new Set<string>();
  let more = 0;
  const labels: Array<{ text: string; at: Point | null }> = [];
  let nodes = 0;
  let round = false;
  const visit = (el: Element, from: Point | null, outer: Look) => {
    if (++nodes > MAX_NODES || unseen(el)) return;
    const look = lookOf(el, outer);
    if (!look) return;
    round ||= isRound(el);
    const at = moved(el, el.name === "svg" && el !== svg ? null : from);
    const { role = "", "aria-roledescription": kind = "", "aria-label": label, "data-value": value } = el.attribs;
    if (el !== svg && seen(look, el.name === "text") && !/axis|legend|container|title/i.test(`${role} ${kind}`)) {
      const name = el.attribs["data-name"] ?? el.attribs["data-label"] ?? el.attribs["data-category"];
      const stated = value === undefined ? (label ?? (el.name === "title" && el.parent !== svg ? $(el).text() : undefined)) : name ? `${name}: ${value}` : value;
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
      const text = safeText(shown(el, look)) || (blank && seen(look, true) ? safeText(value) : "");
      if (text) labels.push({ text, at: place(el, lines, at) });
      return;
    }
    for (const child of el.children as AnyNode[]) if (child.type === "tag") visit(child as Element, at, look);
  };
  visit(svg, { x: 0, y: 0 }, {});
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
  const pairs = round || lost.length > 1 || lost.some((l) => isNumber(l.text)) ? null : pairValues(placed);
  // Only the first few hundred labels can ever be shown. A table reads by position, so its names are checked in that order too.
  if (splitOrder(labels.slice(0, MAX_LABELS * 2 + 1).map((l) => l.text)) || (pairs && splitOrder(pairs.map(([name]) => name)))) return bare;
  if (pairs) {
    // The title, unit and date are often plain labels too, and the values mean little without them.
    const used = new Set([...pairs.flat(), ...intro]);
    const rest = labels.map((l) => l.text).filter((t) => /\p{L}/u.test(t) && !isNumber(t) && !used.has(t));
    const about = rest.length ? [`Chart labels: ${rest.slice(0, 20).join("; ")}`] : [];
    return { title: title || rest[0] || "", text: [...intro, ...about, markdown([["Label", "Value, matched by position"], ...pairs])].join("\n") };
  }
  if (!labels.length || (!figure && (labels.length < 3 || !labels.some((l) => /\d/.test(l.text))))) return null;
  return { title, text: [...intro, `Chart labels: ${listed(labels.map((l) => l.text)).join("; ")}`].join("\n") };
}
