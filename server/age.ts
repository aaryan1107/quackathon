// How old a page is, in its own words: the version it is about, its dates, and whether it says it has been replaced.
// Only codes and dates leave this file. The page's wording is never repeated as if it were ours.
import type * as cheerio from "cheerio";

export type Outdated = "old_version" | "unmaintained";

const SEGMENT = /^(?:latest-|stable-|release-|branch-)?v?(\d{1,3}(?:\.\d{1,4}){1,3})(?:[.-]?(?:x|release|final|ga|lts|(?:rc|beta|alpha|m)\.?\d*|stable))?$/i;
const MANUAL = /^(?:docs?|documentation|manual|versions?|releases?|reference|guides?|api|help|learn|language|[a-z]{2}(?:[-_][a-z]{2})?)$/i;
const NOT_A_VERSION = /^(?:chapters?|sections?|parts?|issues?|volumes?|vol|abs|pdf|articles?|doi|rfcs?|isbn|lessons?|episodes?|questions?)$/i;

/**
 * Only what a source states about itself: a version in its address, or beside the word "documentation" in its title.
 * A bare number in a title may belong to another product, so it does not count.
 */
export function statedVersion(url: string, title: string): string | null {
  const at = URL.parse(url);
  const path = at?.pathname ?? "";
  const marked = path.match(/\/(?:(?:latest-|release-)?v(\d+(?:\.\d+)*)(?:\.x)?|(\d+(?:\.\d+)*)\.?x)(?=\/|$)/i);
  const named = title.match(/\bv(?:ersion\s*)?(\d+(?:\.\d+)*)\b/i)?.[1];
  // "latest-v18.x" is the address. "v18.20.8" in the title is what it holds today.
  if (marked) return named?.startsWith(`${marked[1] ?? marked[2]}.`) ? named : (marked[1] ?? marked[2]);
  const host = at?.hostname.match(/^v(\d+(?:-\d+)*)\./i)?.[1];
  if (host) return host.replaceAll("-", ".");
  const parts = path.split("/").filter(Boolean);
  const manual = parts.some((p) => MANUAL.test(p)) || /^(?:docs?|documentation|guides|help|manual|api)\./i.test(at?.hostname ?? "");
  for (const [i, part] of parts.entries()) {
    const before = parts[i - 1] ?? "";
    if (NOT_A_VERSION.test(before)) continue;
    const version = part.match(SEGMENT)?.[1];
    if (version && manual) return version;
    // "/docs/16/" and "/versions/5"
    if (/^\d{1,2}$/.test(part) && /^(?:docs?|documentation|manual|versions?)$/i.test(before)) return part;
    // "/package/text-1.2.4.0"
    const packaged = /^(?:packages?|projects?|gems?|crates?|modules?|releases?)$/i.test(before) && part.match(/^[\w.]+(?:-[a-z]\w*)*-v?(\d+(?:\.\d+)+)$/i)?.[1];
    if (packaged) return packaged;
  }
  return (
    named ??
    title.match(/\b(\d{1,3}(?:\.\d{1,4})+)\s+(?:documentation|docs|manual|release notes|reference)\b/i)?.[1] ??
    title.match(/\b(?:documentation|docs|manual|release notes)\b\W{1,3}(\d{1,3}(?:\.\d{1,4})+)\b/i)?.[1] ??
    null
  );
}

const OLD = "(?:old|older|outdated|out[- ]of[- ]date|obsolete|superseded|unsupported|insecure|legacy|no longer (?:\\w+ )?(?:supported|maintained|updated|current|valid|recommended)|(?:not|won['’]t be|will not be) (?:\\w+ )?(?:updated|maintained))";
const GONE = "(?:abandoned|discontinued|deprecated|archived|unmaintained|retired|sunset|yanked|(?:no longer|not) (?:\\w+ )?(?:maintained|supported|developed|updated)|end[- ]of[- ]life)";
const DOCS = "(?:documentation|docs?|documents?|manual|guide|pages?|versions?|releases?|articles?)";
const THING = "(?:package|project|library|repository|repo|module|plugin|gem|crate|extension|product|software|app|api|service|sdk|framework|tool)";

