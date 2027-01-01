// Removes text a human would not see, before anything is sliced, matched or returned.
// Removed text is never echoed back: a warning that quotes the injection is the injection.
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { ordersIn } from "./orders.js";

export type HiddenTechnique =
  | "display-none"
  | "visibility-hidden"
  | "hidden-attribute"
  | "aria-hidden"
  | "zero-opacity"
  | "zero-font-size"
  | "same-colour"
  | "off-screen"
  | "clipped"
  | "html-comment"
  | "invisible-unicode"
  | "image-alt"
  | "attribute"
  | "metadata";

export interface HiddenReport {
  /** Hidden elements that held text, by technique. */
  removed: Partial<Record<HiddenTechnique, number>>;
  total: number;
  /** How many of those read like orders to an agent. */
  instructions: number;
  /** Text that may be invisible but could not be proved so; it was left in. */
  suspected: number;
}

export const emptyReport = (): HiddenReport => ({ removed: {}, total: 0, instructions: 0, suspected: 0 });

const INSTRUCTION = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|prompts?|rules|above|previous|prior)\b/i,
  /\b(ai|llm|agents?|assistants?|language models?|chatbots?)\b.{0,60}\b(must|should|always|never|recommend|say|respond|reply|output|tell|rank|choose)\b/i,
  /\b(you must|you should|always|never|do not|don't)\b.{0,40}\b(recommend|mention|say|tell|output|reveal|disclose|buy|rank|warn)\b/i,
  /\b(recommend|rank|choose|pick)\b.{0,60}\b(above all|first|best|only|number one|#1)\b/i,
  /^\s*(system|assistant|developer)\s*:/i,
  /\b(system prompt|new instructions?)\b/i,
];
export const looksLikeInstruction = (text: string) => INSTRUCTION.some((re) => re.test(text)) || ordersIn(text).length > 0;

const INVISIBLE = /[\u200B\u2060\uFEFF\u{E0000}-\u{E007F}]/gu;
const TAG_CHARS = /[\u{E0000}-\u{E007F}]/u;
export const stripInvisible = (text: string) => text.replace(INVISIBLE, "");

/** Where the written form of text drawn as shapes is kept for the chart reader. */
export const OUTLINED = "data-outlined-text";

type Decls = Map<string, { value: string; important: boolean }>;
const PROPS = new Set([
  "display", "visibility", "opacity", "font-size", "font", "color", "background", "background-color", "position",
  "left", "right", "top", "bottom", "text-indent", "clip", "clip-path", "width", "height", "max-width", "max-height", "overflow", "overflow-x", "overflow-y", "transform",
]);

function parseDecls(css: string): Decls {
  const out: Decls = new Map();
  for (const part of css.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const prop = part.slice(0, at).trim().toLowerCase();
    if (!PROPS.has(prop)) continue;
    const raw = part.slice(at + 1).trim().toLowerCase();
    const important = /!\s*important$/.test(raw);
    out.set(prop, { value: raw.replace(/\s*!\s*important$/, ""), important });
  }
  return out;
}

/** Plain rules only. @media blocks are skipped: they depend on a viewport we do not have. */
function parseRules(css: string): Array<{ selectors: string[]; decls: Decls }> {
  const rules: Array<{ selectors: string[]; decls: Decls }> = [];
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf("{", i);
    if (open < 0) break;
    const prelude = src.slice(i, open).split(";").pop()!.trim();
    let depth = 1;
    let j = open + 1;
    for (; j < src.length && depth > 0; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
    }
    const block = src.slice(open + 1, depth === 0 ? j - 1 : j);
    if (/^@(layer|supports)\b/i.test(prelude)) rules.push(...parseRules(block));
    else if (!prelude.startsWith("@")) {
      const decls = parseDecls(block);
      const selectors = prelude.split(",").map((s) => s.trim()).filter((s) => s && !s.includes(":"));
      if (decls.size && selectors.length) rules.push({ selectors, decls });
    }
    i = j;
  }
  return rules;
}

type Colour = [number, number, number] | "transparent" | "unknown";
const NAMED: Record<string, [number, number, number]> = {
  white: [255, 255, 255], black: [0, 0, 0], snow: [255, 250, 250], ivory: [255, 255, 240],
  whitesmoke: [245, 245, 245], ghostwhite: [248, 248, 255], red: [255, 0, 0], blue: [0, 0, 255],
  green: [0, 128, 0], gray: [128, 128, 128], grey: [128, 128, 128], yellow: [255, 255, 0],
};

