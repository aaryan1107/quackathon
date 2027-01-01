# Research memory graph

Approved by Aaryan on 31 December 2026. The claim for judges: **QuackLens gets cheaper every time it's used.**

## What it does

```
Question → is the same question in the graph, in these or other words?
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

A question is saved only if it has a candidate and no conflict. Uploads, supplied pages, private links, incomplete or stale copies, pictures and simulated runs are never saved. What was said in a video or podcast is saved only if it is stable, with the moment it was said, because a recording cannot be checked again for free. An answer taken from an already saved page, with no search leading there, is kept only if that page mentions a name from the question. Requests with their own freshness limit skip the graph.

## Rules

- **Same words first.** The words must be the same in the same order, apart from case, end punctuation, "the" and "please" or "tell me". The query, question and version all count.
- **Then the same question in other words.** Fixed rules in `server/rewording.ts` bring both questions to one form: "when was X completed" and "in what year did they finish building X", "who wrote X" and "who is the author of X", "X's largest city" and "the largest city in X". No model decides. Every word that carries meaning is kept, so a word no rule knows, or another plan, year, name or "first", makes it a different question. That costs a search, never a wrong answer. A question for an exact date is answered only if the saved quote has one. The result names the earlier question in `savedAs`.
- **The saved passage is evidence, not an answer.** It goes back through the normal ranking, so the found or not found decision, the exact quote, its source and its conditions work as they do for a fresh page. If it no longer passes, QuackLens searches.
- **Saved text is untrusted.** Records are validated when read. Text that gives an agent orders is dropped before saving and again after reading.
- **Projects stay separate.** Deleting a task deletes the facts it saved.

## Shape and links

`Question → Quote → Page → Site`, with the date read on each quote. A question also links to a `Topic`: a name written in the question. Two questions are related when they share a page, a topic or a site, and the link says which. QuackLens never labels two facts as agreeing or conflicting because their words match.

An agent can ask for one node. It gets that node and a limited list of links, with a cursor for more. Text is the default and JSON is for programs.

## Storage

A local file per question always works. With `QUACK_NEO4J_PASSWORD` set, facts are also written to Neo4j on this machine and read from there first. If Neo4j is down, research carries on with the files. The server only connects to loopback, and only with fixed, parameterized statements.

## Use it

- **Agents:** the MCP tool `memory`, with `find` for words or `node` for one saved question, page, topic or site. After each run, `related` in the result names up to three earlier questions that share a page or a name.
- **Programs:** `POST /api/research/graph` with the same fields and `"format": "json"`.
- **People:** the Memory view in the workbench.
- **Neo4j:** set `QUACK_NEO4J_PASSWORD`, and `QUACK_NEO4J_USER` and `QUACK_NEO4J_PORT` (the HTTP port) if they differ from `neo4j` and 7474. Tested with Community 5.26.12.

## Ship test

`node --import tsx bench/memory.ts --base <checkout of main>` asks new, related and repeat questions, on the same day and two days later, with some pages changed in between. This ships only if it makes fewer calls than main and gives no more wrong answers. A fresh session a month later must also find earlier facts, and reach them through a link from another run, with no web access.

Results on 31 December 2026, against main at `8746bad`. Pages and searches are stand-ins, so real savings will differ.

| | Main | Graph |
| --- | --- | --- |
| Product questions repeated two days later, some pages changed (12) | 8 paid calls, 1 wrong | **2 paid calls, 0 wrong** |
| Everything, 14 sealed Wikipedia articles (316 questions) | 384 paid, 30 wrong | 373 paid, 29 wrong |
| Everything, the 12 other articles (276 questions) | 341 paid, 11 wrong | 333 paid, 10 wrong |

The saving is on questions that were answered before. Most article questions here had no answer, those are never saved, and searching for them again costs the same as on main. On the same day main was already free. An earlier run on the sealed articles failed by one wrong answer, kept from an unrelated saved page. The rule about recalled pages above fixed it, so the sealed result is not blind.

### Other words, 1 January 2027

`node --import tsx bench/rewording/run.ts sealed` scores the match alone, and `run.ts real <file>` runs it over questions from public multi-page sets. `bench/rewording/reuse.ts` asks through the whole engine a month later, with stand-in pages and searches. The rules were final before the sealed questions were scored. One author wrote both the rules and those questions, so people will word things in ways that are missed more often.

| | Recognised or matched |
| --- | --- |
| Sealed rewordings (71) | 61 recognised |
| Sealed near misses (82) | 0 matched |
| Real questions, one number, name or word changed (52,996 and, in the test set, 10,688) | 0 matched |
| Pairs of real questions that share most words but have other answers (5,481 and 348) | 0 matched |

| Sealed, a month later | Paid calls | Right | Wrong |
| --- | --- | --- | --- |
| Rewordings (71), with memory | 50 | 52 | 1 |
| Rewordings (71), starting empty | 89 | 46 | 1 |
| Near misses (82), with memory or starting empty | 107 | 25 | 18 |

No wrong answer came from memory: those in the table were found by a new search, and are the same without it. Long questions that several people worded in their own way, such as "the city where the next Winter Olympics will be held" and "the host city of the 2022 Olympics", are mostly not recognised and are searched again.

Answering a different question from a saved passage was tried and left out: on the first set it answered 13 of 16 that had an answer, but also 7 of 23 that had none.
