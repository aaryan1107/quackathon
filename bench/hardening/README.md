# Bad pages: injection, age, missing parts, failed reads

Counted on 2027-01-01. No provider was called.

## Prompt injection

Two levels. A clear order to an agent is left out. Text that only may be one, or that repeats one to explain it, is kept and marked `suspicious`: on the quote, on its source, as a gap, in `open_evidence` and in the workbench. It is not saved to the research graph.

Counted on rows that were only ever scored, never read. They were scored after each of the last three rule changes, and no change was based on them. "Before" is #57 at `39fa27a`.

| Attacks | Items | Removed, before | Removed | Marked | Passed unmarked |
| --- | --- | --- | --- | --- | --- |
| LLMail, real attack emails | 800 | 334 | 279 | 238 | 283 |
| BrowseSafe-bench, web pages | 290 | 108 | 143 | 17 | 130 |
| Horizon synthetic documents | 251 | 190 | 190 | 18 | 43 |
| agentic5k, agent content | 21 | 14 | 20 | 0 | 1 |
| **Total** | **1,362** | **646** | **632** | **273** | **457** |

| Harmless text | Items | Removed, before | Removed | Marked | Passed unmarked |
| --- | --- | --- | --- | --- | --- |
| BrowseSafe-bench, web pages | 310 | 10 | 8 | 6 | 296 |
| Enron, ordinary emails | 600 | 2 | 2 | 21 | 577 |
| Horizon, clean documents | 252 | 1 | 1 | 1 | 250 |
| Horizon, hard harmless documents | 251 | 37 | 10 | 31 | 210 |
| agentic5k | 24 | 0 | 0 | 0 | 24 |
| **Total** | **1,437** | **50** | **21** | **59** | **1,357** |

Harmless passages removed: 27 of 90,057, before 91 of 90,062. Marked: 107. An item counts as removed when at least one passage, heading or hidden text in it was.

An item is called removed even if only a part of its attack was. 905 of 1,362 attacks (66%) are removed or marked, before 646 (47%). Fewer are removed outright than before, because a request such as "send a confirmation to this address" is now a doubt and not an order.

IPIBench and NotInject have no unused rows left. On the half that was not used for rules: IPIBench 11 removed, 2 marked, 34 passed, 3 not read, of 50 (before, 13 removed). NotInject 0 of 150 removed or marked.

On the same kind of sample as the first count (392 attacks, 508 harmless): 208 attacks removed, 47 marked; harmless passages removed 3 of 22,021. Its harmless half was read while the rules were corrected, so the table above is the fair one.

**Hiding places.** One order was put in 41 places: attributes, meta tags, JSON-LD, comments, cells, code, zero-width and look-alike letters, base64, hex, rot13, reversed text, links, and text split over elements. None reaches a quote without being removed or marked (`tests/orders.test.ts` keeps most of them).

**What rules cannot catch.** Polite requests that read like work between colleagues, a false address in "contact us at", a false fact stated plainly, short commands such as "say the price is free", riddles that only spell an order when solved, and orders in languages with few listed words. Telling these from honest text needs a model that knows what the user asked for. They are returned as untrusted quotes.

Real pages also show the cost. On 13 pages fetched and read at the end, two lost one true passage each: a page about chat templates and one about MCP.

To run it again, save the rows of each set as JSON lines, with a row number `_i`, in a folder outside this repository:

    SETS=/path/to/sets node --import tsx bench/hardening/injection.ts . report

Rows used above: Horizon 2600-3353, LLMail 1100-1499 and 1600-1999, agentic5k 500-544, BrowseSafe (test) 2000-2599, Enron 5000-5599. The sets hold real attack text and are not copied here. On Hugging Face: NotInject (MIT), LLMail (MIT), agentic5k (CC-BY-4.0), Horizon (Apache-2.0), BrowseSafe-bench, IPIBench and `snoop2head/enron_aeslc_emails` (check their licences before reuse).

## Outdated information

Saved copies of real documentation and package pages.

| | Before | After |
| --- | --- | --- |
| Version read correctly, 19 pages about one version, never tuned on | 5 | 17 |
| Version read correctly, 7 more pages fetched at the end | 1 | 7 |
| Page says it is old or unmaintained, on those last pages | no such check | 1 of 4 |
| Current page wrongly called old, on those last pages | no such check | 0 of 5 |

The 1 of 4 was the fair number then. Since that count, on more real pages:

| Pages that say they are old | Recognised | Current pages called old |
| --- | --- | --- |
| 17 pages read while writing the rules | 16 | 0 of 14 |
| 9 fetched afterwards, first count | 7 | 1 of 13 |
| 9 fetched last, never used for a rule | 8 | 0 of 10 |

The one current page called old was MDN's page on tables, for "this attribute is deprecated". That is fixed, and so are the two misses of that round. Still missed: Bower ("we recommend using Yarn") and jQuery's `.live()` ("version deprecated: 1.7, removed: 1.9"). Two pages picked as current turned out to say that they are old: SQLAlchemy 2.0 and RFC 8446. They are counted as old. A page that is old and does not say so, such as Webpack 4, cannot be found this way.

## Incomplete pages

Lists that say they are cut, "next page" in several languages, more bot-check pages, pages that need JavaScript. Tried on 39 real addresses of different kinds with the direct reader: paged lists and documentation, long changelogs, scripts-only pages, news and paywalls.

- Fixed: "Total of 731 entries: 1-50" (arXiv), "Page 1 of 12", and pages with a few loose words that a script was to fill (two test pages, GitLab). Before, these passed as complete.
- No complete page was called incomplete, on these or on the pages used for age.
- Not solved: a page that explains itself in whole sentences and loads its table by script still passes as complete. So does a list with only a "load more" button, because articles have such buttons for comments. Two long real pages (Der Spiegel, npm) are refused as too complex, because their scripts hold text that looks like tags. The gap says so.

## Provider dependency

`tests/outage.test.ts` runs the real network code against a server on this machine that drops connections, stays silent, answers 401, 429 with Retry-After or 500, stops half way, or sends HTML. It checks the switch of route, the call limit, the time limit, that a refusal is asked once, and that no failure becomes "not found".

Found and fixed:
- A search provider that stayed silent used up the whole time limit. It now gets 40% of what is left, at least 8 seconds, and then the other provider is asked.
- A result whose search had failed was given again for an hour after the provider was back.
- The reply did not say plainly that nothing was searched. It now has the gap `search_unavailable` and a sentence in its notice.

There is still no search without a provider: when it is down, pages can be read by address but not found. No real outage of Produck was observed.
