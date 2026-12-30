// Every Produck response goes through here and lands on disk, keyed by route + payload.
// live:    use the cache, call Produck only on a miss
// refresh: ignore what is cached, call Produck, overwrite the entry (the cold run). Once per request per
//          process, so inspect() then open() on one page is still one call
// replay:  cache only. A miss is an error, so a replay can never spend a credit.
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { callProduck, type ProduckPayload } from "./produck.js";

export type CacheMode = "live" | "refresh" | "replay";

interface Entry {
  route: string;
  payload: ProduckPayload;
  fetchedAt: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
  response?: unknown;
}

export interface CachedCall {
  response: unknown;
  fetchedAt: string;
  /** How long the original network call took. */
  networkMs: number;
  cached: boolean;
}

export const cacheDir = () => process.env.QUACK_CACHE_DIR || path.resolve(".cache/produck");

export function cacheMode(): CacheMode {
  const mode = process.env.QUACK_CACHE_MODE;
  return mode === "refresh" || mode === "replay" ? mode : "live";
}

/** JSON with sorted keys, so {a,b} and {b,a} are the same request. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function cacheKey(route: string, payload: ProduckPayload): string {
  return createHash("sha256")
    .update(`${route}\n${canonical(payload)}`)
    .digest("hex");
}

/** Produck can answer HTTP 200 while the provider behind it failed. */
export function upstreamError(response: unknown): string | null {
  if (!response || typeof response !== "object") return "empty response";
  const r = response as Record<string, any>;
  const status = Number(r.status ?? r.body?.statusCode);
  const failed = status >= 400 || r.ok === false || r.success === false || r.body?.success === false;
  if (!failed) return null;
  const detail = r.error ?? r.body?.error ?? r.body?.message ?? "provider error";
  return `${Number.isFinite(status) ? `${status} ` : ""}${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(
    0,
    200,
  );
}

let liveCalls = 0;
export const liveCallCount = () => liveCalls;
const refreshed = new Set<string>();
const inFlight = new Map<string, Promise<CachedCall>>();

/** A plain GET, recorded like any other call. It does not go through Produck and costs no credits. */
export const DIRECT = "http:get";

async function fetchDirect(url: string): Promise<unknown> {
  const target = new URL(url);
  if (
    target.protocol !== "https:" ||
    target.port ||
    ![
      "expressjs.com",
      "docs.github.com",
      "developers.cloudflare.com",
      "en.wikipedia.org",
      "danluu.com",
      "brandur.org",
    ].includes(target.hostname)
  )
    throw Error("Direct fallback unavailable for this host");
  const res = await fetch(url, {
    redirect: "error",
    headers: { "User-Agent": "QuackLens/1.0", Accept: "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(8000),
  });
  if (!/html/.test(res.headers.get("content-type") ?? "")) throw new Error("not an HTML page");
  return { status: res.status, body: { html: await res.text() } };
}

type Transport = (route: string, payload: ProduckPayload) => Promise<unknown>;
const network: Transport = (route, payload) =>
  route === DIRECT ? fetchDirect(String(payload.query?.url)) : callProduck(route, payload);
let transport = network;
/** Tests swap the network out here. */
export const setTransport = (t: Transport | null) => void (transport = t ?? network);

async function readEntry(file: string): Promise<Entry | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Entry;
  } catch {
    return null;
  }
}

async function writeEntry(file: string, entry: Entry): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, JSON.stringify(entry));
  await rename(tmp, file);
}

async function run(route: string, payload: ProduckPayload, file: string): Promise<CachedCall> {
  const mode = cacheMode();
  if (mode !== "refresh" || refreshed.has(file)) {
    const hit = await readEntry(file);
    if (
      hit?.ok &&
      (mode === "replay" || route !== "supadata:get:/transcript/{jobId}" || (hit.response as any)?.body?.content)
    )
      return { response: hit.response, fetchedAt: hit.fetchedAt, networkMs: hit.latencyMs, cached: true };
    if (mode === "replay") {
      throw new Error(
        hit
          ? `${route} failed when recorded: ${hit.error}`
          : `${route} is not in the cache (replay mode makes no live calls)`,
      );
    }
  }

  if (route !== DIRECT) {
    const cap = Number(process.env.QUACK_MAX_LIVE_CALLS ?? 12);
    if (!Number.isSafeInteger(cap) || liveCalls >= cap)
      throw new Error(`live call cap of ${cap} reached; ${route} not called`);
    liveCalls += 1;
  }

  refreshed.add(file);
  const started = Date.now();
  const entry: Entry = { route, payload, fetchedAt: new Date().toISOString(), latencyMs: 0, ok: false };
  try {
    entry.response = await transport(route, payload);
    const failure = upstreamError(entry.response);
    entry.ok = !failure;
    if (failure) entry.error = failure;
  } catch (err) {
    entry.error = err instanceof Error ? err.message : String(err);
  }
  entry.latencyMs = Date.now() - started;

  // A failure is recorded so a replay reproduces it, but never replaces a good entry.
  if (entry.ok || !(await readEntry(file))?.ok) await writeEntry(file, entry);
  await appendFile(
    path.join(cacheDir(), "ledger.jsonl"),
    `${JSON.stringify({ at: entry.fetchedAt, route, ok: entry.ok, ms: entry.latencyMs })}\n`,
  );
  if (!entry.ok) throw new Error(`${route} failed: ${entry.error}`);
  return { response: entry.response, fetchedAt: entry.fetchedAt, networkMs: entry.latencyMs, cached: false };
}

export function cachedCall(route: string, payload: ProduckPayload): Promise<CachedCall> {
  const key = cacheKey(route, payload);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const job = run(route, payload, path.join(cacheDir(), `${key}.json`)).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}
