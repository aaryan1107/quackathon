// Compare identical local documents. Browser startup and external resources
// are excluded. Both paths run the same parser and return slice IDs.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { parsePage } from "../server/pages.js";
import { hash } from "../server/slices.js";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const manifest = JSON.parse(await readFile("bench/results.json", "utf8")).cold.manifest;
const docs = await Promise.all(
  manifest
    .filter((row: any) => row.source === "public HTML")
    .map(async ({ url }: any) => JSON.parse(await readFile(".cache/public/" + hash(url) + ".json", "utf8"))),
);
if (!docs.length) throw Error("Record public HTML controls first");
const server = createServer((req, res) => {
  const doc = docs[Number(req.url?.slice(1))];
  res.writeHead(doc ? 200 : 404, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  });
  res.end(doc?.rawHtml);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + (server.address() as { port: number }).port;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const tab = await browser.newPage({ javaScriptEnabled: false });
  await tab.route("**/*", (route: any) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  const rows = [];
  for (let round = 0; round < 4; round++)
    for (const [i, doc] of docs.entries()) {
      const url = origin + "/" + i;
      async function measure(browserPath: boolean) {
        const start = performance.now();
        const html = browserPath ? (await tab.goto(url), await tab.content()) : await (await fetch(url)).text();
        const ids = parsePage({ url: doc.url, html }).slices.map((s) => s.id);
        return { ms: +(performance.now() - start).toFixed(2), digest: hash(JSON.stringify(ids)) };
      }
      const a = await measure(round % 2 === 0),
        b = await measure(round % 2 !== 0);
      const [http, chromium] = round % 2 === 0 ? [b, a] : [a, b];
      if (round)
        rows.push({
          url: doc.url,
          round,
          http: http.ms,
          chromium: chromium.ms,
          identical: http.digest === chromium.digest,
        });
    }
  const median = (key: "http" | "chromium") =>
    rows.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const summary = {
    pairs: rows.length,
    identical: rows.filter((r) => r.identical).length,
    httpMedianMs: median("http"),
    chromiumMedianMs: median("chromium"),
  };
  console.log(summary);
  await writeFile("bench/browser-results.json", JSON.stringify({ summary, rows }, null, 2) + "\n");
} finally {
  await browser.close();
  server.close();
}
