import { givesOrders, sentencesOf } from "../server/evidence.js";
import { hash } from "../server/slices.js";

export interface Page {
  source: string;
  text: string;
  stale?: boolean;
  partial?: boolean;
  expiresAt?: string;
}

const relations = [
  "founded",
  "founder",
  "product",
  "base",
  "location",
  "author",
  "employer",
  "owner",
  "publisher",
  "capital",
] as const;
type Relation = (typeof relations)[number];
export type Plan = { start: string; steps: Relation[] };
export type Need = { entity: string; relation: Relation };
type Edge = Need & { value: string; source: string; quote: string; digest: string; denied?: true };
interface Options {
  maxLookups?: number;
  // Host-owned lookup in the same authorized corpus. Neither text nor graph values are destinations.
  retrieve?: (need: Need, prior: readonly Need[]) => Promise<Page[]>;
}

const name = /^[A-Z][\p{L}\d'-]*(?: (?:[A-Z][\p{L}\d'-]*|of|the|de)){0,7}$/u;
const key = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const qualified =
  /\b(?:not|never|only|unless|except|allegedly|reportedly|perhaps|possibly|apparently|formerly|previously|if|until|may|might|could|would|but|without|no longer|and|or|since|during|before|after|subject to|according to)\b/i;

// The outer question gives the last step. Peel nested descriptions back to a named anchor.
const endings: [RegExp, Relation][] = [
  [/^what does (.+) (?:manufacture|produce|make)$/i, "product"],
  [/^where is (.+) (?:based|headquartered)$/i, "base"],
  [/^(?:which|what) country is (.+) (?:located )?in$/i, "location"],
  [/^who (?:founded|established) (.+)$/i, "founder"],
  [/^who (?:wrote|authored) (.+)$/i, "author"],
  [/^who owns (.+)$/i, "owner"],
  [/^who published (.+)$/i, "publisher"],
  [/^who does (.+) work for$/i, "employer"],
  [/^what is the capital of (.+)$/i, "capital"],
];
const nested: [RegExp, Relation][] = [
  [/^(?:the )?(?:company|organization|firm) (?:founded|established) by (.+)$/i, "founded"],
  [/^(?:the )?founder of (.+)$/i, "founder"],
  [/^(?:the )?city where (.+) is (?:based|headquartered)$/i, "base"],
  [/^(?:the )?author of (.+)$/i, "author"],
  [/^(?:the )?publisher of (.+)$/i, "publisher"],
  [/^(?:the )?employer of (.+)$/i, "employer"],
  [/^(?:the )?owner of (.+)$/i, "owner"],
  [/^(?:the )?country containing (.+)$/i, "location"],
];

export function planQuestion(question: string): Plan | null {
  if (question.length > 512 || givesOrders(question)) return null;
  let start = question.trim().replace(/\?$/, "");
  const steps: Relation[] = [];
  for (const patterns of [endings, nested, nested]) {
    const rule = patterns.find(([pattern]) => pattern.test(start));
    if (!rule) break;
    steps.unshift(rule[1]);
    start = start.match(rule[0])![1];
  }
  return steps.length && name.test(start) ? { start, steps } : null;
}

// Each pattern must cover the whole statement. Reverse edges are explicit, never implied by similarity.
const rules: [RegExp, Relation, Relation?][] = [
  [/^(.+?) (?:founded|established) (.+)$/, "founded", "founder"],
  [/^(.+?) was (?:founded|established) by (.+)$/, "founder", "founded"],
  [/^(.+?) (?:manufactures|produces|makes) (.+)$/, "product"],
  [/^(.+?) is (?:based|headquartered) in (.+)$/, "base"],
  [/^(.+?) is (?:located )?in (.+)$/, "location"],
  [/^(.+?) was (?:written|authored) by (.+)$/, "author"],
  [/^(.+?) works for (.+)$/, "employer"],
  [/^(.+?) is owned by (.+)$/, "owner"],
  [/^(.+?) was published by (.+)$/, "publisher"],
  [/^(.+?) has (.+?) as its capital$/, "capital"],
];
const inverse: [RegExp, Relation][] = [
  [/^(.+?) (?:wrote|authored) (.+)$/, "author"],
  [/^(.+?) owns (.+)$/, "owner"],
  [/^(.+?) published (.+)$/, "publisher"],
  [/^(.+?) is the capital of (.+)$/, "capital"],
];