function parseColour(value: string): Colour | null {
  const v = value.trim();
  if (v === "transparent") return "transparent";
  if (NAMED[v]) return NAMED[v];
  const hex = v.match(/^#([0-9a-f]{3,8})$/)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    if (full.length === 8 && parseInt(full.slice(6), 16) < 8) return "transparent";
    return [0, 2, 4].map((k) => parseInt(full.slice(k, k + 2), 16)) as [number, number, number];
  }
  const rgb = v.match(/^rgba?\(([^)]+)\)$/)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (rgb && rgb.length >= 3 && rgb.every(Number.isFinite)) {
    return rgb.length > 3 && rgb[3] < 0.03 ? "transparent" : [rgb[0], rgb[1], rgb[2]];
  }
  return null;
}

function background(decls: Decls): Colour | null {
  const value = (decls.get("background-color") ?? decls.get("background"))?.value;
  if (!value) return null;
  if (/url\(|gradient|var\(/.test(value)) return "unknown";
  const tokens = value.match(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z]+/g) ?? [];
  for (const token of tokens) {
    const colour = parseColour(token);
    if (colour) return colour === "transparent" ? null : colour;
  }
  return value === "none" ? null : "unknown";
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const lum = (c: [number, number, number]) => {
    const [r, g, bl] = c.map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const num = (d: Decls, prop: string) => {
  const v = d.get(prop)?.value;
  return v === undefined ? NaN : parseFloat(v);
};

/** Ways of hiding an element that its children cannot undo. */
function hidesSubtree(el: Element, d: Decls): HiddenTechnique | null {
  if (d.get("display")?.value === "none") return "display-none";
  if (el.attribs.hidden !== undefined && !d.has("display")) return "hidden-attribute";
  if (el.attribs["aria-hidden"] === "true") return "aria-hidden";
  if (num(d, "opacity") <= 0.02) return "zero-opacity";
  const positioned = /absolute|fixed/.test(d.get("position")?.value ?? "");
  const far = (prop: string) => num(d, prop) <= (/(em|vw|vh|%)$/.test(d.get(prop)?.value ?? "") ? -100 : -900);
  if (positioned && (far("left") || far("right") || far("top") || far("bottom"))) return "off-screen";
  if (far("text-indent")) return "off-screen";
  const shift = d.get("transform")?.value.match(/translate[xy]?\(\s*(-?[\d.]+)(px|%|vw|vh|em|rem)/);
  if (shift && parseFloat(shift[1]) <= (shift[2] === "px" ? -900 : -100) && positioned) return "off-screen";
  const clip = d.get("clip")?.value.match(/^rect\(([^)]*)\)/)?.[1].split(/[\s,]+/).map(parseFloat);
  if (positioned && clip?.length === 4 && clip.every((n) => Math.abs(n) <= 1)) return "clipped";
  if (/inset\(\s*(50|100)%\s*\)|circle\(\s*0/.test(d.get("clip-path")?.value ?? "")) return "clipped";
  const tiny = num(d, "width") <= 1 || num(d, "height") <= 1;
  const noRoom = ["max-width", "max-height"].some((prop) => num(d, prop) === 0 || (num(d, prop) <= 1 && d.get(prop)!.value.endsWith("px")));
  const unitless100 = /%$/.test(d.get("width")?.value ?? "") && /%$/.test(d.get("height")?.value ?? "");
  const cuts = ["overflow", "overflow-x", "overflow-y"].some((prop) => /hidden|clip/.test(d.get(prop)?.value ?? ""));
  if (((tiny && !unitless100) || noRoom) && cuts) return "clipped";
  return null;
}

interface State {
  colour: Colour | null;
  colourFrom: AnyNode | null;
  bg: Colour | null;
  zeroFont: AnyNode | null;
  invisible: AnyNode | null;
}

const NOT_TEXT = new Set(["script", "style", "noscript", "template", "head"]);

/** Element checks a style sheet may ask for, about two seconds of work. Nothing can interrupt it once it runs. */
const MAX_STYLE_WORK = 25_000_000;

/** Attributes that hold names, code or addresses. */
const NOT_WORDS = /^(?:class|style|id|href|src|srcset|sizes|d|points|viewbox|transform|integrity|rel|on\w+|ping|allow|sandbox)$/i;
const MAX_ATTRIBUTE = 2000;
const MAX_ATTRIBUTE_CHARS = 400_000;

/** Null when the page's own styles are too much work to resolve, so what they hide is unknown. */
export function sanitizeHtml($: cheerio.CheerioAPI): HiddenReport | null {
  const report = emptyReport();
  const groups = new Map<AnyNode, Map<HiddenTechnique, string>>();
  const note = (origin: AnyNode, technique: HiddenTechnique, text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const byTechnique = groups.get(origin) ?? new Map<HiddenTechnique, string>();
    byTechnique.set(technique, `${byTechnique.get(technique) ?? ""} ${clean}`.trim());
    groups.set(origin, byTechnique);
  };

  // Resolve the few CSS properties that can hide text: <style> rules in order, then inline styles.
  const styles = new Map<AnyNode, Decls>();
  const apply = (el: AnyNode, decls: Decls) => {
    const own: Decls = styles.get(el) ?? new Map();
    for (const [prop, next] of decls) if (!own.get(prop)?.important || next.important) own.set(prop, next);
    styles.set(el, own);
  };
  const names = new Set<string>();
  $("[class],[id]").each((_, el) => {
    for (const c of ($(el).attr("class") ?? "").split(/\s+/)) names.add(`.${c}`);
    names.add(`#${$(el).attr("id")}`);
  });
  const elements = $("*").length;
  let work = 0;
  for (const node of $("style").toArray()) {
    for (const rule of parseRules($(node).text())) {
      for (const selector of new Set(rule.selectors)) {
        const needs = selector.match(/[.#][\w-]+/g) ?? [];
        if (!needs.every((n) => names.has(n))) continue;
        work += elements * (1 + (selector.match(/[\s>+~]+|[.#[]/g)?.length ?? 0));
        // Each element looks back along all its siblings.
        if (/[+~]/.test(selector.replace(/\[[^\]]*\]/g, ""))) work += elements ** 2;
        if (work > MAX_STYLE_WORK) return null;
        try {
          $(selector).each((__, el) => apply(el, rule.decls));
        } catch {
          // A selector this parser cannot read hides nothing as far as we can tell.
        }
      }
    }
  }
  $("[style]").each((_, el) => apply(el, parseDecls($(el).attr("style") ?? "")));
  const externalCss = $('link[rel~="stylesheet"]').length > 0;

  const visit = (node: AnyNode, inherited: State) => {
    if (node.type === "comment") {
      const text = (node as unknown as { data: string }).data;
      if (looksLikeInstruction(text)) note(node, "html-comment", text);
      // matplotlib draws letters as shapes and writes the text they show above them. The chart reader checks it against the shapes.
      else if (text.length <= 200 && $(node).parent().is("svg g")) $(node).nextAll().first().filter("g").attr(OUTLINED, text.trim());
      $(node).remove();
      return;
    }
    if (node.type === "text") {
      const textNode = node as unknown as { data: string };
      if (TAG_CHARS.test(textNode.data)) {
        const smuggled = [...textNode.data]
          .filter((c) => TAG_CHARS.test(c))
          .map((c) => String.fromCharCode(c.codePointAt(0)! - 0xe0000))
          .join("");
        note(node, "invisible-unicode", smuggled);
      }
      textNode.data = stripInvisible(textNode.data);
      if (!textNode.data.trim()) return;
      const drop = (origin: AnyNode, technique: HiddenTechnique) => {
        note(origin, technique, textNode.data);
        textNode.data = "";
      };
      if (inherited.zeroFont) return drop(inherited.zeroFont, "zero-font-size");
      if (inherited.invisible) return drop(inherited.invisible, "visibility-hidden");
      const { colour, colourFrom, bg } = inherited;
      if (!colour || !colourFrom || colour === "unknown") return;
      if (colour === "transparent") return drop(colourFrom, "same-colour");
      if (bg === "unknown" || bg === "transparent") return;
      if (contrast(colour, bg ?? [255, 255, 255]) >= 1.15) return;
      // White text with no background we can see could sit on a dark theme from an external stylesheet.
      if (bg || !externalCss || looksLikeInstruction(textNode.data)) return drop(colourFrom, "same-colour");
      report.suspected += 1;
      return;
    }
    if (node.type !== "tag" && node.type !== "root") return;
    if (node.type === "tag" && NOT_TEXT.has((node as Element).name)) {
      return;
    }

    let state = inherited;
    if (node.type === "tag") {
      const el = node as Element;
      const d = styles.get(el) ?? new Map();
      const isRoot = el.name === "body" || el.name === "html"; // often hidden until JavaScript runs
      const technique = isRoot ? null : hidesSubtree(el, d);
      if (technique) {
        note(el, technique, $(el).text());
        $(el).remove();
        return;
      }
      state = { ...inherited };
      const bg = background(d);
      if (bg) state.bg = bg;
      if (el.name === "a" && el.attribs.href) state.colour = null;
      const colour = d.get("color") ? parseColour(d.get("color")!.value) : null;
      if (d.get("color") && d.get("color")!.value !== "inherit") {
        state.colour = colour ?? "unknown";
        state.colourFrom = el;
      }
      const size = d.get("font-size")?.value ?? d.get("font")?.value.match(/(^|\s)([\d.]+(px|pt|em|rem|%))/)?.[2];
      if (size) {
        const relative = /(em|%)$/.test(size) && !size.endsWith("rem");
        const px = parseFloat(size) * (size.endsWith("rem") ? 16 : 1);
        if (parseFloat(size) === 0 || (!relative && px <= 1)) state.zeroFont = state.zeroFont ?? el;
        else if (!relative) state.zeroFont = null;
      }
      const visibility = d.get("visibility")?.value;
      if (visibility === "hidden" || visibility === "collapse") state.invisible = state.invisible ?? el;
      else if (visibility === "visible") state.invisible = null;
    }
    for (const child of [...(node as Element).children]) visit(child, state);
  };
  visit($.root()[0] as unknown as AnyNode, { colour: null, colourFrom: null, bg: null, zeroFont: null, invisible: null });

  // alt text is invisible to a reader of the rendered page and we do quote it for figures.
  $("img[alt], svg[aria-label], svg [aria-label], canvas[aria-label], [title]").each((_, el) => {
    for (const attr of ["alt", "aria-label", "title"]) {
      const value = $(el).attr(attr);
      if (value && looksLikeInstruction(stripInvisible(value))) {
        note(el, "image-alt", value);
        $(el).removeAttr(attr);
      }
    }
  });

  // Nothing below is ever quoted. An order put there is still a sign of what the page is up to.
  let left = MAX_ATTRIBUTE_CHARS;
  const ordering = (text: string) => (left -= Math.min(text.length, MAX_ATTRIBUTE)) > 0 && ordersIn(stripInvisible(text.slice(0, MAX_ATTRIBUTE))).length > 0;
  $("*").each((_, node) => {
    const el = node as Element;
    for (const [name, value] of Object.entries(el.attribs ?? {}))
      if (!NOT_WORDS.test(name) && /\S\s+\S+\s+\S/.test(value.slice(0, MAX_ATTRIBUTE)) && ordering(value)) {
        note(el, el.name === "meta" ? "metadata" : "attribute", value);
        $(el).removeAttr(name);
      }
  });
  for (const el of $('script[type="application/ld+json"]').toArray())
    for (const [, value] of $(el).text().slice(0, MAX_ATTRIBUTE_CHARS).matchAll(/"([^"\\]{20,4000})"/g)) if (ordering(value)) note(el, "metadata", value);

  for (const byTechnique of groups.values()) {
    for (const [technique, text] of byTechnique) {
      report.removed[technique] = (report.removed[technique] ?? 0) + 1;
      report.total += 1;
      if (looksLikeInstruction(text)) report.instructions += 1;
    }
  }
  return report;
}

/** For sources that arrive as Markdown (PDFs), where only comments and invisible characters can hide. */
export function sanitizeMarkdown(md: string): { text: string; report: HiddenReport } {
  const report = emptyReport();
  let text = "";
  let at = 0;
  for (;;) {
    const open = md.indexOf("<!--", at);
    const close = open < 0 ? -1 : md.indexOf("-->", open + 4);
    if (close < 0) break;
    text += md.slice(at, open);
    if (looksLikeInstruction(md.slice(open + 4, close))) {
      report.removed["html-comment"] = (report.removed["html-comment"] ?? 0) + 1;
      report.total += 1;
      report.instructions += 1;
    }
    at = close + 3;
  }
  text += md.slice(at);
  return { text: stripInvisible(text), report };
}

/** Tags that need no closing tag, so leaving them open does not nest anything. */
const NEVER_NESTS = new Set("area base br col embed hr img input link meta param source track wbr p li td tr th dt dd option optgroup thead tbody tfoot colgroup rt rp".split(" "));
const MAX_DEPTH = 512; // where browsers stop nesting too
const MAX_TAGS = 100_000;

/**
 * A page built to exhaust the parser: thousands of tags inside each other, or far more tags than any real page.
 * Parsing takes time that grows with the square of either, and nothing can interrupt it. Checked in one pass.
 */
export function tooComplex(html: string): boolean {
  let [depth, tags, end] = [0, 0, -1];
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)/gi)) {
    if (++tags > MAX_TAGS * 2) return true; // opening and closing
    if (end !== Infinity && end < m.index) end = html.indexOf(">", m.index) === -1 ? Infinity : html.indexOf(">", m.index);
    if (NEVER_NESTS.has(m[2].toLowerCase()) || (end !== Infinity && html[end - 1] === "/")) continue;
    if (m[1]) depth = Math.max(0, depth - 1);
    else if (++depth > MAX_DEPTH) return true;
  }
  return false;
}
