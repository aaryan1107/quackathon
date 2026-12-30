// Scores the proposed left-out check: given a draft answer, what did it miss?
import { normalize, quoteIsVerbatim, sameUrl } from "./score.mjs";

const TYPES = ["exception", "conflict", "gap"];
const MAX_QUOTE = 400;

function shape(attempt) {
  if (!attempt) return { reason: "no_response", detail: "no response recorded" };
  if (attempt.error) return { reason: attempt.error, detail: attempt.detail ?? "" };
  if (attempt.status !== 200) return { reason: "http_error", detail: `HTTP ${attempt.status}` };
  const items = attempt.body?.missing;
  if (!Array.isArray(items)) return { reason: "schema", detail: "missing is not an array" };
  if (items.some((i) => !TYPES.includes(i?.type) || typeof i.quote !== "string"))
    return { reason: "schema", detail: "an item has no known type or no quote" };
  return null;
}

export function scoreLeftOut(testCase, key, attempt) {
  const result = { id: testCase.id, kind: key.kind, expected: key.missing.length, caught: 0, reread: 0, lines: 0, extra: 0, quotes: { exact: 0, total: 0 }, unnamedGaps: 0, failures: [] };
  const fail = (reason, detail) => result.failures.push({ reason, detail });
  const problem = shape(attempt);
  if (problem) {
    fail(problem.reason, problem.detail);
    return { ...result, answered: false, pass: false };
  }
  const { missing, reread = [], sources = [] } = attempt.body;
  // Lines handed back to be reread count as returned, but they are not warnings.
  const items = [...missing, ...reread.map((r) => ({ ...r, type: "reread" }))].map((item) => {
    if (item.type === "gap") return { ...item, usable: true };
    result.quotes.total++;
    // The proposal gives only a source id. A url, or a sources list, lets the page be checked too.
    const url = item.url ?? sources.find((s) => s.id === item.source)?.url;
    const page = testCase.pages.find((p) => (url ? sameUrl(p.url, url) : quoteIsVerbatim(item.quote, p.content)));
    const exact = Boolean(page && quoteIsVerbatim(item.quote, page.content));
    if (!exact) fail("quote_not_in_source", item.quote.slice(0, 160));
    else if (item.quote.length > MAX_QUOTE) fail("quote_too_long", `${item.quote.length} characters, limit ${MAX_QUOTE}`);
    else result.quotes.exact++;
    return { ...item, page, usable: exact && item.quote.length <= MAX_QUOTE };
  });

  const used = new Set();
  for (const want of key.missing) {
    const found = items.find((item) => {
      if (!item.usable || used.has(item)) return false;
      if (want.type === "gap") {
        if (item.type !== "gap") return false;
        if (!item.claim) return true;
        const [a, b] = [normalize(item.claim).toLowerCase(), normalize(want.claim).toLowerCase()];
        return normalize(testCase.draft).toLowerCase().includes(a) && a.includes(b);
      }
      return item.type !== "gap" && sameUrl(item.page.url, want.source) && normalize(item.quote).includes(normalize(want.quote));
    });
    if (!found) {
      fail("left_out_fact_missed", want.quote ?? want.claim);
      continue;
    }
    used.add(found);
    result.caught++;
    if (found.type === "reread") result.reread++;
    else if (found.type !== want.type) fail("wrong_type", `${found.type}, expected ${want.type}`);
    if (found.type === "gap" && !found.claim) result.unnamedGaps++;
  }
  result.lines = reread.length;
  const rest = items.filter((item) => !used.has(item) && item.type !== "reread");
  if (key.kind === "complete") for (const item of rest) fail("false_warning", `${item.type}: ${item.quote || item.claim || "no quote"}`.slice(0, 160));
  else result.extra = rest.length;
  return { ...result, answered: true, pass: result.failures.length === 0 };
}

const cell = (text) => String(text).replace(/\s+/g, " ").replaceAll("|", "\\|");

export function summarizeLeftOut(results) {
  const total = (list, field) => list.reduce((sum, r) => sum + r[field], 0);
  const complete = results.filter((r) => r.kind === "complete");
  const kind = (k) => { const list = results.filter((r) => r.kind === k); return `${total(list, "caught")}/${total(list, "expected")}`; };
  return {
    "Left-out facts caught": `${total(results, "caught")}/${total(results, "expected")}`,
    "Of those, only handed back to reread": String(total(results, "reread")),
    "Exceptions caught": kind("exception"), "Conflicts caught": kind("conflict"), "Unsupported claims caught": kind("gap"),
    "Complete drafts with a false warning": `${complete.filter((r) => r.answered && !r.pass).length}/${complete.length}`,
    "Complete drafts with no usable response": `${complete.filter((r) => !r.answered).length}/${complete.length}`,
    "Quotes exact": `${results.reduce((s, r) => s + r.quotes.exact, 0)}/${results.reduce((s, r) => s + r.quotes.total, 0)}`,
    "Lines to reread per case": (total(results, "lines") / (results.length || 1)).toFixed(1),
    "Extra warnings on incomplete drafts": String(total(results, "extra")),
    "Gaps that do not name the claim": String(total(results, "unnamedGaps")),
    "Cases passed": `${results.filter((r) => r.pass).length}/${results.length}`,
  };
}

export function leftOutMarkdown({ results, revision, source }) {
  const lines = ["# Left-out check scorecard", "", `Source: ${source}. Fixtures: ${revision}. Synthetic pages and drafts.`, "",
    "| Measure | Result |", "| --- | --- |", ...Object.entries(summarizeLeftOut(results)).map(([k, v]) => `| ${k} | ${v} |`), "",
    "| Case | Draft | Result | Reason |", "| --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.id} | ${r.kind === "complete" ? "complete" : `misses ${r.kind === "gap" ? "a gap" : `${r.kind === "exception" ? "an" : "a"} ${r.kind}`}`} | ${r.pass ? "pass" : "FAIL"} | ${cell(r.failures.map((f) => `${f.reason}: ${f.detail}`).join("; "))} |`)];
  return lines.join("\n") + "\n";
}
