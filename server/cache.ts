// Every Produck response goes through here and lands on disk, keyed by route + payload.
// live:    use the cache, call Produck only on a miss
// refresh: ignore what is cached, call Produck, overwrite the entry (the cold run). Once per request per
//          process, so inspect() then open() on one page is still one call
// replay:  cache only. A miss is an error, so a replay can never spend a credit.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchDirect, requirePublic } from "./direct.js";
import { isHiddenService } from "./guard.js";
import { CallError, callProduck, type ProduckPayload } from "./produck.js";
import { callProduckApp, isAppRoute } from "./produck-apps.js";

export { CallError };

export type CacheMode = "live" | "refresh" | "replay";

interface Entry {
  route: string;
  payload: ProduckPayload;
  fetchedAt: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
  scope?: CallError["scope"];
  kind?: CallError["kind"];
  status?: number;
  response?: unknown;
}

/** What a research task needs to know about the calls made on its behalf. */
export interface CallMeter {
  /** Recordings are kept per project, so one project cannot see what another fetched. */
  namespace: string;
  maxAgeMs: number;
  /** Throws a local CallError when the call may not be made. Returns how to report its outcome. */
  take(route: string, payload: ProduckPayload): (error: CallError | null, ms: number) => void;
  cacheHit(route: string, payload: ProduckPayload): void;
  remainingMs(): number;
}
const meters = new AsyncLocalStorage<CallMeter>();
export const withMeter = <T>(meter: CallMeter, work: () => Promise<T>) => meters.run(meter, work);
export const projectDir = (namespace: string) => path.join(cacheDir(), "projects", namespace);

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
/** Protects credits from a runaway loop. Counts Produck calls since the server started, not plain page reads. */
export const liveCallLimit = () => Number(process.env.QUACK_MAX_LIVE_CALLS || 100);
const refreshed = new Set<string>();
const inFlight = new Map<string, Promise<CachedCall>>();

/** A plain GET, recorded like any other call. It does not go through Produck and costs no credits. */
export const DIRECT = "http:get";

const SECRET = /key|token|secret|sig|auth|pass|session|credential/i;
/** For anything we write down: an address can carry a credential in its query. */
export function redactUrl(url: string): string {
  const u = URL.parse(url);
  if (!u) return "invalid address";
  let changed = false;
  for (const name of [...u.searchParams.keys()])
    if (SECRET.test(name)) {
      u.searchParams.set(name, "REDACTED");
      changed = true;
    }
  return changed ? u.href : url;
}

/** The page a call would have someone fetch, if any. */
const targetOf = (payload: ProduckPayload) => {
  const url = payload.body?.url ?? payload.query?.url;
  return typeof url === "string" ? url : null;
};
/** A signed link or a login in an address is for the reader, not for a third party. */
const carriesSecret = (url: string) => redactUrl(url) !== url || !!URL.parse(url)?.username || !!URL.parse(url)?.password;

type Transport = (route: string, payload: ProduckPayload) => Promise<unknown>;
const network: Transport = async (route, payload) => {
  // A picture, a recording or a PDF is fetched the same way, and read on this machine.
  if (route === DIRECT && payload.query?.as) return (await import("./media.js")).fetchMedia(String(payload.query.url));
  if (route === DIRECT) return fetchDirect(String(payload.query?.url));
  const target = targetOf(payload);
  if (target) await requirePublic(target);
  return isAppRoute(route) ? callProduckApp(route, payload) : callProduck(route, payload);
};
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

/** Errors keep their class through the disk, so a replay takes the same recovery path. */
function toCallError(route: string, err: unknown): CallError {
  if (err instanceof CallError) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (route === DIRECT) return new CallError("site", "failed", message);
  return new CallError("provider", /\b(429|402)\b/.test(message) ? "quota" : "failed", message);
}

