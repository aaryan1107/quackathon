// A plain HTTPS GET of a public page. Redirects are returned, not followed, so the caller can check
// and count each hop. Private and loopback addresses are refused at connection time.
import { lookup } from "node:dns";
import { get } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { isHiddenHost, isHiddenService } from "./guard.js";
import { CallError } from "./produck.js";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const)
  PRIVATE.addSubnet(net, prefix, "ipv4");

/** Only ordinary global addresses: for IPv6 that is 2000::/3 without the ranges that embed an IPv4 address. */
const GLOBAL6 = new BlockList();
GLOBAL6.addSubnet("2000::", 3, "ipv6");
const TUNNEL6 = new BlockList();
TUNNEL6.addSubnet("2001::", 23, "ipv6");
TUNNEL6.addSubnet("2001:db8::", 32, "ipv6");
TUNNEL6.addSubnet("2002::", 16, "ipv6");
TUNNEL6.addSubnet("3fff::", 20, "ipv6");
const NAT64 = new BlockList();
NAT64.addSubnet("64:ff9b::", 96, "ipv6");
/** On an IPv6-only network a site's IPv4 address arrives inside 64:ff9b::/96. The address inside is the one that counts. */
function insideNat64(address: string): string {
  const [high, low] = ["0", "0", ...new URL(`http://[${address}]`).hostname.slice(1, -1).split("::")[1].split(":").filter(Boolean)].slice(-2).map((h) => parseInt(h, 16));
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !PRIVATE.check(address, "ipv4");
  if (isIP(address) !== 6 || address.includes("%")) return false;
  if (NAT64.check(address, "ipv6")) return !PRIVATE.check(insideNat64(address), "ipv4");
  return GLOBAL6.check(address, "ipv6") && !TUNNEL6.check(address, "ipv6");
}

/** False for names that can only mean this machine or a private network, and for hidden services and their gateways. */
export function isPublicHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (isIP(host)) return isPublicAddress(host);
  return host.includes(".") && !isHiddenHost(host) && !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/.test(host);
}

export function canReadDirectly(url: string): boolean {
  const u = URL.parse(url);
  return !!u && u.protocol === "https:" && !u.port && !u.username && !u.password && isPublicHost(u.hostname) && !isHiddenService(url);
}

/** Final: another route would only pass the address to someone else. */
const notPublic = () => new CallError("local", "private_address", "Not a public address");

/** Checked when the socket is opened, so a name cannot pass a check and then point somewhere else. */
export const publicLookup: LookupFunction = (hostname, options, done) =>
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return done(err, "", 0);
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address)))
      return done(notPublic(), "", 0);
    if ((options as { all?: boolean }).all) return (done as any)(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });

/** The same check for a page someone else will fetch for us, so a private address is never handed over. */
export async function requirePublic(url: string): Promise<void> {
  const host = URL.parse(url)?.hostname ?? "";
  if (!isPublicHost(host)) throw notPublic();
  await new Promise<void>((resolve, reject) => publicLookup(host, {}, (err) => (err ? reject(err) : resolve())));
}

/** Null when the site sends something that is not an address. */
export const redirectTarget = (location: string, from: string) => URL.parse(location, from)?.href ?? null;

const MAX_BYTES = 5_000_000;

export interface DirectResponse {
  status: number;
  location?: string;
  body: { html?: string; text?: string; type?: string; truncated?: boolean };
}

/** The character set the site names, in the header or at the top of the page. Most pages are UTF-8 and say nothing. */
export function decode(bytes: Buffer, contentType = ""): string {
  const named = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? bytes.subarray(0, 2048).toString("latin1").match(/<meta[^>]{0,200}charset=["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(named || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes); // a name nobody knows
  }
}

const BRIEF = new Set(["ECONNRESET", "EPIPE", "EAI_AGAIN", "ECONNREFUSED"]);
/** A dropped connection or an overloaded gateway often works a moment later. One more try, and only for those. */
export async function twice<T extends { status: number }>(attempt: () => Promise<T>, wait = 400, signal?: AbortSignal): Promise<T> {
  const pause = () => new Promise((done) => setTimeout(done, wait));
  let first: T;
  try {
    first = await attempt();
  } catch (err) {
    if (signal?.aborted || !BRIEF.has((err as NodeJS.ErrnoException)?.code ?? "")) throw err;
    await pause();
    return attempt();
  }
  if (signal?.aborted || ![502, 503, 504].includes(first.status)) return first;
  await pause();
  return attempt().catch(() => first);
}

export function fetchDirect(url: string, signal?: AbortSignal): Promise<DirectResponse> {
  return twice(() => fetchOnce(url, signal), 400, signal);
}

function fetchOnce(url: string, signal?: AbortSignal): Promise<DirectResponse> {
  if (!canReadDirectly(url)) return Promise.reject(new Error("Direct read is not allowed for this address"));
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        lookup: publicLookup,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25_000)]) : AbortSignal.timeout(10_000),
        headers: {
          "User-Agent": "QuackLens/1.0",
          Accept: "text/html,application/xhtml+xml,text/markdown,text/plain,application/json;q=0.8",
          "Accept-Encoding": "gzip, br",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          const location = redirectTarget(res.headers.location, url);
          return location ? resolve({ status, location, body: {} }) : reject(new Error("Broken redirect"));
        }
        if (status >= 400) {
          res.destroy();
          return resolve({ status, body: { html: "" } });
        }
        if (!/html|^text\/(plain|markdown|vtt)$|json$/.test(type) && !/\.(vtt|srt)$/i.test(new URL(url).pathname)) {
          res.destroy();
          return resolve({ status, body: { type } });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        const finish = () => {
          try {
            const raw = Buffer.concat(chunks);
            const encoding = res.headers["content-encoding"];
            const options = { maxOutputLength: MAX_BYTES * 4 };
            const plain =
              encoding === "gzip" ? gunzipSync(raw, options)
              : encoding === "br" ? brotliDecompressSync(raw, options)
              : encoding === "deflate" ? inflateSync(raw, options)
              : raw;
            const text = decode(plain, String(res.headers["content-type"] ?? ""));
            resolve({ status, body: /html/.test(type) ? { html: text, truncated } : { text, type, truncated } });
          } catch {
            reject(new Error("Unreadable response"));
          }
        };
        res.on("data", (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size > MAX_BYTES) {
            truncated = true;
            res.destroy();
            return finish();
          }
          chunks.push(chunk);
        });
        res.on("end", () => !truncated && finish());
        res.on("error", (e) => !truncated && reject(e));
      },
    );
    req.on("error", reject);
  });
}