const OLD_VERSION = new RegExp(
  [
    // "This document is for an old version of Python that is no longer supported."
    `\\b(?:this|these)\\b(?: \\w+){0,4}? ${DOCS}\\b (?:is|are|was|covers?|describes?|refers? to|applies to|may be|has become|have become) (?:(?!than )\\w+ ){0,3}?${OLD}\\b(?! than)`,
    // "You are viewing the documentation for an older release."
    `\\byou(?:['’]re| are) (?:currently |now )?(?:viewing|browsing|reading|looking at|visiting|on)\\b(?:(?!browser)[^.!?\\n]){0,70}?\\b(?:old|older|outdated|previous|archived|unsupported|unmaintained|out[- ]of[- ]date|legacy)\\b(?![^.!?\\n]{0,30}browser)`,
    // "There's a newer version of Bootstrap!"
    "\\b(?:there(?:['’]s| is| are)|see|view|read|switch to|go to) (?:an? |the )?(?:newer|more recent|later|updated) (?:\\w+ )?(?:version|release|docs|documentation|edition)s?\\b(?! (?:of )?(?:your )?(?:\\w+ )?browser)",
    "\\ba (?:newer|more recent|later) (?:version|release)\\b[^.!?\\n]{0,50}? is (?:now )?available\\b",
    `\\b(?:documentation|docs)\\b (?:is|are) no longer (?:\\w+ )?(?:maintained|updated|supported)\\b`,
    `\\b(?:documentation|docs) for (?:an? |the )?(?:old|older|previous|unsupported|outdated)\\b`,
    // "For the latest version, see ..."
    "\\bfor (?:the )?(?:latest|current|newest|most recent|up[- ]to[- ]date)(?: stable)? (?:version|release|docs|documentation|information)\\b[^.!?\\n]{0,40}?\\b(?:see|go to|visit|check|refer|use|read|click)\\b",
    // "You are viewing documentation for version 1.1. View latest version."
    `\\byou(?:['’]re| are) (?:currently )?(?:viewing|browsing|reading|looking at)\\b[^\\n]{0,90}?\\bv?(?:ersion ?)?v?\\d[\\w.]*[^\\n]{0,60}?\\b(?:view|see|go to|switch to|current|the) (?:the )?latest\\b`,
    "\\bthis (?:page|article|document|post) (?:has been|was|is) (?:now |since )?(?:superseded|replaced|archived|retired)\\b",
    // "Obsoleted by: 7230"
    "\\b(?:obsoleted|superseded|replaced) by\\b:? (?:rfc|version|v?\\d|the (?:newer|current|new) )",
    // "Release: 1.3.24 legacy version"
    "\\bv?\\d+(?:\\.\\d+)+ \\(?(?:legacy|old|unsupported|archived|eol|end[- ]of[- ]life)(?: (?:version|release)\\b|\\))",
  ].join("|"),
  "i",
);
const UNMAINTAINED = new RegExp(
  [
    `\\bthis (?:\\w+ ){0,3}?${THING}\\b (?:is|has been|was)(?: now| officially| currently)? (?:\\w+ and )?${GONE}\\b`,
    `\\b(?:this|the) (?:\\w+ ){0,2}?(?:version|release|branch)\\b (?:is|has been|was)(?: now)? ${GONE}\\b`,
    "\\b(?:has|have) reached (?:its |their |the )?(?:official )?(?:end[- ]of[- ](?:life|support)|eol)\\b",
    "\\b(?<!for )support (?:has|have) (?:officially )?ended\\b",
    "(?:^|\\n)\\W*(?:deprecated|discontinued|abandoned|unmaintained)\\s*[:!]",
    `\\bthis ${THING} is (?:now )?deprecated\\b`,
    "\\b(?:is|are) (?:now |currently )?in (?:\\w+[- ]){0,2}?(?:maintenance|legacy)(?:[- ]only)?[- ]mode\\b",
    `\\b(?:is|as) (?:now )?an? (?:legacy|deprecated|archived|abandoned|discontinued) ${THING}\\b`,
    "\\bthis feature (?:is|was|has been)(?: now)? (?:deprecated|removed|obsolete|no longer (?:supported|recommended))\\b",
    "\\bthis (?:property|method|function) (?:was|has been) removed in\\b",
    `\\b${THING} (?:is|has been) (?:abandoned|discontinued|unmaintained|archived)\\b`,
  ].join("|"),
  "i",
);
/** A label that stands alone: "discontinued", "# Deprecated", "[ABANDONED]". */
const LABEL = /^\W*(?:discontinued|abandoned|deprecated|no longer maintained)\W*$/i;

