# Research memory graph

Approved by Aaryan on 31 December 2026. The claim for judges: **QuackLens gets cheaper every time it's used.**

## What it does

```
Question → is the same question in the graph?
  yes, and stable     → answer with its saved quotes, no outside call
  yes, but may change → read its pages again with a plain GET (no Produck call), then answer
  no                  → research as usual, then save what was found
```

Page copies younger than 24 hours were already reused before this. The graph adds the time after that: a stable fact stays free, and a changeable one skips the paid search.

## What is saved

| Class | Which questions | On reuse |
|---|---|---|
| Stable | One-time past events, questions about a named past year, definitions, docs whose stated version equals the one asked for | Saved quotes |
| May change | Everything else, including anything unclear | Page read again first |
| Live | Prices, news, "latest", "current", "today" and similar | Never saved or looked up |

A question is saved only if it has a candidate and no conflict. Uploads, supplied pages, private links, incomplete or stale copies, media and simulated runs are never saved. An answer taken from an already saved page, with no search leading there, is kept only if that page mentions a name from the question. Requests with their own freshness limit skip the graph.

## Rules

- **Strict match.** The words must be the same in the same order, apart from case, end punctuation, "the" and "please" or "tell me". The query, question and version all count. A different plan, year or name is a different question.
- **The saved passage is evidence, not an answer.** It goes back through the normal ranking, so the found or not found decision, the exact quote, its source and its conditions work as they do for a fresh page. If it no longer passes, QuackLens searches.
- **Saved text is untrusted.** Records are validated when read. Text that gives an agent orders is dropped before saving and again after reading.
- **Projects stay separate.** Deleting a task deletes the facts it saved.

## Shape and links

`Question → Quote → Page → Site`, with the date read on each quote. A question also links to a `Topic`: a name written in the question. Two questions are related when they share a page, a topic or a site, and the link says which. QuackLens never labels two facts as agreeing or conflicting because their words match.

An agent can ask for one node. It gets that node and a limited list of links, with a cursor for more. Text is the default and JSON is for programs.

## Storage

A local file per question always works. With `QUACK_NEO4J_PASSWORD` set, facts are also written to Neo4j on this machine and read from there first. If Neo4j is down, research carries on with the files. The server only connects to loopback, and only with fixed, parameterized statements.

## Ship test

`node --import tsx bench/memory.ts --base <checkout of main>` asks new, related and repeat questions, on the same day and two days later, with some pages changed in between. This ships only if it makes fewer calls than main and gives no more wrong answers.
