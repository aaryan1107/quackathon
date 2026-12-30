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