/** Pages say this at the top. Further down, the same words are about something else, such as one old option. */
const TOP = 2500;
const GONE_NAMED = new RegExp(`(?:^|[\\n.!?:])\\W*([\\p{L}][\\p{L}\\p{N}.+#-]{1,40}(?: [\\p{L}][\\p{L}\\p{N}.+#-]{1,40}){0,3}) (?:is|has been|was)(?: now| officially)? (?:${GONE})\\b(?! (?:in favou?r|option|syntax))`, "giu");
/** "You're looking at the documentation for Tool v2. Go to Tool v3". */
const NEWER = /\byou(?:['’]re| are) (?:currently |now )?(?:viewing|browsing|reading|looking at|on)\b[^\n]{0,90}?\bv?(\d+(?:\.\d+)*)\b[^]{0,60}?\b(?:go to|view|see|switch to|visit|upgrade to|latest(?: version)?(?: is|:)?)\b[^\n]{0,40}?\bv?(\d+(?:\.\d+)*)\b/i;
const isOlder = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const at = x.findIndex((n, i) => n !== (y[i] ?? n));
  return at >= 0 && x[at] < y[at];
};
/** `name` is the title of the page: "TSLint has been deprecated" is about the page only when the page is about TSLint. */
export function outdatedNotice(visible: string, version?: string | null, name = ""): Outdated | null {
  // Addresses are not read, and a version menu can hold dozens of them.
  const words = visible.slice(0, TOP * 8).replace(/\]\([^)\n]{0,600}\)/g, "]");
  const own = (said: string) => !!version && (`${version}.`.startsWith(`${said}.`) || `${said}.`.startsWith(`${version}.`));
  const top = words
    .slice(0, TOP)
    .replace(/[[\]*_`#>]+/g, " ")
    .replace(/[ \t]+/g, " ")
    // "Vue 2 support has ended" on the page about Vue 3 says nothing about Vue 3.
    .replace(/\b(\d+(?:\.\d+)*)(?:\.x)? (?:support )?(?:has|have) (?:officially )?(?:reached|ended)\b/gi, (all, said: string) => (own(said) ? all : " "));
  if (OLD_VERSION.test(top)) return "old_version";
  const [, here, there] = top.match(NEWER) ?? [];
  if (here && isOlder(here, there)) return "old_version";
  const title = name.toLowerCase().split(/[^\p{L}\p{N}.+#-]+/u);
  if ([...top.matchAll(GONE_NAMED)].some(([, subject]) => subject.toLowerCase().split(" ").every((word) => title.includes(word)))) return "unmaintained";
  if (UNMAINTAINED.test(top)) return "unmaintained";
  return words.slice(0, TOP).split("\n").some((line) => LABEL.test(line)) ? "unmaintained" : null;
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = `(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?(\\d{4}-\\d{2}-\\d{2}|${MONTH} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{1,2}(?:st|nd|rd|th)? (?:of )?${MONTH},? \\d{4})`;
const CHANGED = new RegExp(`\\b(?:(?:page |content |article )?(?:was )?last (?:\\w+ )?(?:updated|modified|reviewed|edited|changed|revised|verified|generated)(?: on| at)?\\s*:?|(?:updated|revised|modified)(?: on|:))\\s*${DAY}`, "gi");
const WRITTEN = new RegExp(`\\b(?:published|posted|written|first published)(?: on)?\\s*:?\\s*${DAY}`, "gi");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDay(said: string): string | null {
  const iso = said.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const month = MONTHS.indexOf(said.match(/[a-z]{3}/i)?.[0].toLowerCase() ?? "");
  const words = iso ? null : [said.match(/\b\d{4}\b/)?.[0], month + 1, said.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)?.[1]];
  const day = iso ?? (words?.every(Boolean) ? words.map((n) => String(n).padStart(2, "0")).join("-") : "");
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day ? null : day;
}
/** "Last updated May 5" once is about the page. Said of many things, it is a list of other pages. */
const only = (text: string, re: RegExp) => {
  const days = new Set([...text.matchAll(re)].slice(0, 50).map((m) => isoDay(m[1])));
  return days.size === 1 ? [...days][0] : null;
};

export interface Dates {
  published: string | null;
  modified: string | null;
}
/** `visible` is what a reader sees. Dates after today are plans, not the age of the page. */
export function pageDates($: cheerio.CheerioAPI, visible: string, today = new Date().toISOString().slice(0, 10)): Dates {
  const past = (value?: string | null) => {
    const day = value ? isoDay(value) : null;
    return day && day <= today ? day : null;
  };
  const meta = (...names: string[]) => {
    for (const name of names) {
      const day = past($(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`).first().attr("content"));
      if (day) return day;
    }
    return null;
  };
  const data = $('script[type="application/ld+json"]').text();
  const said = (field: string) => past(data.match(new RegExp(`"${field}"\\s*:\\s*"([^"]{10,40})"`))?.[1]);
  let published = meta("article:published_time", "datePublished", "date", "pubdate", "publish-date", "dc.date", "dcterms.created", "citation_publication_date") ?? said("datePublished");
  let modified = meta("article:modified_time", "og:updated_time", "dateModified", "last-modified", "dcterms.modified") ?? said("dateModified");

  // A date in a table, menu or footer belongs to what is listed there.
  const times = $("time[datetime]").toArray().filter((t) => !$(t).closest("table, nav, aside, body > footer").length);
  const days = times.map((t) => past($(t).attr("datetime"))).filter((d) => d !== null);
  if (new Set(days).size > 3 && !published) modified ??= [...days].sort().at(-1)!; // a list of posts is as new as its newest
  else if (days.length) {
    const changed = times.find((t) => /\b(?:updated|modified|edited|reviewed)\b/i.test($(t).parent().text().slice(0, 60)));
    if (changed) modified ??= past($(changed).attr("datetime"));
    published ??= past($(times.find((t) => t !== changed)).attr("datetime"));
  }
  modified ??= past(only(visible, CHANGED));
  published ??= past(only(visible, WRITTEN));
  return { published, modified };
}
