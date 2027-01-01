import { recall } from "../server/memory.js";
import type { EvidenceMap } from "../server/research.js";
import type { Page } from "./graph.js";

// Only use the host's current, authorized result. Preserve the trace and evidence handle.
export function fromResult(map: EvidenceMap): Page[] {
  const ids = new Set(
    map.questions.flatMap((q) =>
      map.conflicts?.some((c) => c.question === q.id) ||
      map.gaps.some((g) => g.question === q.id) ||
      q.qualifiers?.length ||
      ("answer" in q && q.answer === "unchecked_candidate")
        ? []
        : q.candidates,
    ),
  );
  return map.evidence.flatMap((e) => {
    const source = map.sources.find((s) => s.id === e.snapshot);
    if (
      !source ||
      !ids.has(e.id) ||
      source.stale ||
      source.partial ||
      source.live ||
      e.unconfirmed ||
      e.truncated ||
      e.relation ||
      e.columns
    )
      return [];
    return [{ source: map.trace + "/" + e.id, text: e.quote }];
  });
}

// Bind ns and authorized keys on the host, never from model output or a public request.
// recall enforces the existing Neo4j/file lookup, key validation and revoked-source checks.
export async function fromMemory(ns: string, keys: string[], maxAgeMs: number): Promise<Page[]> {
  if (
    !/^[a-f0-9]{24}$/.test(ns) ||
    keys.length > 8 ||
    keys.some((k) => !/^[a-f0-9]{32}$/.test(k)) ||
    !Number.isSafeInteger(maxAgeMs) ||
    maxAgeMs <= 0 ||
    maxAgeMs > 31536000000
  )
    throw Error("Invalid memory scope or budget");
  const pages: Page[] = [];
  for (const k of new Set(keys)) {
    const fact = await recall(ns, k);
    if (!fact || fact.stability !== "stable" || fact.version !== null) continue;
    for (const q of fact.quotes) {
      const readAt = Date.parse(q.readAt);
      if (
        q.version !== null ||
        readAt > Date.now() ||
        Date.now() - readAt >= maxAgeMs ||
        !q.passage.text.includes(q.text)
      )
        continue;
      pages.push({ source: q.url, text: q.text, expiresAt: new Date(readAt + maxAgeMs).toISOString() });
    }
  }
  return pages;
}
