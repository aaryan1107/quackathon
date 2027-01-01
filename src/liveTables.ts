import type { Evidence, EvidenceMap, openEvidence } from "../server/research";

export const cells = (row: string) => row.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replaceAll("\\|", "|"));

/** A chart may encode the bar length only in CSS. An empty cell is not a zero. */
export function labelOnly(item: Evidence): boolean {
  if (!item.columns) return false;
  const [label, ...values] = cells(item.quote);
  return !!label && values.length > 0 && values.every(value => !value || value === "(nothing read)");
}

export function hasBlankAnswer(map: EvidenceMap): boolean {
  const blank = new Set(map.evidence.filter(labelOnly).map(item => item.id));
  return map.questions.some(q => q.candidates.length > 0 && q.candidates.every(id => blank.has(id)));
}

/** Enrich the displayed copy only. Opening a stored passage never contacts the provider. */
export async function liveTables(map: EvidenceMap, open: (id: string) => ReturnType<typeof openEvidence>): Promise<EvidenceMap> {
  const live = new Map(map.sources.filter(s => s.live).map(s => [s.id, s.url]));
  if (!live.size) return map;
  const positions = new Map<string, number>();
  const evidence = await Promise.all(map.evidence.map(async item => {
    if (!live.has(item.snapshot) || !item.columns || item.truncated) return item;
    const values = cells(item.quote);
    let columns = item.columns;
    if (!columns.endsWith("|") || cells(columns).length !== values.length) {
      const passage = await open(item.id).catch(() => null);
      if (!passage || passage.url !== live.get(item.snapshot) || passage.quote !== item.quote) return item;
      const [header] = passage.content.split("\n", 1);
      if (!header.startsWith("|") || !header.endsWith("|") || !header.startsWith(columns) ||
          cells(header).length !== values.length || !passage.content.includes(item.quote)) return item;
      columns = header;
    }
    const names = cells(columns);
    const position = Number(values[names.indexOf("position")]);
    if (names.includes("link") && Number.isInteger(position) && position > 0) positions.set(item.id, position);
    return { ...item, columns };
  }));
  const questions = map.questions.map(q => {
    const ids = q.candidates;
    if (ids.length < 2 || !ids.every(id => positions.has(id))) return q;
    const sources = new Set(evidence.filter(e => ids.includes(e.id)).map(e => e.snapshot));
    if (sources.size !== 1) return q;
    return { ...q, candidates: [...ids].sort((a, b) => positions.get(a)! - positions.get(b)!) };
  });
  return { ...map, evidence, questions };
}
