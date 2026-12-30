const PRODUCK_BASE = "https://agentic.tryproduck.com/api/v1";

export interface ProduckPayload {
  body?: Record<string, unknown>;
  query?: Record<string, string | number | boolean>;
  path_params?: Record<string, string>;
}

function getApiKey(): string {
  const key = process.env.PRODUCK_API_KEY?.trim();
  if (!key) {
    throw new Error("PRODUCK_API_KEY is not set in .env");
  }
  return key;
}

export async function callProduck<T = unknown>(routeId: string, payload: ProduckPayload): Promise<T> {
  const key = getApiKey();
  const discovery = routeId === "produck:search";
  const res = await fetch(`${PRODUCK_BASE}/${discovery ? "search" : "call"}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      discovery
        ? payload.body
        : {
            route_id: routeId,
            ...payload,
          },
    ),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    throw new Error(`Produck ${routeId} failed (${res.status})`);
  }

  const text = await res.text();
  if (text.includes(key)) throw Error("Rejected credential echo");
  return JSON.parse(text) as T;
}

export async function checkProduckHealth(): Promise<{ ok: boolean; servicesCount?: number; error?: string }> {
  try {
    const key = getApiKey();
    const res = await fetch(`${PRODUCK_BASE}/services`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const list = Array.isArray(data) ? data : data.services || [];
    return { ok: true, servicesCount: list.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function extractProduckBody<T = Record<string, unknown>>(raw: unknown): T {
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (obj.body && typeof obj.body === "object") return obj.body as T;
    if (obj.data && typeof obj.data === "object") return obj.data as T;
  }
  return raw as T;
}

// The router can cut JSON off in rawHtml. Accept only a complete preceding
// Markdown string and metadata object. Never repair a partial quotation.
export function scrapeBody(raw: unknown) {
  const envelope = raw as { body_truncated?: boolean; body?: unknown };
  if (envelope?.body_truncated) {
    if (typeof envelope.body !== "string") throw Error("Missing scrape");
    const end = envelope.body.indexOf(',"rawHtml":');
    if (end < 0) throw Error("Incomplete scrape");
    const data = JSON.parse(envelope.body.slice(0, end) + "}}").data;
    if (typeof data.markdown !== "string" || !data.metadata) throw Error("Incomplete Markdown");
    return { ...data, truncated: true };
  }
  const result = extractProduckBody<any>(raw);
  return result?.data ?? result;
}
