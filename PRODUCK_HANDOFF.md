# Produck API Key & Platform Handoff

> Grounded in live inspection of `https://agentic.tryproduck.com/quickstart`, `https://agentic.tryproduck.com/dashboard`, and live calls to `https://agentic.tryproduck.com/api/v1/services` & `/api/v1/routes/:routeId`.

## 1. What `PRODUCK_API_KEY` Does

Your `PRODUCK_API_KEY` (`pk_live_...` in `.env`, never committed) authenticates requests as `Authorization: Bearer <PRODUCK_API_KEY>` against Produck's hosted API Router and MCP server:

- **Hosted MCP (`https://agentic.tryproduck.com/mcp`)** — Streamable HTTP MCP server exposing two Code Mode tools (~1,000 tokens total):
  - `search({ code })`: Read-only async JS arrow function to discover services and inspect route schemas.
  - `execute({ code })`: Async JS arrow function to discover and call routes.
- **Direct REST API (`https://agentic.tryproduck.com/api/v1`)**:
  - `GET /api/v1/services` — List indexed services, auth modes, and route counts.
  - `GET /api/v1/routes/:routeId` — Inspect a route's schema, `authStatus`, and `learned_quirks`.
  - `POST /api/v1/search` — Rank providers (`query`) or routes (`query` + `provider`).
  - `POST /api/v1/search/code` — Read-only JS route discovery/inspection.
  - `POST /api/v1/call` — Execute a route by `route_id` (`{ route_id, body, query, path_params }`).
  - `POST /api/v1/execute` — Run JS to discover and call routes.

### Auth Tiers Observed Across the 55 Indexed Providers
1. **`instant` & `public` routes (work immediately with only `PRODUCK_API_KEY`):**
   - **Web Search & Scraping:** `exa` (`instant=1`: `exa:post:/search`), `tavily` (`instant=1`: `tavily:post:/search`), `parallel` (`instant=1`), `firecrawl` (`instant=1`: `firecrawl:post:/scrape`)
   - **Video & Social Transcripts:** `supadata` (`instant=4`, including `supadata:get:/transcript` for YouTube, TikTok, Twitter, Instagram, Facebook)
   - **Dev, Security & Research:** `github` (`public=9`), `hackernews` (`public=6`), `osv` (`public=1`), `openalex` (`public=3`), `wikipedia` (`public=3`), `hugging-face` (`public=2`), `vercel` (`public=33`)
   - **AI & Models:** `openrouter` (`public=7`), `replicate` (`public=1`)
   - **Data, Geo & Finance:** `apollo` (`instant=1`), `companyenrich` (`instant=2`), `finnhub` (`instant=3`), `twelve-data` (`instant=2`), `coingecko` (`public=3`), `defillama` (`public=3`), `frankfurter` (`public=9`), `graphhopper` (`instant=2`), `nws` (`public=4`), `open-meteo` (`public=1`), `open-meteo-geocoding` (`public=2`), `clerk` (`public=1`), `gleif` (`public=2`)
2. **`managed` / `credential_popup` routes:** Require connecting the target app in `/dashboard/connections` (159 OAuth/app integrations such as Gmail, Slack, Notion, Linear, HubSpot, Google Drive/Docs/Sheets/Calendar, Supabase) or supplying provider credentials.

### Credits & Billing (Observed on `/dashboard/usage`)
- Free tier starts with **500 free credits** (refilled once).
- **Reusing a saved workflow is free**; calling app tools, connected apps, and finding workflows uses credits.
- Pro plan: `$10 / month` for `2,000` credits/month (`$1` per additional `100` credits).

---

## 2. Copy-Paste Integration Snippets

### Hosted MCP Config
```json
{
  "mcpServers": {
    "produck": {
      "type": "http",
      "url": "https://agentic.tryproduck.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_PRODUCK_API_KEY"
      }
    }
  }
}
```

### TypeScript REST Pattern (Used in `server/produck.ts`)
```ts
const PRODUCK_BASE = "https://agentic.tryproduck.com/api/v1";

export async function callProduck(
  routeId: string,
  payload: {
    body?: Record<string, unknown>;
    query?: Record<string, string | number | boolean>;
    path_params?: Record<string, string>;
  }
) {
  const res = await fetch(`${PRODUCK_BASE}/call`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.PRODUCK_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ route_id: routeId, ...payload }),
  });
  if (!res.ok) throw new Error(`Produck ${routeId} failed (${res.status})`);
  return res.json();
}
```

---

## 3. Where It Is Incorporated Now vs. Where Else to Use It in QuackLens

### Already Active in `quackathon`
- `find(query, role, freshness)` → Calls `exa:post:/search` + `tavily:post:/search` in parallel, with role-specific query augmentation and freshness filters.
- `inspect(url, query)` → Uses `firecrawl:post:/scrape` as fallback when fast HTTP hits a blank JS shell.
- `open(url, slice_id, query)` → Uses `supadata:get:/transcript` for `video-*` / Instagram Reel / YouTube / TikTok slices, with `firecrawl:post:/scrape` fallback if Supadata upstream errors.

### High-Value Places to Incorporate `PRODUCK_API_KEY` Next
1. **Role-Specific Primary Sources in `find()` (zero extra auth needed):**
   - **`engineering` role:** Query `github` (`public=9`), `hackernews` (`public=6`), and `openalex` (`public=3`) alongside Exa/Tavily so real repos, issues, and original engineering discussions outrank SEO listicles.
   - **`security` role:** Query `osv` (`public=1`) for live vulnerability/CVE checks on packages alongside web advisories.
   - **`sales` role:** Enrich vendor lookups with `companyenrich` (`instant=2`) or `apollo` (`instant=1`) when researching a company.
2. **Smart Query Synthesis / Fact Verification:**
   - Use `openrouter` (`public=7`) or `parallel` (`instant=1`) to run cheap structured verification or multi-query expansion before returning slices.
3. **Live Agentic Execution via `/mcp`:**
   - Point any coding agent or evaluation harness directly at `https://agentic.tryproduck.com/mcp` with `PRODUCK_API_KEY` to combine `search`/`execute` Code Mode with QuackLens's `find`/`inspect`/`open` endpoints.
