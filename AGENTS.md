# Quackathon — Shared Agent Handoff (`AGENTS.md`)

**Timestamp:** `2026-12-30T20:17:11+05:30` (IST)  
**Repository:** https://github.com/aaryan1107/quackathon (`main`)  
**Local Path:** `/Users/AaryanKansal1/Desktop/Projects/quackathon`  
**Build Ends:** `2026-12-31T19:30:00+05:30` (Dec 31, 7:30 PM IST)  

---

## 1. Hackathon Theme & Judging Criteria

- **Drawn Theme:** **Build a search engine for agents** — hand an agent the right piece of the right page, fast.
- **Benchmark Interface (3 calls):**
  - `find(query, role, freshness)` → Ranked links with date, trust score, and why it fits.
  - `inspect(url, query)` → Compact page outline + warnings (`prompt_injection`, `login_wall`, `blank_shell`, `video_unextracted`), without dumping the full page.
  - `open(url, slice_id)` → Only the requested section, structured table, or video/Reel transcript slice, with verbatim backing sentences.
- **Custom Angle:** Video / Instagram Reel / embedded media context extraction so agents don't go blind when a page or URL contains a video.
- **What Wins (from Quackathon slides):**
  - **Real multi API execution**
  - **Creative dynamic discovery**
  - **Live working demo**

---

## 2. What Is Already Built & Verified

### Stack
- **Backend:** TypeScript + Express (`server/index.ts`, port `3001`), run via `tsx watch --env-file=.env server/index.ts`
- **Frontend:** Vite + React + Tailwind CSS + Lucide icons (`src/App.tsx`, port `5173`, proxies `/api` → `:3001`)
- **Parsing:** `cheerio` for fast-path HTML slicing, table extraction, hidden-DOM prompt-injection stripping, and video/embed detection.

### Key Files
- `server/produck.ts` — Thin Produck API client (`https://agentic.tryproduck.com/api/v1/call` & `/services`) using `PRODUCK_API_KEY` from `.env`.
- `server/analyzer.ts` — Token estimator, hidden-text/white-on-white prompt-injection stripper, login-wall & blank-shell detector, table-to-Markdown/JSON parser, video/Reel embed detector, section slicer, and verbatim provenance matcher (`findBackingSentences`).
- `server/engine.ts` — Implements `find`, `inspect`, and `open` with in-memory page cache:
  - `find`: Parallel `exa:post:/search` + `tavily:post:/search` with role augmentation (`general`, `engineering`, `sales`, `security`), freshness filtering, and trust scoring.
  - `inspect`: Fast HTTP fetch with `firecrawl:post:/scrape` fallback for blank JS shells.
  - `open`: Returns `sec-*`, `table-*`, or `video-*` (`supadata:get:/transcript` with `firecrawl:post:/scrape` fallback).
- `server/index.ts` — Exposes `GET /api/health`, `POST /api/find`, `POST /api/inspect`, `POST /api/open`.
- `src/App.tsx` — 3-column `find → inspect → open` Search Bench UI with preset blocker scenarios and direct URL/Reel inspector.
- `PRODUCK_HANDOFF.md` — Reference of `PRODUCK_API_KEY` endpoints, `instant`/`public` routes across 55 providers, and integration ideas.

### Verified Checks (as of `2026-12-30T20:17:11+05:30`)
- `npx tsc --noEmit` — Passed.
- `npm run build` — Passed (`vite build` succeeded).
- Live smoke test of `find`, `inspect`, `open` on `"GitHub REST API rate limits"` — Passed (`8` results, `26,428` full-page tokens sliced with verified backing sentences).
- Note: `supadata:get:/transcript` returned `composio_tool_failed` on the YouTube test URL; `open()` catches upstream errors and falls back to Firecrawl/clean error reporting.

---

## 3. Environment & Guardrails (Do Not Break)

- **Secrets:** `.env` is gitignored and holds `PRODUCK_API_KEY`. Never commit `.env` or print key values.
- **Produck Local Scope:** `~/.produck/capture-directory` is set to `/Users/AaryanKansal1/Desktop/Projects/quackathon`.
- **Run locally:**
  ```bash
  cd /Users/AaryanKansal1/Desktop/Projects/quackathon
  npm run dev
  ```
  UI: `http://localhost:5173` · API: `http://localhost:3001`

