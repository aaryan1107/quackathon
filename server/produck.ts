const PRODUCK_BASE = "https://agentic.tryproduck.com/api/v1";

export interface ProduckPayload {
  body?: Record<string, unknown>;
  query?: Record<string, string | number | boolean>;
  path_params?: Record<string, string>;
}

export type CallKind =
  | "quota" | "outage" | "failed"
  // Refused here, before anything was sent.
  | "call_budget" | "deadline" | "unpriced_call" | "process_cap" | "replay_miss" | "private_address" | "hidden_service" | "private_link" | "provider_quota" | "produck_unavailable";

/**
 * Who failed decides what can still be tried. "router" is Produck itself, so every route through it is
 * affected. "provider" is one service behind it. "site" is the page's own server. "local" was never sent.
 */
export class CallError extends Error {
  constructor(
    readonly scope: "router" | "provider" | "site" | "local",
    readonly kind: CallKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The key, unless it is still the text from the example file. */
export function produckKey(): string | undefined {
  const key = process.env.PRODUCK_API_KEY?.trim();
  return key && !/^your_/i.test(key) ? key : undefined;
}

function getApiKey(): string {
  const key = produckKey();
  if (!key) {
    throw new CallError("router", "outage", "PRODUCK_API_KEY is not set in .env");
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
  }).catch((err: Error) => {
    if (err.name === "TimeoutError") throw new CallError("provider", "failed", `Produck ${routeId} timed out`);
    throw new CallError("router", "outage", "Produck is unreachable");
  });

  if (!res.ok) {
    const message = `Produck ${routeId} failed (${res.status})`;
    if ([402, 429].includes(res.status)) throw new CallError("router", "quota", message, res.status);
    if ([401, 403].includes(res.status) || res.status >= 500) throw new CallError("router", "outage", message, res.status);
    throw new CallError("provider", "failed", message, res.status);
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

/** A long transcript is cut off too. Its complete segments are kept, and the one that was cut is dropped. */
export function transcriptBody(raw: unknown): Record<string, any> & { truncated?: true } {
  const envelope = raw as { body_truncated?: boolean; body?: unknown };
  if (!envelope?.body_truncated || typeof envelope.body !== "string") return extractProduckBody<any>(raw) ?? {};
  const start = envelope.body.indexOf('"content":[');
  const end = envelope.body.lastIndexOf("},{");
  if (start < 0 || end < start) return {};
  try {
    return { content: JSON.parse(`${envelope.body.slice(start + 10, end)}}]`), truncated: true };
  } catch {
    return {};
  }
}
