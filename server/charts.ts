// Values a chart states in its own markup. Drawing alone is never measured: a bar with no printed value stays unread.
import type * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { isNumber, markdown, pairValues, type Label } from "./layout.js";
import { looksLikeInstruction } from "./sanitize.js";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const MAX_POINTS = 200;

/** Where a label sits, with the moves of the groups around it. Null when the label is scaled, turned or skewed. */
function place($: cheerio.CheerioAPI, el: Element, svg: Element): { x: number; y: number } | null {
  const first = (name: string) => {
    const own = $(el).attr(name) ?? (name.startsWith("d") ? undefined : $(el).children("tspan").first().attr(name));
    const value = Number.parseFloat(own ?? "0");
    return /^\s*-?[\d.]+(px)?(\s|,|$)/.test(own ?? "0") ? value : NaN;
  };
  let [x, y] = [first("x"), first("y")];
  for (let node: AnyNode | null = el; node && node !== svg; node = node.parent as AnyNode | null) {
    const transform = (node as Element).attribs?.transform?.trim();
    if (!transform) continue;
    const move = transform.match(/^translate\(\s*(-?[\d.]+(?:e-?\d+)?)(?:[\s,]+(-?[\d.]+(?:e-?\d+)?))?\s*\)$/);
    if (!move) return null;
    x += Number(move[1]);
    y += Number(move[2] ?? 0);
  }
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

export interface Chart {
  title: string;
  text: string;
}

/** What one SVG says in words. Null for icons, logos and drawings without data. */
export function readSvg($: cheerio.CheerioAPI, svg: Element, caption = ""): Chart | null {
  const safe = (text?: string) => {
    const clean = squash(text ?? "");
    return clean.length <= 500 && !looksLikeInstruction(clean) ? clean : "";
  };
  const own = (name: string) => safe($(svg).children(name).first().text());
  const title = caption || own("title") || safe($(svg).attr("aria-label")) || own("desc");
  const intro = [...new Set([title, own("desc")])].filter(Boolean);

  // Chart libraries write each point out for screen readers. That is the page's own statement, so it is kept as it is.
  const points: string[] = [];
  $(svg).find("[aria-label], title, [data-value]").each((_, el) => {
    if (el.parent === svg && el.name === "title") return;
    const role = `${$(el).attr("role") ?? ""} ${$(el).attr("aria-roledescription") ?? ""}`;
    if (/axis|legend|container|title/i.test(role) || $(el).attr("aria-hidden") === "true") return;
    const name = $(el).attr("data-name") ?? $(el).attr("data-label") ?? $(el).attr("data-category");
    const value = $(el).attr("data-value");
    const said = safe(value === undefined ? ($(el).attr("aria-label") ?? $(el).text()) : name ? `${name}: ${value}` : value);
    if (/\d/.test(said) && /\p{L}/u.test(said) && !points.includes(said)) points.push(said);
  });
  if (points.length >= 2) {
    const more = points.length > MAX_POINTS ? [`${points.length - MAX_POINTS} more points are not listed.`] : [];
    return { title, text: [...intro, ...points.slice(0, MAX_POINTS), ...more].join("\n") };
  }

  const texts = $(svg).find("text").toArray().filter((t) => !$(t).closest("defs, [aria-hidden=true]").length);
  // Each line of a wrapped label is its own tspan, with no space between them.
  const written = (el: Element) => $(el).contents().toArray().map((n) => $(n).text()).join(" ");
  const labels = texts.map((el) => ({ text: safe(written(el)) || safe($(el).attr("data-value")), at: place($, el, svg) })).filter((l) => l.text);
  const placed = labels.flatMap((l): Label[] => (l.at ? [{ text: l.text, ...l.at }] : []));
  // Labels that could not be placed might be a second series, so they rule pairing out when they are numbers.
  const pairs = labels.some((l) => !l.at && isNumber(l.text)) ? null : pairValues(placed);
  if (pairs) {
    // The title, unit and date are often plain labels too, and the values mean little without them.
    const rest = labels.map((l) => l.text).filter((t) => /\p{L}/u.test(t) && !isNumber(t) && !pairs.flat().includes(t) && !intro.includes(t));
    const about = rest.length ? [`Chart labels: ${rest.slice(0, 20).join("; ")}`] : [];
    return { title: title || rest[0] || "", text: [...intro, ...about, markdown([["Label", "Value, matched by position"], ...pairs])].join("\n") };
  }
  if (labels.length < (caption ? 1 : 3) || !(caption || labels.some((l) => /\d/.test(l.text)))) return null;
  return { title, text: [...intro, `Chart labels: ${labels.slice(0, MAX_POINTS).map((l) => l.text).join("; ")}`].join("\n") };
}