---

## 4. Next Priorities for Claude / ChatGPT

1. **Dynamic Discovery + Multi-API Role Chains** (in `server/engine.ts`):
   - Use `POST /api/v1/search` dynamically and chain `instant`/`public` Produck routes by role:
     - `engineering`: `Exa + GitHub + OSV + Hacker News`
     - `sales`: `Exa + CompanyEnrich + Finnhub + GLEIF`
     - `security`: `Exa + OSV + GitHub`
     - `general` / research: `Exa + OpenAlex + Wikipedia`
2. **Execution & Quirk-Retry Trace in UI** (`src/App.tsx`):
   - Display which Produck routes were discovered, called, and retried/fallen back on (highlighting `4xx → fix → retry` / fallback resilience).
3. **Video / Instagram Reel Extraction Polish:**
   - Test real Instagram Reel URLs & embedded-video pages; add a clean fallback/summary path when Supadata upstream fails.
4. **Live Benchmark / Demo Polish:**
   - Add a 1-click "Run All Blockers Benchmark" view showing token savings %, provenance accuracy, and latency comparison (`fast_http` vs full browser).

---

## 5. Agent Handoff Log (Append Below)

<!--
Copy this block when finishing a session:

### [YYYY-MM-DD HH:MM IST] — <Agent: Claude / ChatGPT / Codex / Antigravity>
- **Completed:**
- **Files Changed:**
- **Checks Run:**
- **Next Up / Known Issues:**
-->

