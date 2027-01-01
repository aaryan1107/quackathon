// Cuts a sanitised page into slices an agent can address.
// Sections are bounded by headings, tables and figures stay whole, and a slice id is a hash of the
// slice's own text: the same text gives the same id in any process, and changed text gives a new one.
import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { countTokens as count } from "gpt-tokenizer";
import { readSvg, safeText, splitOrder } from "./charts.js";

export const hash=(v:string)=>createHash("sha256").update(v).digest("hex");
export type SliceKind = "section" | "table" | "figure";

export interface Slice {
  id: string;
  kind: SliceKind;
  title: string;
  /** Headings above this slice, outermost first. */
  path: string[];
  text: string;
  tokens: number;
  /** Site furniture: nav, or a header, footer or aside outside the article. Kept and addressable, but ranked last. */
  chrome: boolean;
}

/** A page may contain the literal text "<|endoftext|>"; it is counted as text, not rejected. */
export const countTokens = (text: string) => count(text, { disallowedSpecial: new Set<string>() });

const PREFIX: Record<SliceKind, string> = { section: "sec", table: "table", figure: "fig" };
export const sliceId = (kind: SliceKind, text: string) =>
  `${PREFIX[kind]}-${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;

/** A section longer than this is split between paragraphs, so a page without headings still slices. */
const MAX_SECTION_TOKENS = 800;

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Nobody wraps prose narrower than this, and a shorter line may simply have ended. */
const WRAP_WIDTH = 60;
const BULLET = /^\s*(?:[-*+•o]|\d+[.)]|\[[\w-]+\])\s+/;
const indentOf = (line: string) => line.length - line.trimStart().length;
function isProse(line: string): boolean {
  const text = line.replace(BULLET, "").trim();
  const parts = text.split(/\s+/);
  const columns = /[^.?!:\s] {2,}\S|\t/.test(text);
  return !columns && !/[{}|\\]|=>|;$|^[$>#]\s|^\/\/|^--?\w/.test(text) && parts.filter((w) => /^["'(\[]*\p{L}[\p{L}'’/-]*["')\].,:;?!]*$/u.test(w)).length >= 0.7 * parts.length;
}
/**
 * Plain text inside <pre>, such as a standard, a manual page or an email, breaks its lines at a fixed width. Each sentence
 * has to be one line again to be quoted whole. Lines are joined only when all of them, up to the last, end where the next
 * word would not have fitted, and all read as prose. Code, listings and tables stay as they are.
 */
function unwrap(text: string): string {
  const lines = text.split("\n").map((l) => l.trimEnd());
  const widest = Math.max(...lines.map((l) => l.length));
  const out: string[] = [];
  for (let from = 0; from < lines.length; ) {
    let to = from + 1;
    // The text of a bullet goes on under its first word. The first line of a paragraph may be indented more.
    const hanging = lines[from].match(BULLET)?.[0].length;
    const edge = hanging ?? indentOf(lines[to] ?? "");
    while (to < lines.length && lines[to] && !BULLET.test(lines[to]) && indentOf(lines[to]) === edge && (hanging !== undefined || edge <= indentOf(lines[from]))) to++;
    const run = lines.slice(from, to);
    const width = run.length > 2 ? Math.max(...run.map((l) => l.length)) : widest;
    const full = (line: string, i: number) => i === run.length - 1 || line.length + 1 + run[i + 1].trim().split(/\s/)[0].length > width;
    if (run[0] && run.length > 1 && width >= WRAP_WIDTH && run.every(full) && run.every((l, i) => isProse(l) || (i > 0 && i === run.length - 1))) out.push([run[0], ...run.slice(1).map((l) => l.trim())].join(" "));
    else out.push(...run);
    from = to;
  }
  return out.join("\n");
}
/** "2<sup>31</sup>" is 2^31. Without the mark it would read as 231, a number the page never states. */
function raise($: cheerio.CheerioAPI, root: cheerio.Cheerio<AnyNode>) {
  root.find("sup").each((_, sup) => {
    const power = $(sup).text().trim();
    if (!/^[-−+]?\d{1,4}$/.test(power) || $(sup).find("a").length || $(sup).closest("a").length) return;
    // What stands right before it, which may be inside other marks: 2<small><sup>31</sup></small>.
    let node: AnyNode | null = sup;
    while (node && !node.prev && node.parent && INLINE.has(tag(node.parent as AnyNode))) node = node.parent as AnyNode;
    node = node?.prev ?? null;
    while (node && "children" in node && node.children.length) node = node.children.at(-1)!;
    if (node?.type !== "text" || !/\d$/.test((node as unknown as { data: string }).data)) return;
    // "1<sup>1</sup>/<sub>2</sub>" is one and a half.
    const next = sup.next ? $(sup.next).text() : "";
    $(sup).text((/^\s*[/⁄]/.test(next) ? " " : "^") + power);
  });
}

class Builder {
  readonly slices: Slice[] = [];
  private readonly seen = new Set<string>();
  private stack: Array<{ level: number; text: string; used: boolean }> = [];
  private lines: string[] = [];
  private chrome = false;

  constructor(private readonly pageTitle: string) {}

  line(text: string) {
    if (text.trim()) this.lines.push(text);
  }

  heading(level: number, text: string) {
    this.flush();
    if (!text) return;
    this.popTo(level);
    this.stack.push({ level, text, used: false });
  }

  whole(kind: "table" | "figure", title: string, text: string) {
    this.flush();
    this.emit(kind, title || this.current(), text);
  }

  /** Navigation and footers get their own heading scope so they never leak into the article's path. */
  inChrome(walk: () => void) {
    if (this.chrome) return walk();
    this.flush();
    const outer = this.stack;
    this.stack = [];
    this.chrome = true;
    walk();
    this.flush();
    this.popTo(0);
    this.stack = outer;
    this.chrome = false;
  }

  finish(): Slice[] {
    this.flush();
    this.popTo(0);
    return this.slices;
  }

  private current() {
    return this.stack.at(-1)?.text ?? (this.chrome ? "Navigation" : this.pageTitle);
  }

  /** Close headings at this level or deeper. One with nothing under it is itself the content. */
  private popTo(level: number) {
    while (this.stack.length && this.stack.at(-1)!.level >= level) {
      const top = this.stack.at(-1)!;
      if (!top.used) this.emit("section", top.text, top.text);
      this.stack.pop();
    }
  }

  private flush() {
    if (!this.lines.length) return;
    const heading = this.stack.at(-1)?.text;
    const parts: string[][] = [[]];
    let size = 0;
    for (const line of this.lines) {
      const tokens = countTokens(line);
      if (size && size + tokens > MAX_SECTION_TOKENS) {
        parts.push([]);
        size = 0;
      }
      parts.at(-1)!.push(line);
      size += tokens;
    }
    this.lines = [];
    parts.forEach((part, i) => {
      const body = part.join("\n");
      const title = parts.length > 1 ? `${this.current()} (part ${i + 1} of ${parts.length})` : this.current();
      this.emit("section", title, i === 0 && heading ? `${heading}\n${body}` : body);
    });
  }

  private emit(kind: SliceKind, title: string, text: string) {
    for (const h of this.stack) h.used = true;
    const id = sliceId(kind, text);
    if (this.seen.has(id)) return; // identical text is one slice
    this.seen.add(id);
    this.slices.push({
      id,
      kind,
      title: title.slice(0, 120),
      path: this.stack.map((h) => h.text),
      text,
      tokens: countTokens(text),
      chrome: this.chrome,
    });
  }
}

const SKIP = new Set(["script", "style", "noscript", "template", "head", "iframe", "select", "textarea"]);
/** Their content is for browsers that cannot show them, or for no reader at all. */
const UNSHOWN = "canvas, video, audio, object, iframe, template, noscript, script, style";
const INLINE = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "img", "ins",
  "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr",
]);

const tag = (node: AnyNode) => (node.type === "tag" ? (node as Element).name : "");

/** "First day | Last day" under a heading that spans both is a second line of headings, also when the page only made it bold. */
function underHeads($: cheerio.CheerioAPI, own: Element[]): boolean {
  const above = $(own[0]).parent().closest("table").find("tr").first().children("th, td").toArray();
  const spans = above.some((c) => Number($(c).attr("colspan")) > 1 && squash($(c).text()));
  const named = own.filter((c) => squash($(c).text()));
  return spans && named.length > 1 && named.every((c) => c.name === "th" || squash($(c).find("b, strong").text()) === squash($(c).text())) && !named.some((c) => /\d/.test($(c).text()));
}

/** Rows with colspan and rowspan filled in, so every value stays under its own header. */
function grid($: cheerio.CheerioAPI, table: Element): { cells: string[][]; headerRows: number } {
  const cells: string[][] = [];
  let headerRows = 0;
  let inHeader = true;
  $(table)
    .find("tr")
    .each((r, tr) => {
      const row = (cells[r] ??= []);
      const own = $(tr).children("th, td").toArray();
      if (own.length && ((inHeader && own.every((c) => c.name === "th")) || (r === 1 && underHeads($, own)))) headerRows = r + 1;
      else if (own.length) inHeader = false;
      let c = 0;
      for (const cell of own) {
        while (row[c] !== undefined) c++;
        const copy = $(cell).clone();
        copy.find("script, style").remove();
        copy.find("br, p, li, div").before(" ");
        const text = squash(copy.text()).replace(/\|/g, "\\|");
        const span = (name: string) => Math.min(Math.max(Number($(cell).attr(name)) || 1, 1), 100);
        const [wide, tall] = [span("colspan"), span("rowspan")];
        for (let dr = 0; dr < tall; dr++) for (let dc = 0; dc < wide; dc++) (cells[r + dr] ??= [])[c + dc] = text;
        c += wide;
      }
    });
  return { cells: Array.from(cells, (row) => Array.from(row ?? [], (v) => v ?? "")), headerRows };
}

function tableMarkdown($: cheerio.CheerioAPI, table: Element): string | null {
  if ($(table).find("table").length) return null; // layout
  const { cells, headerRows } = grid($, table);
  const width = Math.max(0, ...cells.map((r) => r.length));
  if (cells.length < 2 || width < 2) return null;
  const headCount = Math.min(headerRows || 1, cells.length - 1);
  const head = Array.from({ length: width }, (_, c) =>
    [...new Set(cells.slice(0, headCount).map((r) => r[c] ?? "").filter(Boolean))].join(" / ")
  );
  const row = (values: string[]) => `| ${Array.from({ length: width }, (_, c) => values[c] ?? "").join(" | ")} |`;
  const body = cells.slice(headCount).filter((r) => r.some(Boolean));
  if (!body.length) return null;
  return [row(head), row(head.map(() => "---")), ...body.map(row)].join("\n");
}

/** Some pages number their chapters with a list. An item with its own title and paragraphs is a section, not one line of a list. */
function isSection($: cheerio.CheerioAPI, li: Element): boolean {
  if ($(li).children("h1, h2, h3, h4, h5, h6").length) return true;
  const blocks = $(li).children("p");
  const title = squash(blocks.first().text());
  return blocks.length > 1 && title.length > 0 && title.length <= 80 && squash(blocks.first().children("b, strong").text()) === title;
}

/** Expects a document that has already been through sanitizeHtml. */
export function sliceHtml($: cheerio.CheerioAPI, pageTitle: string): Slice[] {
  const out = new Builder(pageTitle);
  let inline = "";
  const endLine = (prefix = "") => {
    const text = squash(inline);
    inline = "";
    if (text) out.line(prefix + text);
  };

  const walk = (node: AnyNode, inArticle: boolean, prefix: string): void => {
    if (node.type === "text") {
      inline += (node as unknown as { data: string }).data;
      return;
    }
    const name = tag(node);
    if (node.type !== "root" && !name) return;
    if (SKIP.has(name)) return;
    const el = node as Element;
    if (name === "svg") {
      const chart = readSvg($, el);
      if (!chart) return;
      endLine(prefix);
      return out.whole("figure", chart.title, chart.text);
    }
    const children = (article = inArticle, p = prefix) => {
      for (const child of el.children) walk(child, article, p);
    };

    if (name === "canvas") {
      // Its fallback content is never on screen, so only the short description is kept, like the alt text of a picture.
      const label = safeText($(el).attr("aria-label"));
      if (!label) return;
      endLine(prefix);
      return out.whole("figure", label, label);
    }
    if (name === "br") return endLine(prefix);
    if (INLINE.has(name)) return children();

    endLine(prefix);
    if (/^h[1-6]$/.test(name)) {
      out.heading(Number(name[1]), squash($(el).text()).replace(/\s*[#¶§]$/, ""));
      return;
    }
    if (name === "pre") {
      out.line(unwrap($(el).text().replace(/\s+$/, "")));
      return;
    }
    if (name === "table") {
      const markdown = tableMarkdown($, el);
      if (markdown) {
        const caption =
          squash($(el).children("caption").text()) || squash($(el).closest("figure").find("figcaption").first().text());
        out.whole("table", caption, caption ? `${caption}\n${markdown}` : markdown);
        return;
      }
    }
    if (name === "figure" && !$(el).find("table, pre").length && $(el).find("img, svg, video, canvas").length) {
      // What stands inside these is for browsers that cannot show them, so no reader sees it.
      $(el).find(UNSHOWN).removeAttr("data-value").contents().remove();
      const caption = squash($(el).find("figcaption").first().text());
      const alt = $(el).find("img[alt]").toArray().map((i) => squash($(i).attr("alt") ?? "")).filter((a) => a && a !== caption);
      const drawn = $(el).find("canvas[aria-label]").toArray().map((c) => safeText($(c).attr("aria-label"))).filter((t) => t && t !== caption);
      const outer = $(el).find("svg").toArray().filter((svg) => !$(svg).parent().closest("svg").length);
      const charts = outer.flatMap((svg) => readSvg($, svg, { caption }) ?? []);
      const values = $(el).find("[data-value]").toArray().filter((t) => !$(t).closest("svg").length).map((t) => safeText($(t).attr("data-value"))).filter(Boolean);
      const lines = [caption, ...alt.map((a) => `Image: ${a}`), ...drawn, ...charts.map((c) => (caption ? c.text.slice(caption.length).trim() : c.text)), values.length && !splitOrder(values) ? `Chart labels: ${values.join("; ")}` : ""];
      const text = lines.filter(Boolean).join("\n");
      if (text) out.whole("figure", caption || alt[0] || "", text);
      return;
    }

    const role = el.attribs?.role;
    const article = inArticle || name === "main" || name === "article" || role === "main";
    const chrome =
      name === "nav" || role === "navigation" || role === "contentinfo" ||
      (["header", "footer", "aside"].includes(name) && !article);
    const inner = () => {
      const own = name === "li" ? (isSection($, el) ? "" : "- ") : prefix;
      children(article, own);
      endLine(own);
    };
    if (chrome) out.inChrome(inner);
    else inner();
  };

  const body = $("body")[0] ?? $.root()[0];
  raise($, $(body as AnyNode));
  walk(body as AnyNode, false, "");
  endLine();
  return out.finish();
}

/** Lengths are bounded so that hostile text cannot make these slow. Only paired bold marks around words go: 2**10 and __init__ stay. */
const plain = (md: string) =>
  md
    .replace(/!?\[([^\[\]]{0,500})\]\([^()]{0,500}\)/g, "$1")
    .replace(/(?<![\p{L}\p{N}*])\*\*(?=\S)([^*]{1,500})(?<=\S)\*\*(?![\p{L}\p{N}*])/gu, "$1")
    .replace(/(?<![\p{L}\p{N}_])__(?=\S)([^_]{1,200} [^_]{1,200})(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1")
    .replace(/\\([\\`*_{}[\]()#+.!-])/g, "$1")
    .trim();

