// Explicit public controls only. Never fetch caller-provided URLs here.
import { urls } from "./public.js";
import { mkdir, writeFile, access } from "node:fs/promises";
import { hash } from "../server/slices.js";
await mkdir(".cache/public", { recursive: true });
for (const url of [
  ...urls.filter((u) => !u.includes("arxiv") && !u.includes("brandur")),
  "https://brandur.org/http-transactions",
]) {
  const dest = ".cache/public/" + hash(url) + ".json";
  if (
    await access(dest).then(
      () => true,
      () => false,
    )
  )
    continue;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok || !res.headers.get("content-type")?.includes("text/html")) throw Error();
    const rawHtml = await res.text();
    await writeFile(dest, JSON.stringify({ url, rawHtml, fetchedAt: new Date().toISOString() }));
    console.log(url, rawHtml.length);
  } catch {
    console.log(url, "failed");
  }
}
