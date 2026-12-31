// Values a chart states in its own markup. Drawing alone is never measured: a bar with no printed value stays unread.
import type * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { isNumber, markdown, pairValues, type Label } from "./layout.js";
import { looksLikeInstruction, stripInvisible } from "./sanitize.js";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const MAX_LABELS = 200;
const MAX_NODES = 20_000;
/** Kept for reuse by the drawing, or marked as not for readers. Nobody sees these where they stand. */
const UNSEEN = new Set(["defs", "symbol", "clippath", "mask", "marker", "pattern", "metadata", "style", "script"]);

const unseen = (el: Element) => UNSEEN.has(el.name.toLowerCase()) || el.attribs["aria-hidden"] === "true";
/** The words a label shows. Each line of a wrapped label is its own tspan, with no space between them. */
const shown = (el: Element): string =>
  el.children.map((n: AnyNode) => (n.type === "text" ? n.data : n.type === "tag" && !unseen(n) && !/^(title|desc)$/.test(n.name) ? shown(n) : "")).join(" ");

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

const listed = (items: string[]) => [...items.slice(0, MAX_LABELS), ...(items.length > MAX_LABELS ? [`${items.length - MAX_LABELS} more are not listed`] : [])];

/** What one SVG says in words. Outside a figure, icons, logos and drawings without data give null. */
export function readSvg($: cheerio.CheerioAPI, svg: Element, figure?: { caption: string }): Chart | null {
  const own = (name: string) => safeText($(svg).children(name).first().text());
  const title = figure?.caption || own("title") || safeText($(svg).attr("aria-label")) || own("desc");
  const intro = [...new Set([title, own("desc")])].filter(Boolean);

  // Chart libraries write each point out for screen readers. That is the page's own statement, so it is kept as it is.
  const points = new Set<string>();
  const labels: Array<{ text: string; at: Point | null }> = [];
  let nodes = 0;
  const visit = (el: Element, from: Point | null) => {
    if (++nodes > MAX_NODES || unseen(el)) return;
    const at = moved(el, el.name === "svg" && el !== svg ? null : from);
    const { role = "", "aria-roledescription": kind = "", "aria-label": label, "data-value": value } = el.attribs;
    if (el !== svg && !/axis|legend|container|title/i.test(`${role} ${kind}`)) {
      const name = el.attribs["data-name"] ?? el.attribs["data-label"] ?? el.attribs["data-category"];
      const stated = value === undefined ? (label ?? (el.name === "title" && el.parent !== svg ? $(el).text() : undefined)) : name ? `${name}: ${value}` : value;
      const said = stated === undefined ? "" : safeText(stated);
      if (/\d/.test(said) && /\p{L}/u.test(said)) points.add(said);
    }
    if (el.name === "text") {
      const lines = $(el).children("tspan").toArray();
      const text = safeText(shown(el)) || safeText(value);
      if (text) labels.push({ text, at: place(el, lines, at) });
      return;
    }
    for (const child of el.children as AnyNode[]) if (child.type === "tag") visit(child as Element, at);
  };
  visit(svg, { x: 0, y: 0 });
  if (nodes > MAX_NODES) return intro.length ? { title, text: intro.join("\n") } : null;
  if (points.size >= 2) return { title, text: [...intro, ...listed([...points])].join("\n") };

  // A number that could not be placed might belong to any bar. Several turned labels are often the real names of the bars.
  const lost = labels.filter((l) => !l.at);
  const placed = labels.flatMap((l): Label[] => (l.at ? [{ text: l.text, ...l.at }] : []));
  const pairs = lost.length > 1 || lost.some((l) => isNumber(l.text)) ? null : pairValues(placed);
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