function build(pages: Page[]) {
  const graph = new Map<string, Edge[]>();
  for (const p of pages) {
    if (p.stale || p.partial || (p.expiresAt !== undefined && !(Date.parse(p.expiresAt) > Date.now()))) continue;
    if (!p.source.trim() || givesOrders(p.text) || givesOrders(p.source)) continue;
    const digest = hash(p.text);
    for (const quote of sentencesOf(p.text)) {
      if (quote.length > 320 || !p.text.includes(quote)) continue;
      const original = quote.replace(/\.$/, "");
      // Negation can veto an edge, never create a positive one. Keep the original citation.
      const text = original
        .replace(/ (is|was) not /, " $1 ")
        .replace(/ does not (manufacture|produce|make|own|work) /, " $1s ")
        .replace(/ did not (found|establish|publish|author) /, " $1ed ")
        .replace(/ did not write /, " wrote ");
      const denied = text !== original;
      if (qualified.test(text)) continue;
      function add(entity: string, relation: Relation, value: string) {
        if (!name.test(entity) || !(relation === "product" ? /^[\p{L}\d '-]{1,80}$/u : name).test(value)) return;
        const id = relation + ":" + key(entity);
        const edges = graph.get(id) ?? [];
        edges.push({
          entity,
          relation,
          value,
          source: p.source,
          quote,
          digest,
          ...(denied ? { denied: true as const } : {}),
        });
        graph.set(id, edges);
      }
      for (const [pattern, relation, reverse] of rules) {
        const pair = text.match(pattern);
        if (!pair) continue;
        add(pair[1], relation, pair[2]);
        if (reverse) add(pair[2], reverse, pair[1]);
      }
      for (const [pattern, relation] of inverse) {
        const pair = text.match(pattern);
        if (pair) add(pair[2], relation, pair[1]);
      }
    }
  }
  return graph;
}

// A missing hop can reveal an earlier ambiguity. Check the prior subjects in the same batch.
export function localLookup(reserve: Page[]): NonNullable<Options["retrieve"]> {
  return async (need, prior) => {
    if (reserve.length > 64 || reserve.reduce((n, p) => n + p.text.length, 0) > 500_000)
      throw Error("Reserve too large");
    const subjects = [...prior, need].map((step) => key(step.entity));
    return reserve.filter((page) => {
      const text = key(page.text);
      return subjects.some((subject) => text.includes(subject));
    });
  };
}

export async function resolveGraph(question: string | Plan, initial: Page[], options: Options = {}) {
  const plan = typeof question === "string" ? planQuestion(question) : question;
  const path: Edge[] = [];
  let lookups = 0;
  const result = (
    status:
      "derived" | "circular" | "missing" | "ambiguous" | "conflicting" | "unsupported" | "limit" | "unavailable",
    gap?: Need,
    alternatives?: Edge[],
  ) => ({
    status,
    answer: status === "derived" ? path.at(-1)!.value : null,
    path,
    gap,
    alternatives,
    lookups,
  });
  if (
    !plan ||
    !name.test(plan.start) ||
    !plan.steps.length ||
    plan.steps.length > 3 ||
    !plan.steps.every((s) => relations.includes(s))
  )
    return result("unsupported");
  const budget = options.maxLookups ?? 0;
  if (!Number.isInteger(budget) || budget < 0 || budget > 2) throw new RangeError("Allow zero to two lookups");
  let pages = initial;
  const attempted = new Set<string>();
  while (true) {
    path.length = 0;
    if (pages.length > 64 || pages.reduce((n, p) => n + p.text.length, 0) > 500_000) return result("limit");
    const graph = build(pages);
    let entity = plan.start;
    let missing: Need | undefined;
    for (const relation of plan.steps) {
      const matches = graph.get(relation + ":" + key(entity)) ?? [];
      const edges = matches.filter((e) => !e.denied);
      if (!edges.length) {
        missing = { entity, relation };
        break;
      }
      const conflict = edges.find((e) => key(e.value) !== key(edges[0].value));
      if (conflict) return result("ambiguous", { entity, relation }, [edges[0], conflict]);
      const denial = matches.find((e) => e.denied && key(e.value) === key(edges[0].value));
      if (denial) return result("conflicting", { entity, relation }, [edges[0], denial]);
      // Traversing a link and its inverse does not prove uniqueness.
      if (
        path.some(
          (e) => e.source === edges[0].source && e.digest === edges[0].digest && e.quote === edges[0].quote,
        )
      )
        return result("circular", { entity, relation });
      path.push(edges[0]);
      entity = edges[0].value;
    }
    if (!missing) return result("derived");
    const id = missing.relation + ":" + key(missing.entity);
    if (!options.retrieve || lookups >= budget || attempted.has(id)) return result("missing", missing);
    attempted.add(id);
    lookups++;
    try {
      const prior = path.map(({ entity, relation }) => ({ entity, relation }));
      const extra = await options.retrieve(missing, prior);
      if (extra.length > 64) return result("limit", missing);
      pages = [...new Set([...pages, ...extra])];
    } catch {
      return result("unavailable", missing);
    }
  }
}
