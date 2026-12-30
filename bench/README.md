# Reproduce the local retrieval checks

Run from the repository root after `npm ci`. Use Node 24.

1. `node --import tsx bench/html.ts` snapshots seven fixed public HTML controls into the ignored cache. This bypasses Produck for benchmark controls only.
2. `node --env-file=.env --import tsx bench/record.ts` fills the missing PDF through Produck. It makes at most one provider call. Set QUACK_CACHE_DIR consistently if reusing another worktree's Produck recordings.
3. `npm run bench` uses no network. It creates a temporary empty response cache, loads saved inputs into it, repeats in replay mode and writes bench/results.json. Missing inputs count as failures. The UI button writes .cache/results.json separately.

The two passes measure local retrieval in one Node process. They share runtime warmup. The inspect percentiles include successful inspections and omit failures. Median reads use the first ranked slice for the fixed API rate limit query on each readable page. Token counts use gpt-tokenizer on slice text, excluding JSON metadata. The long reference, dates used in version ranking, provider search candidates and ten planted pages are synthetic. The edited reference is an additional revision. A publication date cannot be inferred from snapshot time.

Firecrawl initially truncated seven of eight envelopes and the original Brandur URL returned a 404. The final run uses the seven HTML controls including a replacement Brandur article and the complete Markdown field of the recorded PDF. Raw pages and provider responses stay off Git. Fresh recordings can change. Coverage means a nonempty outline, not fidelity to every page element. The Express pair tests declared version ordering only. The provenance check covers an exact match and a negative case. Query-term matches do not prove entailment.

This does not measure an independent agent, saved Produck workflow reuse, browser speedup or authenticated reads. No login cookies are used. The watch endpoint compares two supplied snapshot URLs. It does not subscribe to changes.

## Browser control

With Playwright and Chromium available, run `node --import tsx bench/browser.ts`. Optional PLAYWRIGHT_MODULE and CHROMIUM_PATH select an existing installation. Both paths parse the same local HTML using the same slicer. The browser path serializes the DOM first. Seven URLs run once for warm-up and three measured times each, alternating path order. Browser launch, remote resources and page JavaScript are excluded. This comparison cannot predict live-site latency.