### [2026-12-30 20:17 IST] — Antigravity
- **Completed:** Initialized `quackathon` repo on GitHub (`aaryan1107/quackathon`), built QuackLens (`find` / `inspect` / `open` backend + React/Tailwind UI) powered by `PRODUCK_API_KEY`, added `PRODUCK_HANDOFF.md` and `AGENTS.md`.
- **Files Changed:** `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `server/*`, `src/*`, `PRODUCK_HANDOFF.md`, `AGENTS.md`.
- **Checks Run:** `npx tsc --noEmit`, `npm run build`, live smoke test of `find` / `inspect` / `open`.
- **Next Up / Known Issues:** Add dynamic Produck discovery + multi-API role chains (`GitHub`, `OSV`, `OpenAlex`, `CompanyEnrich`, `Finnhub`, `GLEIF`) and live execution trace in the UI; verify Instagram Reel extraction on live URLs.

### [2026-12-30 20:25 IST] — Claude (cloud chat), handing over to Claude Code
Branch: `claude/slice-engine`. Spec: the slice-engine brief Aaryan pastes with this, plus the two Notion pages it names.

**Coded and unit-tested (no network, no credits):**
- `server/cache.ts`: disk cache keyed by route + payload (`.cache/produck/`, gitignored). Modes via `QUACK_CACHE_MODE`: `live`, `refresh` (cold run), `replay` (a miss is an error). `QUACK_MAX_LIVE_CALLS` caps spend. Live calls are logged to `ledger.jsonl`.
- `server/sanitize.ts`: hidden-text stripper with counts per technique.
- `tests/core.test.ts`: 10 passing. Run `node --import tsx --test tests/*.test.ts`.

**Not wired in yet:** `server/engine.ts` still uses the old analyzer and calls Produck directly, uncached. Every `find()` through the running app spends credits until this is changed.

**Problems in the old engine that the spec rules out:**
1. Slice ids are positions (`sec-0`, `table-1`). They must be a hash of the slice's own text.
2. `open()` with an unknown section id silently returns the first section. It must error and list the nearest slices.
3. Injection warnings return the stripped text in `evidence`, and the UI prints it. That hands the order back to the agent. Report counts only.
4. `findBackingSentences` calls anything over 25% word overlap "verified". Require a verbatim sentence, and return no backing when nothing qualifies.
5. `find()` sorts by trust score alone and throws away the search engines' relevance order.
6. Tokens are estimated as characters / 4. `gpt-tokenizer` is installed for real counts.
7. Pages are fetched directly first; the spec says fetch through Firecrawl.
8. Sections past 40, and text outside h1-h3/p/li/pre, are dropped.

**Next, in order:**
1. `server/slices.ts`: heading-bounded slices (h1-h6), tables whole, figures with caption, id = sha256 of the slice text. Test it in two separate processes.
2. `server/pages.ts`: `firecrawl:post:/scrape` through `cachedCall` with `formats: ["rawHtml","markdown"]`, `onlyMainContent: false`. The route schema lists `rawHtml`; the stripper needs it. PDFs use the markdown.
3. Rewrite `inspect` and `open`, then adapt `src/App.tsx` to the new response shapes.
4. Video through supadata, only once 1-3 are green. The schema takes `url`, `lang`, `text`, `chunkSize`, `mode`, and can return a `jobId` to poll.
5. `bench/`: 18 pages, six planted cases, nine checks, cold then replay.

**Suggested real pages (8, plus 10 planted files = 18), none fetched yet:** Express 5x and 4x API pages (version pair, long page), GitHub REST rate limits, Cloudflare Workers pricing, a two-column arXiv PDF, danluu.com/input-lag, a brandur.org post, Wikipedia on Moore's law (figures).

**Keep separate in the write-up:** the bench's cold vs cache replay measures cached retrieval. Produck's "reuse lift" is an agent doing the same task cold and then replaying a saved workflow. The bench number does not count as that.

### [2026-12-30 20:36 IST] — Claude Code
Branch: `claude/project-thread-3rfef9`, cut from `claude/slice-engine`. Steps 1 to 3 of the list above are done, and all eight listed problems are fixed.

- **Completed:** `server/slices.ts` (heading-bounded slices, whole tables and figures, id = sha256 of the slice text), `server/pages.ts` (fetch and parse), `server/rank.ts` (BM25 per page, verbatim backing sentences), `inspect`, `open` and `find` rewritten, `src/App.tsx` adapted.
- **Checks Run:** `npm test` (23 pass, including ids compared across two processes), `npx tsc --noEmit`, `npm run build`, the eight suggested pages, and find, inspect and open in the browser.
- **Produck cuts every provider response at 50,000 characters**, in `/call` and in `/execute`. Seven of the eight pages hit it, which loses the raw HTML. `loadPage` still calls Firecrawl first, then reads a cut-off page straight from the site (`http:get`, cached, no credits). If the site refuses, the outline carries a `partial_page` warning. The arXiv PDF is one of those.
- **API changes:** `provenance` is now `backing: string[]`, `structuredTable` is gone (tables are Markdown in `content`), video slices have `tokens: null`. A failed transcript is an error; the scraped page shell no longer stands in for one.
- **Known Issues:** Ranking is by words only: "Workers paid plan requests included per month" puts the Workflows table above the Workers one. Express 5x and 4x API pages are now short index pages (about 430 tokens), so they no longer serve as the long page or a useful version pair. The brandur.org URL tried was a 404. `freshness` searches use today's date, so a replay after midnight UTC misses the cache.
- **Overlap:** Codex is on `codex/quacklens-compat` with its own `server/slices.ts` and the benchmark. The two engines need to become one before the bench numbers are quoted.

### Codex integration after CC 4806150

Use codex/quacklens-integrated. It includes codex/quacklens-compat and codex/quacklens-bench, plus the CC slice engine merged at d2526f9. Main and CC's checkout were left alone. The older 1404958 branch is a source of selected changes only. Do not apply it wholesale.

- Checks on the combined tree included 29 tests, TypeScript, production build, six API failure cases and Chromium replay at 1440 and 390 pixels. See bench/results.json and bench/browser-results.json for measurements and bench/README.md for scope.
- For this nested worktree use QUACK_CACHE_DIR="$PWD/../../.cache/produck" from its root. Demo with QUACK_CACHE_MODE=replay. No key is needed in replay. Public HTML controls live under the worktree's ignored .cache/public.
- Live Exa and Tavily returned eight combined results. Supadata returned 502 and its job route required a connection. The video fallback recovered the page heading only. Successful transcript, job and Reel cases were tested with simulated inputs. Optional specialist execution was tested with mocks. Authenticated reading, full live role chains and a saved Produck workflow replay remain unverified.
- Produck reported untrusted Codex hooks. Verify capture in the portal before claiming workflow reuse. Never treat disk replay as agent reuse.
