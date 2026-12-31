import { cachedCall } from "./cache.js";
import type { AgentRole, FindSource } from "./engine.js";
import { extractProduckBody, type ProduckPayload } from "./produck.js";

const profiles = {
  engineering: ["github", "search repositories", "github:get:/search/repositories"],
  sales: ["gleif", "search legal entities", "gleif:get:/lei-records"],
  security: ["osv", "query vulnerabilities", "osv:post:/v1/query"],
  general: ["openalex", "search works", "openalex:get:/works"],
} as const;
export type Specialist = (typeof profiles)[AgentRole][0];

interface Card {
  requiredParams?: { name: string; in?: string }[];
  requestBody?: { required?: unknown };
}
/** Every input the route demands must be in the payload, in the place the route reads it from. */
function canFill(card: Card | undefined, payload: ProduckPayload): boolean {
  const places: Record<string, object> = {
    query: payload.query ?? {},
    path: payload.path_params ?? {},
    body: payload.body ?? {},
  };
  const fields = card?.requestBody?.required;
  return (
    (card?.requiredParams ?? []).every((p) => Object.hasOwn(places[p.in ?? "query"] ?? {}, p.name)) &&
    (!Array.isArray(fields) || fields.every((name) => Object.hasOwn(places.body, name)))
  );
}

export async function discover(role: AgentRole, text: string, trace: FindSource[], onError?: (err: unknown) => void) {
  const [engine, query, route] = profiles[role];
  const step: FindSource = { route: "discovery:" + engine, ok: false, cached: false, networkMs: 0, results: 0 };
  trace.push(step);
  let payload: ProduckPayload;
  if (engine === "osv") {
    const match = text.match(/^(npm|PyPI|Go|crates.io):([^\s]+)@([\w.-]+)$/);
    if (!match) {
      step.error = "Specify ecosystem:package@version";
      return;
    }
    payload = { body: { package: { ecosystem: match[1], name: match[2] }, version: match[3] } };
  } else if (engine === "github") payload = { query: { q: text, per_page: 3 } };
  else if (engine === "gleif") payload = { query: { "filter[fulltext]": text, "page[size]": 3 } };
  else payload = { query: { search: text, "per-page": 3 } };
  try {
    const found = await cachedCall("produck:search", { body: { provider: engine, query } });
    step.cached = found.cached;
    step.networkMs = found.networkMs;
    const { candidates } = found.response as {
      candidates: { routeId: string; auth_status: string; card?: Card }[];
    };
    step.offered = candidates.map((c) => c.routeId).slice(0, 10);
    const candidate = candidates.find((c) => c.routeId === route);
    if (
      !candidate ||
      !["public", "instant"].includes(candidate.auth_status) ||
      !canFill(candidate.card, payload)
    ) {
      step.error = "Skipped unavailable route";
      return;
    }
    step.ok = true;
    step.results = 1;
    return { engine, route, payload };
  } catch (err) {
    onError?.(err);
    step.error = "Discovery unavailable";
  }
}

export function specialistHits(engine: Specialist, response: unknown) {
  const data = extractProduckBody<any>(response);
  if (engine === "github")
    return (
      data.items?.map((v: any) => ({ url: v.html_url, title: v.full_name, publishedDate: v.updated_at })) ?? []
    );
  if (engine === "osv")
    return (
      data.vulns?.map((v: any) => ({
        url: "https://osv.dev/vulnerability/" + encodeURIComponent(v.id),
        title: v.summary || v.id,
        publishedDate: v.published,
      })) ?? []
    );
  if (engine === "gleif")
    return (
      data.data?.map((v: any) => ({
        url: "https://search.gleif.org/#/record/" + encodeURIComponent(v.id),
        title: v.attributes?.entity?.legalName?.name,
      })) ?? []
    );
  return (
    data.results?.map((v: any) => ({
      url: v.doi || v.id,
      title: v.display_name,
      publishedDate: v.publication_date,
    })) ?? []
  );
}
