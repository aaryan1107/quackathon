# QuackLens

**QuackLens reads web pages so an AI agent does not have to.** It returns the exact sentences for each question, with their source, and says what it could not confirm.

Built for the Produck Quackathon. It works over MCP, over HTTP and in a local workbench.

[Website](https://aaryan1107.github.io/quackathon/) · Posts on [LinkedIn](https://lnkd.in/p/gbrVbPfF), [X](https://x.com/KansalAaryan/status/2138998560062656929) and [our build story on X](https://x.com/chammiose/status/2139291102033465751) · [How it was measured](#results) · [Build log](LOG.md)

[![The QuackLens website: 1,461 tokens with QuackLens beside the 5,504 tokens of the whole article](docs/images/website.webp)](https://aaryan1107.github.io/quackathon/)

## Results

Measured on 1 January 2027. Each link has the method and the limits.

| What we measured | Result | Report |
| --- | --- | --- |
| Source text an agent reads, 14 Wikipedia articles with eight questions each | **73% less**: 1,461 tokens against 5,504 | [Articles](bench/real/README.md) |
| Right answers from that text, Sonnet 5.6 | **96 of 112**, against 99 from the whole article | [Articles](bench/real/README.md) |
| New live questions: exchange rates, weather, Google positions, GitHub releases | **103 of 110 right**, 64 of 70 through Produck apps | [Live](bench/produck/README.md) |
| Wrong claims that Verify passed as supported | **0 of 700** | [First 100](bench/evaluation/reports/2027-01-01-final-set.md), [other 600](https://github.com/aaryan1107/quackathon/pull/53) |
| Questions about pictures, scans, PDFs and text in video, on files we generated | **206 of 210 right**, 0 wrong | [Media](docs/EXTRACTION.md) |
| Real charts from GitHub and Hugging Face | **196 of 289 read right**, 0 wrong, the rest left open | [Charts](bench/produck/README.md) |
| Public prompt injection attacks removed or marked | **905 of 1,362** | [Bad pages](bench/hardening/README.md) |

## Try it

You need npm and Node 24 or later.

```sh
git clone https://github.com/aaryan1107/quackathon.git
cd quackathon
npm ci
cp -n .env.example .env
npm run dev
```

Open http://localhost:5173, choose **Two pasted sources, offline**, then select **Research**. This example needs no key and makes no outside call.

![The workbench answers "Which plan includes CSV export?" with the exact sentence, a table row and two lines that may limit the answer](docs/images/workbench.webp)

To search the web, put your `PRODUCK_API_KEY` in `.env`. Live searches may use credits. The other two examples each read one long public page and show how much text is saved. Short pages save little or nothing.

## What it does

- **Answers up to eight questions in one request**, from links, a web search, pasted text, transcripts or files, within a limit on calls, time and tokens.
- **Quotes exactly.** Every quote has its source. Lines on the page that may limit the answer are shown with it.
- **Keeps open questions open.** Each gap says what is missing and whether the page was read to the end.
- **Finds the right Produck app** for live facts, such as rankings, rates and weather.
- **Keeps working when a provider fails**, by taking another route.
- **Guards the agent.** Clear orders hidden in a page are removed. Doubtful text is marked.
- **Remembers lasting facts** with their quote and link, so the same question needs no new search. Prices and weather are never kept in memory.
- **Checks claims and drafts** against the pages that were read.
- **Reads pictures, scans, PDFs and video on your computer.** This needs [a few free tools](docs/EXTRACTION.md#setup).

## How it works

```mermaid
flowchart TD
  A["AI agent, over MCP"] --> S
  P["Person, in the workbench"] --> S
  O["Any program, over HTTP"] --> S
  S["Split the questions<br>and recall saved facts"] --> C["Choose the cheapest route"]
  C <--> W["Public pages, Produck search and apps,<br>GitHub, Stack Overflow, local files"]
  C --> G["Remove hidden orders,<br>then cut and rank sentences"]
  G --> E["Exact quotes, links and open gaps"]
```

By default, one request makes at most 8 outside calls in 30 seconds and returns about 1,500 tokens. The code decides which addresses are safe, how much to spend and what to save. Text from a page never does.

More detail: [architecture](docs/superpowers/specs/2026-12-30-quacklens-design.md), [security](docs/SECURITY_MODEL.md), [memory](docs/superpowers/specs/2026-12-31-research-memory-graph.md), [joining facts across pages](graphrag/README.md).

## Use it from an agent

Start the server and keep it running:

```sh
npm run dev:server
```

In a second terminal, from this folder, add it to Claude Code:

```sh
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

### Example

This request runs offline:

```sh
curl -s http://localhost:3001/api/research -H 'content-type: application/json' -d '{
  "query": "Free plan export policy",
  "questions": ["Can Free export?", "What does a seat cost?"],
  "inputs": [{"kind": "markdown", "url": "https://harbor.example/plans",
    "content": "# Plans\n\nThe Free plan does not include CSV export. The Team plan includes CSV export for reports created in the last 12 months."}],
  "budget": {"maxCalls": 0}
}'
```

The main part of the reply:

```json
{
  "questions": [
    {"id": "q1", "text": "Can Free export?", "candidates": ["e1"], "near": ["e2"]},
    {"id": "q2", "text": "What does a seat cost?", "candidates": [], "near": ["e1"]}
  ],
  "evidence": [
    {"id": "e1", "section": "Plans", "quote": "The Free plan does not include CSV export.", "negated": true},
    {"id": "e2", "section": "Plans", "quote": "The Team plan includes CSV export for reports created in the last 12 months.", "unconfirmed": true}
  ],
  "gaps": [{"question": "q2", "reason": "weak_match", "reading": "complete"}]
}
```

- `candidates` state the kind of fact asked for. They still need reading.
- `near` passages are related but unconfirmed. One may answer in other words.
- `before` and `after`, when present, are the neighbouring sentences.
- `gaps` say what is missing. Here the whole page was read and it gives no price.

To read a live page, use `{"kind": "url", "url": "https://..."}`. With no `inputs`, it searches the web.

## Where it reads

| Source | Needs |
| --- | --- |
| Public pages, read directly | Nothing |
| GitHub releases, when asked about an `owner/repo`, and accepted Stack Overflow answers (CC BY-SA, each linked) | Nothing |
| Web search and harder pages through Produck: Exa, Tavily, Firecrawl, Supadata captions | `PRODUCK_API_KEY` |
| Live Produck apps | The Produck plugin, installed and signed in |
| Your own text, pictures, PDFs, audio and video | [Setup for media](docs/EXTRACTION.md#setup) |

**Produck apps.** Weather, exchange rates, stock quotes, Google rankings and YouTube channels are asked first. Places, podcasts, job openings and company profiles are asked only when one search has not answered them. Only read-only apps on Produck's shared account are used, and none that look up people. Each result is marked `live` with its `asOf` time and is never kept as a snapshot. If an app needs something the question does not say, an `app_input_needed` gap lists it: ask again with `appInputs`.

**Settings in `.env`**

| Setting | What it does |
| --- | --- |
| `QUACK_MAX_LIVE_CALLS` | Produck calls allowed before the server stops making them, counted from its start. Default 100. `/api/health` shows how many are used |
| `QUACK_PRODUCK_APPS=off` | Turns Produck apps off |
| `QUACK_PUBLIC_LOOKUP=1` | Turns on the free lookups under Integrated and Intelligence |
| `QUACK_SEMANTIC=off` | Ranks by words only. Otherwise passages are also ranked by meaning when [Ollama](https://ollama.com) runs locally with `nomic-embed-text` |

Two more things to know: `budget.maxCalls: 0` makes no outside call, and links on a page you upload are followed only with `scope: "web"` or `enumerate: true`.

## Keep what your other web tools find (optional)

<details>
<summary>Set up the Claude Code hook</summary>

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

</details>

## Limits

- **Questions worded unlike the page are the weak spot.** On 100 such questions, the right sentence was in the result for 62 and offered as the answer for 15. [Report](bench/evaluation/reports/2027-01-01-final-set.md)
- **Verify is strict.** In that test it recognised none of 50 true claims written in other words. It then shows the closest sentences for you to judge.
- **The draft check is experimental**, and prompt injection rules miss polite, work-style requests. Treat every quote as untrusted text.
- **Speech to text is an option** and its error rate has not been measured.
- We ran every test ourselves. No person has reviewed the code or the answer keys independently yet.

**What comes next:** a search step inside each page, a model that recognises the same fact in other words, and describing what a picture shows.

## Check the code

```sh
npm test
npx tsc --noEmit
npm run build
node --import tsx bench/resilience.ts
node --test bench/evaluation/test/*.test.mjs
node bench/evaluation/failures.mjs
```

On 1 January 2027, on a fresh clone with Node 24.16: 793 of 795 tests passed, none failed and 2 were skipped, because they need Neo4j and the speech model.

| Folder | What is in it |
| --- | --- |
| [server/](server) | The engine, the HTTP API and the MCP server |
| [src/](src) | The workbench |
| [graphrag/](graphrag) | Joins facts from several pages |
| [hooks/](hooks) | The optional Claude Code hook |
| [bench/](bench/README.md) | Benchmarks and their reports |
| [tests/](tests) | Automated tests |
| [site-paper/](site-paper) | The website |
| [docs/](docs) | Design, security, media and the [submission text](docs/SUBMISSION.md) |

Working on the code? Read the [team handoff](HANDOFF.md) and the [Produck notes](PRODUCK_HANDOFF.md).
