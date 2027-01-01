# QuackLens: submission text and demo

## In one line

QuackLens reads the pages so an agent does not have to. It returns the exact sentences for each question, and says what it could not confirm.

## The problem

Agents paste whole pages into their context. In 40 of our own past sessions (our count, data not published), 36% of successful Firecrawl scrapes were too large to read directly, and 30 of 41 failed calls were a provider limit. When a page only mentions a topic, an agent can mistake that for an answer.

## What it does

1. **One request for several questions.** `research` takes links, pasted text, transcripts or a search, within a limit on calls and tokens.
2. **Exact quotes in two groups.** `candidates` state the kind of fact asked for. `near` passages are related but unconfirmed. Each comes with the sentences beside it.
3. **Open questions stay open.** Each gap says why, and whether the page was read to the end.
4. **It keeps working.** If a provider runs out, it uses another route. Saved pages are reused inside a project.
5. **It checks the answer (experimental).** `check_answer` flags details no page gives and shows limits the draft skipped.
6. **It checks claims against your own passages.** Verify gives a verdict for each claim and quotes the exact sentence behind it. Facts from public records such as DBpedia are data fields, so they are labelled as not quotes. Search says which questions your passages do not clearly answer. Intelligence reuses sourced facts without a second lookup.

It works over MCP, HTTP and a local workbench.

## Evidence

On 14 real Wikipedia articles with 112 human-written questions, Sonnet 5.6 answered 96 to 99 correctly from QuackLens and 98 to 101 from the whole article, using **73% fewer source tokens**. It invented answers to fewer of the unanswerable questions: 5 or 6, against 8 to 10. [Method and limits](../bench/real/README.md)

On 110 new live questions of four kinds (exchange rates, weather, GitHub releases and Google positions), 103 were right. For a single question on those articles it returned 498 source tokens instead of 5,503, with the right sentence in the reply for 51 of 56. [Live results](../bench/produck/README.md)

Nine failure tests pass. They use stubbed providers and pages, with calls counted from the stub server's log: used-up quota, shared outage, page two, page loops, slow pages, continuations and saved pages.

## What not to claim

- Not first or only. Gap tracking, exact quotes, compression and provider fallback all exist elsewhere.
- Not more accurate than reading the whole page.
- Not cheaper on short pages.
- Not 73% on every page. That is the average for 14 articles of about 5,500 tokens with eight questions each. Size and answers were measured again on 1 January: 96 right against 99, with the same saving.
- Not that it finds every answer. On 100 new questions worded unlike the page, the right sentence was in the result for 62 and offered as the answer for 15, without the optional local models. Verify recognised none of 50 true claims in other words, and passed none of 100 wrong ones. [Report](../bench/evaluation/reports/2027-01-01-final-set.md)
- The answer check is not reliable alone. On four unseen sets, improved after each, it surfaced 7, 9, 10 and 11 of 13 omissions, mostly as lines to reread. It raised 0, 1, 1 and 0 false alarms on 5 good answers.

## Demo, 165 seconds

The final script is in [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md). The table below is the earlier plan.

| Time | Show | Say |
| --- | --- | --- |
| 0–20 | The workbench, "One long article, 1 live call". Point at the two token counts | "This article is about 25,000 tokens. The agent gets about 1,300, and one question the page cannot answer stays open." Read the numbers on screen, because the article changes. |
| 20–60 | A live question in Claude Code through QuackLens, then the trace | "One request. It searches the web through Produck, reads the page and returns the sentences." |
| 60–85 | The workbench, "Two pasted sources, offline", the monthly limit question | "The page mentions exports but gives no monthly limit. It says so." |
| 85–115 | Type "The Team plan includes CSV export, up to 40 files per month." and select Check answer | "No page says 40 files. And we forgot that exports are off during the trial." |
| 115–140 | Choose "One long GitHub page, 1 live call" first, then turn on "Simulate a Produck outage" under More settings, because choosing an example turns it off. Run it twice. The second result opens at the top, where it says "No outside calls" | "Produck is switched off here, as a labelled simulation. It reads the page directly, and the second time it needs no call at all." |
| 140–165 | The results table | "On 14 whole articles, with eight questions each: nearly the same answers as the whole page, with 73% fewer source tokens." Say this only over the table. The GitHub page saves about 57%, and the pasted example saves nothing. |

Record the live part early. It needs a Produck key and may use credits.

## Before submitting

- [ ] Submit before the deadline. The deck says 1 January 2027, 8 PM IST. Links to give: the repository and https://aaryan1107.github.io/quackathon/
- [ ] Tirth: the video, under three minutes.
- [x] The repository is public. Its whole history was checked again on 31 December for keys, private files and private emails, and none were found.
- [x] The website is live. It is served from the branch `quacklens-paper-site`, so keep that branch.
- [x] Six answer keys were checked by three AI models. No person has checked them, so do not call it a human check.