async function run(route: string, payload: ProduckPayload, dir: string, name: string, maxAgeMs: number): Promise<CachedCall> {
  const mode = cacheMode();
  const meter = meters.getStore();
  const file = path.join(dir, name);
  if (mode !== "refresh" || refreshed.has(file)) {
    // A replay may fall back on the shared recordings. A live project only ever sees its own.
    const hit = (await readEntry(file)) ?? (mode === "replay" ? await readEntry(path.join(cacheDir(), name)) : null);
    const expired = mode !== "replay" && Date.now() - Date.parse(hit?.fetchedAt ?? "") >= Math.min(maxAgeMs, meter?.maxAgeMs ?? Infinity);
    if (
      hit?.ok &&
      !expired &&
      (mode === "replay" || route !== "supadata:get:/transcript/{jobId}" || (hit.response as any)?.body?.content)
    ) {
      meter?.cacheHit(route, payload);
      return { response: hit.response, fetchedAt: hit.fetchedAt, networkMs: hit.latencyMs, cached: true };
    }
    if (mode === "replay") {
      if (!hit) throw new CallError("local", "replay_miss", `${route} is not in the cache (replay mode makes no live calls)`);
      throw new CallError(hit.scope ?? "provider", hit.kind ?? "failed", `${route} failed when recorded: ${hit.error}`, hit.status);
    }
  }

  const target = route === DIRECT ? null : targetOf(payload);
  if (target && carriesSecret(target)) throw new CallError("local", "private_link", "This address carries a key, so it is not sent to a provider");
  const settle = meter?.take(route, payload);
  if (route !== DIRECT) {
    const cap = liveCallLimit();
    if (!Number.isSafeInteger(cap) || liveCalls >= cap) {
      const capped = new CallError("local", "process_cap", `live call cap of ${cap} reached; ${route} not called. Restart the server or raise QUACK_MAX_LIVE_CALLS`);
      settle?.(capped, 0);
      throw capped;
    }
    liveCalls += 1;
  }

  refreshed.add(file);
  const started = Date.now();
  const entry: Entry = { route, payload, fetchedAt: new Date().toISOString(), latencyMs: 0, ok: false };
  let failure: CallError | null = null;
  try {
    entry.response = await transport(route, payload);
    const upstream = upstreamError(entry.response);
    if (upstream) {
      const status = Number((entry.response as any)?.status ?? (entry.response as any)?.body?.statusCode) || undefined;
      failure = new CallError(
        route === DIRECT ? "site" : "provider",
        status === 429 || status === 402 ? "quota" : "failed",
        upstream,
        status,
      );
    }
  } catch (err) {
    failure = toCallError(route, err);
  }
  entry.ok = !failure;
  if (failure) Object.assign(entry, { error: failure.message, scope: failure.scope, kind: failure.kind, status: failure.status });
  entry.latencyMs = Date.now() - started;
  settle?.(failure, entry.latencyMs);

  // A failure is recorded so a replay reproduces it, but never replaces a good entry.
  if (entry.ok || !(await readEntry(file))?.ok) await writeEntry(file, entry);
  await appendFile(
    path.join(cacheDir(), "ledger.jsonl"),
    `${JSON.stringify({ at: entry.fetchedAt, route, ok: entry.ok, ms: entry.latencyMs })}\n`,
  );
  if (failure) throw new CallError(failure.scope, failure.kind, `${route} failed: ${failure.message}`, failure.status);
  return { response: entry.response, fetchedAt: entry.fetchedAt, networkMs: entry.latencyMs, cached: false };
}

/** A search answers in a few seconds or not at all. Waiting to the end would leave no time to ask the other provider. */
const IS_SEARCH = /^(?:exa|tavily):/;
const patience = (route: string, left: number) => (IS_SEARCH.test(route) ? Math.max(8000, left * 0.4) : Infinity);

/** maxAgeMs shortens how long a recording is reused, for replies that change by the minute. */
export function cachedCall(route: string, payload: ProduckPayload, maxAgeMs = Infinity): Promise<CachedCall> {
  // Every page read passes here, one redirect at a time, before the cache or the network is asked.
  const target = targetOf(payload);
  if (target && isHiddenService(target)) return Promise.reject(new CallError("local", "hidden_service", "Dark web addresses are not opened"));
  const meter = meters.getStore();
  const dir = meter ? path.join(projectDir(meter.namespace), "calls") : cacheDir();
  const name = `${cacheKey(route, payload)}.json`;
  const key = path.join(dir, name);
  let job = inFlight.get(key);
  if (job && meter)
    // Another task is already making this call. Its answer is shared, but its budget is not.
    job = job.then(
      (call) => {
        meter.cacheHit(route, payload);
        return { ...call, cached: true };
      },
      (err) => {
        if (err instanceof CallError && err.scope === "local") return cachedCall(route, payload, maxAgeMs);
        throw err;
      },
    );
  if (!job) {
    job = run(route, payload, dir, name, maxAgeMs).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  if (!meter) return job;
  // Past the deadline the task stops waiting. The call was already paid for, so it still lands on disk.
  let timer: NodeJS.Timeout;
  const deadline = new Promise<never>((_, reject) => {
    const left = Math.max(0, meter.remainingMs());
    const wait = patience(route, left);
    timer = setTimeout(
      () => reject(wait < left ? new CallError("provider", "failed", `${route} did not answer in time`) : new CallError("local", "deadline", "task deadline reached")),
      Math.min(left, wait),
    );
  });
  return Promise.race([job, deadline]).finally(() => clearTimeout(timer));
}
