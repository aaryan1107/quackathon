import { FIND_APPS } from "../../server/produck-apps.ts";

export function discoveryOnly(entry, query) {
  return entry.route === FIND_APPS && entry.ok === true && entry.payload?.body?.query === query;
}

// Compact evidence can truncate the header before the ask price. Read the opened table.
export function fields({ quote, content }) {
  const [header, separator] = content.split("\n");
  if (!separator?.startsWith("| ---") || !quote.startsWith("|") || !content.includes(quote)) return null;
  const cells = row => row.split("|").slice(1, -1).map(cell => cell.trim());
  const keys = cells(header);
  const values = cells(quote);
  if (!keys.length || keys.length !== values.length || new Set(keys).size !== keys.length) return null;
  return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
}
