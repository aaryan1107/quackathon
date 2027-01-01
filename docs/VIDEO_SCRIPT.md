# Video script: live first

Rewritten on 1 January 2027 after four independent reviews. All four wanted the live Produck run earlier or longer. Every workbench scene below was rehearsed on this code. It is about 370 spoken words, 2:10 at 170 words a minute, which leaves about 35 seconds for clicks and loading. The limit is 3:00.

## 1 · 0:00 to 0:14 · The problem

**On screen:** the website, top of the page. One quick scroll past the long paper.

> AI agents have a reading problem. To get one fact, they read a whole page, pay for all of it, and forget it by the next session. QuackLens fixes that. Let me show you, live.

## 2 · 0:14 to 1:02 · One request, two Produck apps

**On screen:** the workbench, Research tab, with both questions already typed. Press Research. Scroll slowly over the two answers, then open **Steps taken** and point at "not clearly read-only".

> I ask two things in one request: the Google rankings for "SQLite query planner", and the Singapore dollar to rupee rate. I do not name any API. QuackLens searches Produck's catalogue, checks each tool it is offered, and picks two different apps: Serper for Google, and Alpha Vantage for the rate. A few seconds, four calls, and every value comes with its source and its time.
>
> Here is the proof. These are the tools Produck offered. This one was refused, because it is not clearly read-only. And there is no adapter for either app in our code. When we tried the same rankings question with plain web search, it read over fourteen thousand tokens and never found them.

## 3 · 1:02 to 1:22 · Ask once, remember

**On screen:** the Research tab, project `demo`. Ask "In what year did they finish building the Eiffel Tower?" Point at "No outside calls". Then the Memory tab: click a question so its quote, page and site light up.

> It also remembers. Earlier I asked when the Eiffel Tower was completed. Now I ask in other words, and the answer comes back with no outside call. Every lasting fact is kept in a graph, with its exact quote and its page. A date, yes. A price, never.

## 4 · 1:22 to 1:36 · It does not guess

**On screen:** the Research tab, example "Two pasted sources, offline". Press Research and scroll to "What is the monthly export limit?"

> And when a page does not say it, QuackLens says so. This page talks about exports, but gives no monthly limit. So the question stays open.

## 5 · 1:36 to 2:06 · How it works

**On screen:** the website, Architecture. Move along the middle row, one box at a time.

> Under the hood, one request becomes questions with a hard budget: eight calls, thirty seconds. QuackLens first recalls what it knows. If something is missing, it picks a route: a direct read, a search, or a live app. It removes hidden text and clear planted orders, marks what looks doubtful, and keeps the exact sentences. Our code controls the spending and the safety, never the model.

## 6 · 2:06 to 2:45 · The result

**On screen:** the website, Numbers, then the big QuackLens footer.

> On fourteen long articles, the agent read seventy-three percent less, and got ninety-six of a hundred and twelve questions right, against ninety-nine with the whole article. For a single question, it is ninety-one percent less. On a hundred and ten live questions of four kinds, a hundred and three were right. One request, the right tools, and the exact proof. That is QuackLens.

## Set up before you record

1. `git pull`, `npm ci`, then `QUACK_SEMANTIC=off npm run dev`. The setting hides a red line about an optional local model that is not running. Open http://localhost:5173.
2. **Scene 2.** Topic: `Google rankings and a currency rate`. Questions, one per line: `What are the Google rankings for "sqlite query planner"?` and `What is the SGD to INR exchange rate?` Leave "Pages to read" empty. It worked 4 of 4 times, in about 7 seconds. Use a new project name for each take, under More settings, or the second take shows saved results.
3. **Scene 3.** Before recording, set the project to `demo`, leave "Pages to read" empty, and ask these one at a time: `When was the World Wide Web Consortium founded?`, `Who invented the World Wide Web?`, `When was the Eiffel Tower completed?` On camera, ask `In what year did they finish building the Eiffel Tower?` It worked 2 of 2 times. Use these exact words: other questions can come back wrong.
4. **Do not add a page for scene 3.** An answer from a page you hand over yourself is not saved, so the Memory tab would stay empty.
5. Record scene 2 first, while Produck is up. Hide bookmarks, notifications and the `.env` file.

## If something goes wrong

- **An app fails in scene 2:** run it again with a new project name.
- **Over time:** cut scene 4, then the last sentence of the second part of scene 2.
- **Spare scene, GraphRAG:** Search tab, question `What does the company founded by Mira Chen manufacture?`, evidence `Mira Chen founded Lumen Works.`, then add `Lumen Works manufactures solar panels.`

## Where the numbers come from

| Spoken | Source |
| --- | --- |
| Over 14,000 tokens with plain web search | [bench/produck](../bench/produck/README.md), one live example |
| 73% less, 96 against 99 of 112 | [bench/real](../bench/real/README.md): 1,461 against 5,504 source tokens for an article and all eight of its questions |
| 91% less for a single question | [bench/real](../bench/real/README.md): 498 against 5,503. The right sentence was in the reply for 51 of 56 |
| 103 of 110 live questions | [bench/produck](../bench/produck/README.md): exchange rates, weather, GitHub releases, Google positions |
