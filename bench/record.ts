import { urls } from "./public.js";
import { cachedCall, liveCallCount } from "../server/cache.js";
if (process.env.QUACK_CACHE_MODE === "refresh") throw Error("Use cache-first mode");
process.env.QUACK_MAX_LIVE_CALLS = "1";
for (const url of urls.filter((u) => u.includes("arxiv"))) {
  try {
    const r = await cachedCall("firecrawl:post:/scrape", {
      body: { url, formats: ["rawHtml", "markdown"], onlyMainContent: false },
    });
    console.log(url, r.cached ? "cached" : "live", r.networkMs);
  } catch {
    console.log(url, "failed");
  }
}
console.log("attempts", liveCallCount());
