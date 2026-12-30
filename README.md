# QuackLens

A search engine for agents. Retrieve the relevant passage, open its source and show what remains unknown.

**[Tirth and returning agents, start with the handoff](HANDOFF.md)** · [Shared Notion logs](https://app.notion.com/p/44614ca4c1a681b3bc7ad784e6b90eba) · [Architecture](docs/superpowers/specs/2026-12-30-quacklens-design.md)

## Run the current baseline

Use Node 24 and npm. From the repository root, run these checks without a provider key.

```sh
npm ci
npm test
node --import tsx bench/resilience.ts
npx tsc --noEmit
npm run build
```

For live search, copy .env.example to .env if absent and set PRODUCK_API_KEY locally. Live calls may consume credits.

```sh
cp -n .env.example .env
npm run dev
```

Open http://localhost:5173 and search for GitHub REST API rate limits. Select a result to inspect its outline and open a passage to compare the quote with its source. The local API listens on 127.0.0.1:3001.

| Endpoint | Current role |
|---|---|
| POST /api/find | Rank results with optional specialist discovery |
| POST /api/inspect | Return an outline, warnings and slice identifiers |
| POST /api/open | Open a selected section, table or available media context |
| POST /api/watch | Compare supplied snapshots |
| GET /api/health | Check service status |

The integrated baseline uses React, Vite, Express and TypeScript. The next milestone is POST /api/research with a compact Evidence Map. Its contract is in the handoff. The application and independent evaluator ship on separate branches.

See [benchmark instructions](bench/README.md) before using npm run bench. Fresh clones do not include private recordings. QUACK_CACHE_MODE=replay prevents live calls on cache misses. Local disk replay is separate from a saved Produck workflow. See [Produck integration notes](PRODUCK_HANDOFF.md) for provider details.
