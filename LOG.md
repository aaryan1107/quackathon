# Build log

What we are doing, what is done, which problems came up and how each was solved. Newest work first. Times are IST. Update this file with every change.

## Right now

- **Doing:** nothing. The video is submitted. PRs 56 to 64 are merged. PR 47 stays out of this version.
- **Next:** nothing before the results.
- **Blocked:** nothing.
- **Ideas for later, not needed now:** Verify that understands reworded claims, more conditions shown, speech and images, matching reworded questions in memory.

## Done

| When | What | Where |
| --- | --- | --- |
| 2 Jan | A second X post, the build story, is linked from the website and the README | `site-paper/`, `README.md` |
| 1 Jan | README rewritten after the submission: results first, pictures, an example that was run, settings and limits. The product code is unchanged. Checked on a fresh clone: 793 of 795 tests pass, 0 fail, 2 skipped | `README.md`, `docs/images/` |
| 1 Jan | The website links our LinkedIn and X posts | `site-paper/` |
| 1 Jan | Second round of four AI judges on the final version: 7.6 of 10 on average, 7.5 in the first round. Details below | This file, "Scores from four AI judges" |
| 1 Jan | The website shows which live answers came through Produck apps, 64 of 70, and the cut-out box is never empty | PR 63, `site-paper/` |
| 1 Jan | The video script puts the live Produck run first, as all four judges asked | PR 62, `docs/VIDEO_SCRIPT.md` |
| 1 Jan | After the first round: the site and the reports say exactly what each live set was checked against | PR 61 |
| 1 Jan | Last live round on new questions: 103 of 110 right. Exchange rates 20/20, GitHub 39/40, weather 18/20, Google positions 26/30. Open questions stay the weak spot: 8 of 40 offered, 14 of 40 in the reply | `bench/produck/README.md` |
| 1 Jan | Fixed on the way: words in a search phrase were taken for column names, long search rows lost their last columns, and a question on a page could be offered as its own answer | `server/evidence.ts`, `server/apps.ts` |
| 1 Jan | One question at a time: 498 source tokens against 5,503, and the right sentence in the reply for 51 of 56 | `bench/real/README.md` |
| 1 Jan | The website leads with what works and what comes next. Methods and limits stay in the reports. The video script is saved here too | `site-paper/`, `docs/VIDEO_SCRIPT.md` |
| 1 Jan | PRs 56 and 57 joined without conflicts. Orders in a page are removed when clear and marked when doubtful: 905 of 1,362 attacks against 646, and 27 of about 90,060 harmless passages removed against 91 | `server/orders.ts`, `bench/hardening/README.md` |
| 1 Jan | Product testing finished (PR 58). Blank cells stay open. 95 live questions scored against other sources: 89 right, 1 open, 5 not right. 289 real charts: 196 right, 93 open, 0 wrong | `bench/produck/README.md` |
| 1 Jan | Pictures, scans and video text: 206 of 210 right, 4 open, 0 wrong on generated files. Speech has not been run on a Mac | `bench/media/trial.ts`, `docs/EXTRACTION.md` |
| 1 Jan | Engine or model: of 60 questions, 18 are lost by the engine and 7 by Qwen3-4B. Most engine losses are in ranking and choosing the quote (PR 47) | PR 59 |
| 1 Jan | Website: architecture, all numbers and the nine problems, built by Gemini Neon through Antigravity and checked against the reports | `site-paper/` |
| 1 Jan | Charts on web pages: printed values are matched to their names. Tables and charts in PDFs, pictures and video only with `--tables`, and marked partial, because reviews kept finding ordinary layouts where position alone misleads. Compared with Sieve (Team Chappal), which has no licence, so none of its code was used | `server/charts.ts`, `server/layout.ts`, `docs/EXTRACTION.md` |
| 1 Jan | Answers measured again on the current engine: 96 of 112 against 99 for the whole article, 73% fewer source tokens | `bench/real/README.md` |
| 1 Jan | PR 46 merged. The final test set was scored once on `03cffb5`: right sentence in the result 62/100, offered as the answer 15/100, false candidates 10/100, reworded true claims recognised 0/50, wrong claims passed 0/100 | `bench/evaluation/reports/2027-01-01-final-set.md` |
| 31 Dec | PRs 40 and 41 by Aaryan: better evidence selection, sampled video frames for text reading, and no second payment for a question that stayed open | `docs/FINAL_VISION_AUDIT.md` |
| 31 Dec | The new engine checked at 5612d12: 334 tests pass, 3 skipped. 0 of 300 wrong claims passed on ten Verify sets, some of them seen before. The 14 articles still take 73% fewer source tokens (5,504 to 1,464). The model answers (97 of 112) were not run again on this engine | `bench/real/README.md` |
| 31 Dec | The redesigned website copied to `main`. GitHub Pages still serves the branch `quacklens-paper-site` | `site-paper/` |
| 31 Dec | Website: navbar, footer, a colour for each section and GSAP transitions by Gemini Neon through Antigravity, adjusted by Claude. Names removed. Checked from 360 to 2400 px, with keyboard, reduced motion and no JavaScript | `site-paper/`, branch `quacklens-paper-site` |
| 31 Dec | Verify now sees a condition that starts with "provided" | `server/verdict.ts` |
| 31 Dec | Tried and not merged: accept other wording when the rules and a small local model agree. On the last two unseen sets it found 5 of 30 true claims against 2, but passed 2 of 60 wrong ones against 0 | branch `verify-model` |
| 31 Dec | Everything checked again in a fresh clone: 289 tests, types, build, 9/9 failure cases, all links, no keys or private emails in the history | `main` |
| 31 Dec | The paper website is live, with the claim checker, more features and how it was checked | [Website](https://aaryan1107.github.io/quackathon/), `site-paper/` |
| 31 Dec | The root address of the website showed a blank page. It now opens the website | `index.html` |
| 31 Dec | Tuned Qwen3 against today's main on 469 held-out questions: fewer conditions (116 against 139 of 281), more marked evidence (410 against 327 of 443). Not wired in | [QWEN.md](bench/real/QWEN.md) |
| 31 Dec | Last demo run on a fresh clone of the final code: every step works | `docs/DEMO_RUNBOOK.md` |
| 31 Dec | Main result checked again on the final code: 97 of 112 with 73% fewer source tokens, one run | [bench/real](bench/real/README.md) |
| 31 Dec | Connecting the MCP server: 3,139 to 2,882 tokens, by describing the `research` inputs once instead of per kind | `server/mcp.ts` |
| 31 Dec | Second website, the paper trail: an article and the answer drawn as paper at one scale | PR 33 |
| 31 Dec | Six answer keys checked by Grok 4.7 and Gemini Neon without seeing them, and read by Claude. All match. No person has checked them | `bench/evaluation/fixtures/` |
| 31 Dec | Verify replies to agents: 281 to 87 tokens in a small example, by leaving out internal notes | PR 32 |
| 31 Dec | Facts from public records are worded plainly, so claims about them can be checked | PR 31, PR 32 |
| 31 Dec | Measured: connecting the MCP server costs an agent about 3,140 tokens, 1,202 of them for the `research` tool | PR 32 |
| 31 Dec | Tuned Qwen3 adapter received from Aaryan. Set up and working on Tirth's Mac, about 2 seconds a question with loading. Not wired into the app, and not scored against today's version | [QWEN.md](bench/real/QWEN.md) |
| 31 Dec | First website, not used: a duck dives through a sea of words as you scroll. Built by Opus, first version compared with one by Gemini Neon | PR 23, `site/` |
| 31 Dec | Verify shows the closest sentences and notices sources that disagree. Review findings fixed | PR 27, PR 28 |
| 31 Dec | 24 unseen questions written by Gemini: Search 6/6, Verify 0/6, Integrated 0/4 | [Report](bench/evaluation/reports/2026-12-31-unseen.md) |
| 31 Dec | First run on a fresh clone with Node 24: everything starts, six findings for the demo | [Report](bench/evaluation/reports/2026-12-31-first-run.md) |
| 31 Dec | Nine bugs found by checking the code against the design, each with a test | `tests/honest-results.test.ts` |
| 31 Dec | npm audit: 6 warnings to 0 | `vendor/domutils`, `package.json` |
| 31 Dec | Agent review of PR 7, 5 confirmed bugs fixed | PR 7 |
| 31 Dec | GitHub releases and Stack Overflow answers as sources, no key needed | `server/apis.ts` |
| 31 Dec | Long video transcripts are kept and marked incomplete | `server/engine.ts`, `server/produck.ts` |
| 31 Dec | Draft check notices another day, a reversed statement and more limits | `server/check.ts` |
| 31 Dec | A research task saved as a Produck workflow and replayed on another page | Produck, `cited-page-fact-sheet` |
| 31 Dec | Every provider used live: Exa, Tavily, Firecrawl, Supadata, OSV | [Live checks](#live-checks) |
| 31 Dec | Reading github.com on networks that use NAT64 | PR 6 |
| 31 Dec | Agent reviews, 13 confirmed bugs fixed, merged to main | PR 5 |
| 30 Dec | Best related passages shown, draft check, real-article benchmark | PR 5, [bench/real](bench/real/README.md) |
| 30 Dec | Near-miss, failure and left-out tests | PR 4 |
| 30 Dec | Review fixes: a crash, address leaks and freezes | PR 3 |
| 30 Dec | Research endpoint, MCP server and workbench | PR 2 |
| 30 Dec | Independent evaluator with 20 frozen questions | PR 1 |

## Problems and how we solved them

| Problem | How we found it | Cause | Solution |
| --- | --- | --- | --- |
| Verify passed claims that a page only reported or doubted, such as "According to the defendant, the witness lied" | Sonnet review | Parts of a sentence could be cut off, and with them who said it | Views, denials and trailing limits now count, and a quote is judged with its whole sentence. 0 of 160 wrong claims pass |
| Verify called true claims "insufficient evidence" when the page used other words | 24 unseen questions written by Gemini | It needs a near copy of one sentence | A looser matcher passed 7 of 60 wrong claims on fresh questions, so it was dropped. Verify now shows the closest sentences instead |
| Six npm security warnings with no compatible fix | `npm audit` | cheerio 1.2 needs helpers that the patched domutils 4 dropped | Use the patched version with a two-line adapter that adds them back. Eight real pages parse exactly as before. Remove the adapter once cheerio supports domutils 4 |
| Orders to the agent could hide in a name or title | Sonnet review of PR 7 | Invisible characters split the words, and author names were not checked | Ignore invisible characters when checking, and drop such names |
| "pricing/billing" was taken for a GitHub repository | Sonnet review of PR 7 | Any two words with a slash matched | Need a word such as release, changelog or library beside it |
| Two releases with different limits were called a conflict | Sonnet review of PR 7 | Versions were not compared | Releases of one project may differ |
| A release named "429 handling" vanished | Sonnet review of PR 7 | It looked like an error page | Skip that check for GitHub and Stack Overflow |
| A 1-hour video gave no transcript | Live test | Produck cuts replies at 50,000 characters, so the data arrived broken and was thrown away | Ask again in longer pieces, keep every complete line, mark the rest as missing. An hour-long talk is now covered to about 40 minutes |
| The draft check missed contradictions | Reading its misses | A line with the draft's own words counted as already said, even with another day or a "not" | Compare days, figures and "not" before deciding |
| The newest releases were all test builds | Live test on `vercel/next.js` | Some projects publish test builds daily | Also pick the newest stable releases |
| github.com was refused as private | Live test | The network wraps IPv4 addresses in IPv6 (NAT64) | Check the IPv4 address inside |
| Two kinds of hostile text froze the server | Timing hostile input | Work that grew with the square of the length | Refuse extreme nesting before parsing. Look only at the last piece when joining sentences |
| "29 days" passed when the page said 30 | Sonnet review | A 5% tolerance meant for "30 days" and "a month" | Use the tolerance only between different units |
| A bulleted answer was read as one sentence | Sonnet review | Line breaks were removed first | Read each list item on its own |
| A cut-off number came back beside a quote | Sonnet review | It was removed as evidence but not as a neighbour | Remove both |
| The agent often lacked the answer | Real articles | The right passage was labelled `near`, and agents were told never to use it | Show the best passages with their neighbours and let the agent judge |
| Questions got an answer the page does not give | Near-miss tests | Any passage on the topic counted | A candidate must state the kind of fact asked for |
| Our own test runner reported three false failures | Checking failures before reporting them | Each step got a new project name | Keep the name for the whole task |
| GitHub rejected a push | Push error | The commit held a private email address | Commit with the no-reply address |

## Scores from four AI judges

These are AI models playing a strict hackathon judge. They are not the event's judges. Each got the same brief and the same evidence: the write-up, the script, the reports, part of the code and the website. None saw another's answer. Out of 10:

| Category | Opus | Gemini Neon | Grok 4.7 | DeepSeek | Round 2 | Round 1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Problem and usefulness | 7.5 | 7.5 | 7.2 | 8.0 | 7.6 | 7.7 |
| Originality | 6.5 | 7.0 | 6.9 | 6.5 | 6.7 | 6.4 |
| Architecture | 7.5 | 6.8 | 7.7 | 8.5 | 7.6 | 7.7 |
| Engineering quality | 8.3 | 7.8 | 8.2 | 8.5 | 8.2 | 8.4 |
| Working | 6.8 | 6.7 | 7.4 | 7.5 | 7.1 | 7.3 |
| Honest claims | 7.3 | 7.2 | 7.5 | 8.0 | 7.5 | 7.5 |
| Design | 7.6 | 8.3 | 7.8 | 7.0 | 7.7 | 7.9 |
| Use of Produck | 7.5 | 8.0 | 8.4 | 8.5 | 8.1 | 7.9 |
| Dynamic discovery | 7.5 | 7.8 | 7.1 | 8.5 | 7.7 | 7.4 |
| Demo and pitch | 6.8 | 7.6 | 7.5 | 8.0 | 7.5 | 6.5 |
| **Average, round 2** | **7.3** | **7.5** | **7.6** | **7.9** | **7.6** | |
| Average, round 1 | 6.6 | 7.4 | 7.7 | 8.2 | | 7.5 |

- **When:** both on 1 January. Round 1 was on the version before PR 61, round 2 on `c332158`, before PR 63.
- **How round 2 was kept apart:** a new folder for each judge, no project notes, the first scores locked away, and a line about the earlier reviews removed from their copy of the script. In round 1, Opus ran inside the working session.
- **How to read it:** a change of 0.1 is within chance. The demo script is the clear gain. DeepSeek cannot open images, so it judged the design from the text.
- **Strongest, in their words:** real Produck calls to two apps in one request, and careful measuring.
- **Weakest:** questions worded unlike the page. On the blind set the right sentence was offered for 15 of 100.

## Live checks

| Service | Result |
| --- | --- |
| Exa and Tavily search | 10 and 6 results |
| Firecrawl | Read a 3,261-token page |
| Supadata transcript | Short video in full. A 1-hour video in part, with timestamps |
| OSV, found through Produck discovery | Returned advisories for `npm:lodash@4.17.15` |
| GitHub releases, Stack Overflow | Found in 1 and 2 requests |
| Claude Code through the MCP server | Right answer, and said the price was not on the page |

## Produck workflow

- **Saved:** answering a few questions from one page as a cited fact sheet, as `cited-page-fact-sheet`. It came from a clean session that used only a public GitHub page.
- **Replayed:** a new session found it, loaded it and used it on a SQLite page. It answered two questions with exact quotes and said the third was not on the page.
- **Time:** 109 seconds for the first run and 37 for the replay. This is not a fair speed comparison, because the first run also saved the workflow and the pages differ.
- Produck still lists it as unverified.

## Known limits

- **Videos over about 40 minutes** are read in part, and the result says so. Reading the rest needs a connected Supadata account.
- **The draft check is experimental.** On four unseen sets, improved after each, it surfaced 7, 9, 10 and 11 of 13 omissions. False alarms on 5 good answers were 0, 1, 1 and 0.
- **Private Slack data** was not used. A public set of programming chats with the names replaced was used instead.
- No person has reviewed the code or the answer keys. Tested on Node 24.16 and 26.13.
