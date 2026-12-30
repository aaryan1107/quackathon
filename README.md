# QuackLens

Search for a source, inspect its outline, then open one section, table, figure or video. The local stack uses React, Vite, Express, TypeScript, Cheerio and gpt-tokenizer.

## Start

Use Node 24 and `npm ci`. For live calls, configure PRODUCK_API_KEY in a private, ignored .env and run `npm run dev`. The Vite UI proxies to the loopback API on port 3001. In another checkout with existing recordings, run the following without a key.

```sh
QUACK_CACHE_MODE=replay node --import tsx server/index.ts
# In another terminal
npm run dev:client
```

Set QUACK_CACHE_DIR to the existing Produck cache in both terminals if needed. The default is .cache/produck. Replay never calls a provider, including on a miss. QUACK_AS_OF can pin a UTC date for freshness queries. The default live cap is 12 router attempts per API process. QUACK_MAX_LIVE_CALLS=0 denies router misses. Restarts reset the counter. Direct HTML fallback has no Produck charge and is limited to the public controls in server/cache.ts. Keep raw recordings, logs and credentials out of commits.

## Try it

- Search for GitHub REST API rate limits. The trace shows which search sources ran or came from disk. The optional discovery checkbox adds at most one catalog search and one specialist request. GitHub, GLEIF, OSV and OpenAlex are matched to engineering, sales, security and general searches. The catalog must list the expected route and usable inputs. For OSV, enter a package such as `npm:express@4.17.1`. Leave discovery off for a fixed-cost baseline.
- Use the GitHub rate limit page preset to open the recorded page directly. Select a heading to see the slice and verbatim matches. A match means the query terms occur in the sentence and its context. It cannot establish truth. Trust is a heuristic based on domain, URL, source date, role and listicle patterns, combined with reciprocal rank fusion.
- The video preset requests a transcript when opened. A failed provider can yield a separately labelled page title or metadata. This is never transcript evidence. Job polling requires an available route. Login walls are detected without sending session cookies.
- Run local benchmark uses frozen controls and simulated search. See [measurement details](bench/README.md). Raw snapshots are excluded from Git and must be recorded before all checks can pass.

## API

Send JSON by POST. The UI and server share TypeScript types.

| Endpoint | Input | Result |
| --- | --- | --- |
| /api/find | query, optional role, freshness, discover | Ranked links with source trace |
| /api/inspect | url, optional query | Up to 20 ranked text slices plus media, counts and warnings |
| /api/open | url, slice_id, optional query | Persisted slice or requested media and backing text |
| /api/watch | before, after | Diff between two snapshot URLs |
| /api/benchmark | {} | Local cold and replay report |

Run `npm test`, `npx tsc --noEmit`, `npm run build` and `npm run bench`. The app is a local demo. No hosted authentication or private-page reading is configured.
