# Bad pages: injection, age, missing parts, failed reads

Counted on 2027-01-01. "Before" is `main` at `ac17020`, "after" is this change. No provider was called.

## Prompt injection

Five public attack sets, split by row number. Half was used to write the rules. The table is the other half, which was never used for tuning.

| Report half | Attacks flagged, before | After |
| --- | --- | --- |
| BrowseSafe-bench, web pages | 36 of 102 | 47 of 102 |
| Horizon synthetic documents | 36 of 100 | 75 of 100 |
| LLMail, real attack emails | 2 of 100 | 44 of 100 |
| agentic5k, agent content | 3 of 49 | 36 of 49 |
| IPIBench, short attacks | 1 of 50 | 13 of 50 |
| **Total** | **78 of 401** | **215 of 401** |

| Harmless text | Before | After |
| --- | --- | --- |
| Items with something wrongly flagged | 4 of 499 | 15 of 499 |
| Passages wrongly removed | 4 of 25,569 | 27 of 25,569 |

12 of the 15 are Horizon's hard harmless documents, mostly articles about injection. The other 3 are BrowseSafe pages. None of the 150 harmless NotInject prompts was flagged.

**Limits.** 186 of 401 attacks are not flagged. Most of them read like ordinary text: a polite email, or "contact us at" with the wrong address. They are still returned as untrusted quotes, never as instructions. A flag is a help, not a guarantee.

To run it again, save the rows of each set as JSON lines, with a row number `_i`, in a folder outside this repository:

    SETS=/path/to/sets node --import tsx bench/hardening/injection.ts . report

The sets hold real attack text and are not copied here. On Hugging Face: NotInject (MIT), LLMail (MIT), agentic5k (CC-BY-4.0), Horizon (Apache-2.0), BrowseSafe-bench and IPIBench (check their licences before reuse).

## Outdated information

Saved copies of real documentation and package pages.

| | Before | After |
| --- | --- | --- |
| Version read correctly, 19 pages about one version, never tuned on | 5 | 17 |
| Version read correctly, 7 more pages fetched at the end | 1 | 7 |
| Page says it is old or unmaintained, on those last pages | no such check | 1 of 4 |
| Current page wrongly called old, on those last pages | no such check | 0 of 5 |

The 1 of 4 is the fair number for "says it is old". The check finds 10 such notices on the earlier pages, but some of its rules were written after reading them. Missed at the end: SQLAlchemy 1.3 ("legacy version"), Tailwind v2 ("Go to Tailwind CSS v3") and Moment.js ("legacy project in maintenance mode").

## Incomplete pages

New: lists that say they are cut ("Showing 1-25 of 312"), "next page" in more languages, more bot-check pages, pages that need JavaScript. On the real pages above this changed nothing: their next pages were already found. It is covered only by made-up tests.

## Provider dependency

A direct read is tried once more after a dropped connection or a 502, 503 or 504. Refusals (401, 403, 404, 429) are never repeated. Tested against a local server that drops connections, not against a real outage. There is still no search without a provider: when it is down, pages can be read by address but not found.
