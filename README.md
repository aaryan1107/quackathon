# QuackLens

QuackLens reads pages so an agent does not have to. It returns the exact sentences for each question, and says what it could not confirm.

On 14 real articles with 112 human-written questions, Sonnet 5.6 answered 97 to 99 correctly from QuackLens and 98 to 101 from the whole article, using 73% fewer source tokens. [Method and limits](bench/real/README.md)

[Website](https://aaryan1107.github.io/quackathon/) · [Submission text and demo](docs/SUBMISSION.md) · [Build log](LOG.md) · [Architecture](docs/superpowers/specs/2026-12-30-quacklens-design.md) · [Tests](bench/evaluation/README.md) · [Team handoff](HANDOFF.md)

## Try it

Use npm and Node 24 or later. It was tested on Node 26.13.

```sh
npm ci
cp -n .env.example .env
npm run dev
```

Open http://localhost:5173 and choose **Two pasted sources, offline**. It needs no key. Live search needs `PRODUCK_API_KEY` in `.env` and may use credits. The lookups under Integrated and Intelligence are free, but off until you set `QUACK_PUBLIC_LOOKUP=1` in `.env`.

Short pages save little: the pasted example is shorter than its result. The long article example shows the saving.

## Use it from an agent

Start the server, then add the MCP server to Claude Code from this folder:

```sh
npm run dev:server
claude mcp add --scope user quacklens -- "$PWD/node_modules/.bin/tsx" "$PWD/server/mcp.ts"
```

| MCP tool | HTTP | What it does |
| --- | --- | --- |
| `research` | POST /api/research | Finds the passages for up to eight questions, within a budget |
| `check_answer` | POST /api/research/check | Compares a draft answer with the pages read (experimental) |
| `open_evidence` | POST /api/research/open | Opens the section around a quote |
| `save_findings` | POST /api/research/save | Keeps facts another tool found, after reading each link again and checking the quote |
| `memory` | POST /api/research/graph | Shows what earlier research in the project already found |
| `quacklens_search`, `quacklens_verify`, `quacklens_intelligence`, `quacklens_integrated` | POST /api/adaptive/search and so on | Rank your own passages, check claims against them, or look up and reuse sourced facts |
| `find`, `inspect`, `open` | POST /api/find, /api/inspect, /api/open | Work with one search or page |

```json
{"query": "Free plan export policy", "questions": ["Can Free export?"], "inputs": [{"kind": "url", "url": "https://example.org/plans"}], "budget": {"maxCalls": 2}}
```

In the result:

- `candidates` state the kind of fact asked for. They still need reading.
- `near` passages are related but unconfirmed. One may answer in other words.
- `before` and `after` are the neighbouring sentences.
- `gaps` say what is missing, and whether the page was read to the end.

A web search also reads GitHub's releases API when it asks about releases of a repository named as `owner/repo`, or accepted Stack Overflow answers (CC BY-SA, each linked to the answer) for a programming question or error message. Neither needs a key, and at most one of them runs per task.

Where the Produck plugin is installed and signed in, a web search can also ask one of its apps. Weather, exchange rates, stock quotes, Google rankings and YouTube channels are asked first. Places, podcasts, job openings and company profiles are asked only when one search has not answered them. Only read-only apps on Produck's shared account are used, and none that look up people. Such a source is marked `live`, is true at its `asOf` time, and is never kept as a snapshot. If an app needs something the question does not say, an `app_input_needed` gap lists it: ask again with `appInputs`. Produck does not show what an app call costs. `QUACK_PRODUCK_APPS=off` turns this off.

The server stops making Produck calls after 100, counted from when it starts, to protect credits. Set `QUACK_MAX_LIVE_CALLS` in `.env` to change this. `/api/health` shows how many are used.

Links on a page you upload are followed only with `scope: "web"` or `enumerate: true`.

`budget.maxCalls: 0` makes no outside call. If [Ollama](https://ollama.com) runs locally with `nomic-embed-text`, passages are also ranked by meaning.

## Keep what your other web tools find (optional)

A Claude Code hook can hand the results of other web tools to QuackLens, so the agent does not have to remember to. It is off until you add it.

Put this in `.claude/settings.local.json` of the project where you want it, with the full path to your copy, and keep the QuackLens server running:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "WebSearch|WebFetch|mcp__.*",
        "hooks": [
          { "type": "command", "command": "node", "args": ["/full/path/to/quackathon/hooks/quacklens-receive.mjs"], "async": true }
        ]
      }
    ]
  }
}
```

If you set `QUACK_PROJECT` for the MCP server, set the same value under `env` in that file. Remove the entry to turn it off.

- **What is passed on:** only results of the tools in [hooks/tools.json](hooks/tools.json), such as WebFetch, Tavily, Exa, Brave and Firecrawl. The matcher starts the script for every MCP tool, and the script drops everything else. Mail, chat, documents and browsers are never on the list. Calls that use a browser profile, cookies or headers are dropped too. To add a tool, put its full name in `QUACK_RECEIVE_TOOLS`. Patterns do not work there.
- **Where it goes:** only to QuackLens on this computer.
- **What is saved:** up to three public pages are read again, directly and without credits. A line is kept only if it is on the page, answers the question that was asked, and will stay true.
- **What it costs the agent:** nothing. The hook runs in the background, says nothing and gives up after 1.5 seconds. `/api/health` counts what was received and saved.

**Limits**

- Only Claude Code has this hook. In Codex, Cursor, the Claude chat apps and others, the agent calls `save_findings` itself.
- Claude's built-in WebSearch returns links and its own summary, not the pages' words, so little from it can be confirmed. WebFetch and tools that return page text work better.
- Most results are not kept. The tool must have been asked a lasting question, such as "When was the Eiffel Tower completed?". Prices, news, how-to questions and most keyword searches are left out.

## Check the code

```sh
npm test
npx tsc --noEmit
npm run build
node --import tsx bench/resilience.ts
node --test bench/evaluation/test/*.test.mjs
node bench/evaluation/failures.mjs
```

See [Produck integration notes](PRODUCK_HANDOFF.md) for provider details and [bench/README.md](bench/README.md) for the earlier slice benchmark.
