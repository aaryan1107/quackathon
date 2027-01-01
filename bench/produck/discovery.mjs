import { cells } from "../../src/liveTables.ts";
import { FIND_APPS } from "../../server/produck-apps.ts";

export function discoveryOnly(entry, query) {
  return entry.route === FIND_APPS && entry.ok === true && entry.payload?.body?.query === query;
}

// Compact evidence can truncate the header before the ask price. Read the opened table.
export function fields({ quote, content }) {
  const [header, separator] = content.split("\n");
  if (!separator?.startsWith("| ---") || !quote.startsWith("|") || !content.includes(quote)) return null;
  if (![header, quote].every(line => line.startsWith("|") && line.endsWith("|"))) return null;
  const keys = cells(header);
  const values = cells(quote);
  if (!keys.length || keys.length !== values.length || new Set(keys).size !== keys.length) return null;
  return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
}

// These checks describe the three recording prompts, never the answers we expect today.
export function completeReading(name, sources, citations) {
  return citations.some(({ url, row }) => {
    if (!sources.some(s => s.url === url && s.live && !s.stale && Number.isFinite(Date.parse(s.asOf)))) return false;
    if (!row || typeof row !== "object") return false;
    const asked = row["asked for"];
    if (name === "rank")
      return asked === "query=sqlite query planner" && row.position === "1" && /^https?:\/\//.test(row.link) && URL.canParse(row.link);
    const field = label => Object.entries(row).find(([k]) => k === label || k.endsWith(" " + label))?.[1];
    const number = label => field(label)?.trim() ? Number(field(label)) : NaN;
    if (name === "weather")
      return asked === "city=Jaipur" && number("humidity") >= 0 && number("humidity") <= 100 &&
        number("wind degrees") >= 0 && number("wind degrees") <= 360;
    return name === "rate" && asked === "from_currency=SGD, to_currency=INR" &&
      ["exchange rate", "bid price", "ask price"].every(k => Number.isFinite(number(k)) && number(k) > 0) &&
      field("time zone") === "UTC" && Number.isFinite(Date.parse(field("last refreshed")));
  });
}