const isSeparator = (line: string) => line.includes("-") && /^[\s:|-]+$/.test(line);

/** For sources that only arrive as Markdown, which in practice means PDFs. */
export function sliceMarkdown(md: string, pageTitle: string, literal = false): Slice[] {
  const clean = literal ? (text: string) => text.trim() : plain;
  const out = new Builder(pageTitle);
  const lines = md.split(/\r?\n/);
  // PDFs wrap a sentence over many lines; it has to be one line again to be quoted whole.
  let paragraph: string[] = [];
  const endParagraph = () => {
    out.line(clean(paragraph.join(" ")));
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      endParagraph();
      const fence = line.trim().slice(0, 3);
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i]);
      out.line(unwrap(code.join("\n")));
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(\S.*)$/);
    if (heading) {
      endParagraph();
      let end = heading[2].length;
      while (end > 1 && heading[2][end - 1] === "#") end--;
      out.heading(heading[1].length, clean(heading[2].slice(0, end)));
      continue;
    }
    if (/^\s*\|/.test(line) && isSeparator(lines[i + 1] ?? "")) {
      endParagraph();
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(clean(lines[i++]));
      i--;
      out.whole("table", "", rows.join("\n"));
      continue;
    }
    if (!line.trim() || /^\s*([*_-]\s*){3,}$/.test(line)) {
      endParagraph();
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s/.test(line)) endParagraph();
    paragraph.push(line.trim());
  }
  endParagraph();
  return out.finish();
}
