# Video script

A copy of the shared Notion page on 1 January 2027, evening. Read the quoted text exactly as written, at about 170 words a minute. The limit is 3:00. The diagrams are on the [website](https://aaryan1107.github.io/quackathon/), under Architecture.

## 1 · 0:00 to 0:13 · The problem

**On screen:** the website, top of the page. One quick scroll past the long paper.

> AI agents have a reading problem. To get one fact, they read a whole page, pay for all of it, and forget it by the next session. We built QuackLens to fix that.

## 2 · 0:13 to 0:36 · It sits on top of everything

**On screen:** the architecture diagram, full screen. Point at the top row, then the bottom row.

> QuackLens is one layer that sits on top. Claude Code, or any agent that speaks MCP, sends it one request. The tools work behind it: Produck for search, page reading, video captions and live apps, plus direct reads, and the text in pictures, scans and videos. Other plugins can hand their findings in too. So the agent only talks to one layer.

## 3 · 0:36 to 1:09 · The full architecture

**On screen:** the same diagram. Move along the middle row, one box at a time.

> Here is what happens inside. The request becomes questions with a hard budget: eight calls, thirty seconds. First QuackLens recalls what it already knows. Only if something is missing does it go outside, and it picks the route: a direct read, a search, or a live app. Then it takes out hidden text and clear planted orders, marks what looks doubtful, and keeps the exact sentences. Back comes an Evidence Map: quotes, sources, and what it could not find. Our code controls the spending and the safety, never the model.

## 4 · 1:09 to 1:24 · Its own local search

**On screen:** the same diagram. Point at Recall, then at the Memory box.

> That recall step is a real local search. It runs on this machine, over saved pages and our own graph, using word ranking, and small local models when they are installed. No outside calls. No credits.

## 5 · 1:24 to 1:49 · The graph database

**On screen:** the workbench, Memory tab. Click a question so its quote, page and site light up. Backup: the graph database diagram.

> And this is the graph. Every question links to the exact quote that answered it, the page it came from, and the site. Related questions connect. It is saved on this machine and copied into Neo4j, a graph database. We only keep facts that last. A founding date, yes. A price, never. Ask again later, even in other words, and it can answer with no new search.

## 6 · 1:49 to 2:15 · GraphRAG

**On screen:** the workbench, Search tab, with the question already typed. Run it with the first line only, then add the second line and run it again. Backup: the GraphRAG diagram.

> GraphRAG is for answers that no single page has. A made-up example: what does the company founded by Mira Chen manufacture? With one page, QuackLens gets to Lumen Works, and names the exact step that is missing. Add the second page, and the path is complete: Mira Chen, Lumen Works, solar panels. Every hop keeps its own sentence and source. If a hop is not written down, it does not guess.

## 7 · 2:15 to 2:33 · A real run with Produck

**On screen:** Claude Code, recorded earlier. Show the positions and the source.

> Now a real run in Claude Code. We ask for Google rankings. QuackLens picks the right Produck app, calls it read-only, and returns the positions with their source. Plain web search read over fourteen thousand tokens and never found them. QuackLens used six hundred and sixty-five.

## 8 · 2:33 to 2:53 · The result

**On screen:** the website, results section, then the big QuackLens footer.

> On a hundred and ten live questions, it got a hundred and three right. On fourteen long articles, the agent read seventy-three percent less and got ninety-six of a hundred and twelve right, against ninety-nine with the whole article. For a single question, it is ninety-one percent less. QuackLens reads the pages, remembers what lasts, and shows its proof.

## Where the numbers come from

| Spoken | Source |
| --- | --- |
| 103 of 110 live questions | [bench/produck](../bench/produck/README.md) |
| 73% less, 96 against 99 of 112 | [bench/real](../bench/real/README.md): 1,461 against 5,504 source tokens for an article and all eight of its questions |
| 91% less for a single question | [bench/real](../bench/real/README.md): 498 against 5,503. The right sentence was in the reply for 51 of 56 |
| 665 against over 14,000 tokens | [bench/produck](../bench/produck/README.md), one live example |

Setup, backups and what not to say are on the Notion page and in [SUBMISSION.md](SUBMISSION.md).
