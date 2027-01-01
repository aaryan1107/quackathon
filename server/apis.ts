// Two public APIs that need no key: a repository's releases from GitHub, and accepted answers from Stack
// Overflow. Both are plain GETs, recorded and counted like a page, and their text is as untrusted as one.
import * as cheerio from "cheerio";
import { cachedCall, DIRECT } from "./cache.js";
import type { DirectResponse } from "./direct.js";
import { givesOrders } from "./evidence.js";
import { fromPage, ReadError, type Doc } from "./sources.js";

export type ApiNeed = { api: "github"; repo: string; latest?: true } | { api: "stackoverflow"; q: string };
/** Requests each one takes. */
export const API_CALLS = { github: 1, stackoverflow: 2 };

const RELEASE_ASKED = /\b(releases?|released|change ?log|what(['’]s| is) new|(latest|newest|current|recent)\b[^.?!]{0,20}\bversion)\b/i;
/** "The latest version of the pricing/billing policy" names no repository. A bare pair needs one of these beside it. */
const SOFTWARE = /\b(github|repo(sitor(y|ies))?|release notes|change ?log|releases?|librar(y|ies)|framework|package|open[- ]source)\b/i;
const LINKED = /\bgithub\.com\/([a-z\d][a-z\d-]{0,38})\/([\w.-]{1,100})/gi;
/** owner/repo on its own, not part of a longer path or address. */
const NAMED = /(?<![\w./@:\\-])([a-z\d][a-z\d-]{0,38})\/([\w.-]{1,100})(?![\w/\\-])/gi;
/** "and/or" and "iOS/Android" are not repositories. */
const PLAIN = new Set("and or input output read write client server frontend backend ios ipados android macos windows linux tcp ip ui ux ci cd on off true false yes no he she his her him http https".split(" "));
const SITE_PAGES = new Set("apps collections features marketplace orgs sponsors topics".split(" "));

function namedRepo(text: string): string | null {
  for (const [, owner, name] of [...text.matchAll(LINKED), ...(SOFTWARE.test(text) ? text.matchAll(NAMED) : [])]) {
    const repo = name.replace(/\.+$/, "").replace(/\.git$/i, "");
    const words = [owner, repo].map((w) => w.toLowerCase());
    if (words.every((w) => w.length > 1 && /[a-z]/.test(w) && !/^[qh]\d$/.test(w)) && !words.every((w) => PLAIN.has(w)) && !SITE_PAGES.has(words[0]))
      return `${owner}/${repo}`;
  }
  return null;
}

/** Text that reads like a message a program printed. */
const ERRORS = [
  /\b[A-Z][A-Za-z]*(Error|Exception)\b|\bE(NOENT|ACCES|ADDRINUSE|CONNREFUSED|CONNRESET|PERM|EXIST)\b|\bTraceback \(most recent/,
  /\b(error|fatal):\s*\S|\berror (TS|CS)\d{3,}|\bsegmentation fault\b|\bcannot read propert(y|ies) of\b|\bis not (a function|subscriptable|iterable)\b/i,
];
const isError = (text: string) => ERRORS.some((re) => re.test(text));
const HOW = /\bhow (do|can|could|should|would|to)\b|\bwhy (does|do|is|am|are|doesn['’]t|won['’]t|can['’]t)\b/i;
const CODE = [
  /\b(javascript|typescript|python|golang|php|kotlin|sql|django|numpy|pandas|docker|kubernetes|css|html|regex|node\.?js)\b|(?<!\w)c(\+\+|#)(?!\w)|\bgit (commit|rebase|merge|push|pull|reset|branch|stash|clone|checkout)\b|\w\(\)/i,
  /\b(in|with) (Java|Rust|Ruby|Swift|React|Bash|Git)\b/, // capitalised: "rust" and "swift" are also ordinary words
];

/** Which API a task's own words call for, if either. Releases come first: they need a named repository. */
export function apiFor(query: string, questions: string[]): ApiNeed | null {
  const texts = [query, ...questions];
  const all = texts.join("\n");
  const repo = RELEASE_ASKED.test(all) ? namedRepo(all) : null;
  if (repo) return { api: "github", repo, ...(/\b(latest|newest|current|recent)\b/i.test(all) ? { latest: true as const } : {}) };
  const error = texts.find(isError);
  if (!error && !(HOW.test(all) && CODE.some((re) => re.test(all)))) return null;
  const q = (error ?? query).replace(/^\s*(how (do|can|could|should|would) (i|you|we)|how to)\s+/i, "").replace(/\?+\s*$/, "");
  return { api: "stackoverflow", q: q.slice(0, 200) };
}

/** When each Stack Exchange method may be called again, as its own responses said. */
const resting = new Map<string, number>();
export const forgetLimits = () => resting.clear();
const mustWait = () => [...resting.values()].some((until) => until > Date.now());

async function getJson(url: string): Promise<{ data: any; fetchedAt: string; cached: boolean }> {
  // One redirect on the same host: a renamed repository answers with one.
  for (let at = url, hop = 0; hop < 2; hop++) {
    const call = await cachedCall(DIRECT, { query: { url: at } });
    const { location, body } = call.response as DirectResponse;
    if (!location) return { data: JSON.parse(body.text ?? ""), fetchedAt: call.fetchedAt, cached: call.cached };
    if (new URL(location).origin !== new URL(url).origin) break;
    at = location;
  }
  throw new ReadError("redirect_refused");
}

async function stackExchange(method: "search" | "answers", path: string): Promise<{ items: any[]; fetchedAt: string }> {
  const { data, fetchedAt, cached } = await getJson(`https://api.stackexchange.com/2.3/${path}`);
  if (!cached) {
    // The daily quota starts again at midnight UTC.
    if (data.quota_remaining === 0) resting.set("quota", (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000);
    if (data.backoff > 0) resting.set(method, Date.now() + data.backoff * 1000);
  }
  return { items: Array.isArray(data.items) ? data.items : [], fetchedAt };
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Cleaned and sliced like any page. One that holds nothing readable is left out. */
function toDoc(raw: { url: string; title: string; html?: string; markdown?: string }, publishedAt: string | null, fetchedAt: string, version?: string): Doc[] {
  try {
    const doc = fromPage(raw, "direct", fetchedAt, true); // a release called "429 handling" is not an error page
    return [{ ...doc, title: raw.title.slice(0, 200), publishedAt, version: version ?? doc.version, media: [], next: null }];
  } catch (err) {
    if (err instanceof ReadError) return [];
    throw err;
  }
}

/** The project's own choice of latest release. The web address answers with a redirect to it, and has no hourly limit like the API. */
async function latestTag(repo: string): Promise<{ tag: string; url: string; fetchedAt: string } | null> {
  let url = `https://github.com/${repo}/releases/latest`;
  for (let hop = 0; hop < 2; hop++) { // a renamed repository redirects once more
    const call = await cachedCall(DIRECT, { query: { url } });
    url = (call.response as DirectResponse).location ?? "";
    const tag = url.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\/([^/?#]+)$/)?.[1];
    if (tag) return { tag: decodeURIComponent(tag), url, fetchedAt: call.fetchedAt };
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/latest$/.test(url)) return null;
  }
  return null;
}

async function releases(repo: string, latest = false): Promise<Doc[]> {
  // The newest by date may be a test build, or a fix for an older version.
  const [list, chosen] = await Promise.allSettled([getJson(`https://api.github.com/repos/${repo}/releases?per_page=20`), latest ? latestTag(repo) : null]);
  const top = chosen.status === "fulfilled" ? chosen.value : null;
  const state = (tag: string, date: string | null, pre = false) =>
    `Version ${tag} of ${repo}${tag === top?.tag ? ", the latest release on GitHub," : ""} was ${date ? `released on ${date}` : "released"}${pre ? " as a pre-release" : ""}.`;
  const only = () => (top ? toDoc({ url: top.url, title: top.tag, markdown: `# ${top.tag}\n\n${state(top.tag, null)}` }, null, top.fetchedAt, top.tag.replace(/^v(?=\d)/i, "")) : []);
  if (list.status === "rejected") {
    if (top) return only();
    throw list.reason;
  }
  const { data, fetchedAt } = list.value;
  if (!Array.isArray(data)) throw new ReadError("unreadable_response");
  const isLatest = (r: any) => !!top && r?.tag_name === top.tag;
  // Some projects publish test builds daily, so the newest stable releases are picked as well.
  const stable = data.filter((r) => !r?.prerelease).slice(0, 3);
  const docs = data.filter((r, i) => i < 2 || stable.includes(r) || isLatest(r)).sort((a, b) => Number(isLatest(b)) - Number(isLatest(a))).flatMap((r) => {
    const url = text(r?.html_url);
    const tag = text(r?.tag_name);
    if (!tag || !url.startsWith("https://github.com/")) return [];
    const title = (text(r.name) || tag).replace(/\s+/g, " ");
    const date = text(r.published_at).slice(0, 10) || null;
    const stated = state(tag, date, !!r.prerelease);
    const markdown = [`# ${title}`, stated, text(r.body).replace(/\r\n?/g, "\n")].join("\n\n");
    // Without the "v", as a version asked for is written.
    return toDoc({ url, title, markdown }, date, fetchedAt, tag.replace(/^v(?=\d)/i, ""));
  });
  return data.some(isLatest) ? docs : [...only(), ...docs]; // older than the 20 newest
}

async function acceptedAnswers(q: string): Promise<Doc[]> {
  if (mustWait()) throw new ReadError("rate_limited");
  const found = await stackExchange("search", `search/advanced?${new URLSearchParams({ order: "desc", sort: "relevance", site: "stackoverflow", accepted: "True", pagesize: "3", q })}`);
  const questions = found.items.filter((i) => Number.isSafeInteger(i?.accepted_answer_id)).slice(0, 3);
  if (!questions.length) return [];
  if ((resting.get("quota") ?? 0) > Date.now()) throw new ReadError("rate_limited");
  const ids = questions.map((i) => i.accepted_answer_id).join(";");
  const answers = await stackExchange("answers", `answers/${ids}?site=stackoverflow&filter=withbody`);
  return questions.flatMap((question) => {
    const answer = answers.items.find((a) => a?.answer_id === question.accepted_answer_id);
    if (!answer) return [];
    // CC BY-SA asks for attribution: the answer's own link and its author, under the question's title.
    const url = `https://stackoverflow.com/a/${question.accepted_answer_id}`;
    const plain = (html: string) => cheerio.load(html, null, false).text(); // names and titles arrive HTML-escaped
    const name = plain(text(answer.owner?.display_name)).replace(/\p{Cf}/gu, "").slice(0, 60);
    const author = givesOrders(name) ? "" : name;
    // The author comes first, because long titles are shortened in a result.
    const title = `${author ? `Answer by ${author} (CC BY-SA): ` : ""}${plain(text(question.title)) || url}`;
    const date = Number.isFinite(answer.creation_date) ? new Date(answer.creation_date * 1000).toISOString().slice(0, 10) : null;
    return toDoc({ url, title, html: text(answer.body) }, date, answers.fetchedAt);
  });
}

export const askApi = (need: ApiNeed): Promise<Doc[]> => (need.api === "github" ? releases(need.repo, need.latest) : acceptedAnswers(need.q));
