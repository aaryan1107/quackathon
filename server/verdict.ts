import { givesOrders } from "./evidence.js";
import { z } from "zod";
import { isNegated } from "./rank.js";

export const passage = z.strictObject({
  text: z.string().trim().min(1).max(4096),
  source: z.string().trim().min(1).max(512),
  acquiredAt: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
  quote: z.string().min(1).max(4096).optional(),
  inaccessible: z.boolean().optional(),
});
export type Passage = z.infer<typeof passage>;
export function admissible(row: Passage) {
  return (
    ![row.text, row.source, row.quote ?? ""].some(givesOrders) &&
    (!row.acquiredAt ||
      (Date.parse(row.acquiredAt) <= Date.now() &&
        (!row.expiresAt || Date.parse(row.expiresAt) >= Date.parse(row.acquiredAt))))
  );
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
const condition = /\b(only if|unless|except|excluding|but|provided that|subject to|if|however|when|for eligible)\b/i;
const neutral = (s: string) => s.replace(/\b(?:does |do |did )?not /g, "").replace(/\bincludes?\b/g, "include");
// Ignore only a single quantity immediately following a matched predicate.
const skeleton = (s: string) =>
  s.replace(/\b(includes?|costs?|is|allows?|has|limits? to) ([$€£₹]?)\d+(?:[.,]\d+)*\b/, "$1 $2#");

// Conservative textual alignment. A model may request review but cannot supply a missing citation.
export function verify(claim: string, rows: Passage[]) {
  const target = normalize(claim);
  const matches = rows.flatMap((row, index) => {
    if (!admissible(row)) return [];
    if (row.quote && !row.text.includes(row.quote)) return [];
    const text = normalize(row.text);
    const main = text.split(condition)[0].replace(/[.,; ]+$/, "");
    let relation: string;
    if (text === target) relation = "support";
    else if (main === target && condition.test(text)) relation = "partial";
    else if (neutral(text) === neutral(target) && isNegated(text) !== isNegated(target)) relation = "against";
    else if (
      skeleton(text) === skeleton(target) &&
      !isNegated(target) &&
      !/\b(at least|up to|over|under|about|more|less|from)\b/.test(target)
    )
      relation = "against";
    else return [];
    if (row.quote && normalize(row.quote) !== target && normalize(row.quote) !== text) return [];
    if (row.inaccessible) relation = "blocked";
    else if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) relation = "expired";
    return [{ index, relation }];
  });
  const has = (kind: string) => matches.some((m) => m.relation === kind);
  const verdict =
    has("against") && (has("support") || has("partial"))
      ? "CONFLICTING_EVIDENCE"
      : has("against")
        ? "CONTRADICTED"
        : has("partial")
          ? "PARTIALLY_SUPPORTED"
          : has("support")
            ? "SUPPORTED"
            : has("expired")
              ? "OUTDATED_EVIDENCE"
              : has("blocked")
                ? "INACCESSIBLE_EVIDENCE"
                : "INSUFFICIENT_EVIDENCE";
  return { claim, verdict, matches };
}
