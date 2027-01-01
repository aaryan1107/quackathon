# QuackLens live recording guide

Run on main engine db6fabd, 1 January 2027. These are selected live examples. Prices, search positions and weather change. Read the fresh row during recording.

## Use these in the video

Twelve realistic questions for all nine app kinds were asked live on 1 January 2027 through the HTTP API, with an empty cache each time and the normal limit of eight outside calls. These five worked every time after the fixes below:

| Question | Worked | Time | Outside calls | Source tokens |
| --- | --- | --- | --- | --- |
| What are the Google rankings for "sqlite query planner"? | 4 of 4 | 4.3 to 6.1 s | 2 | about 680 |
| What is the SGD to INR exchange rate with bid, ask and refresh time in UTC? | 3 of 3 | 3.9 to 5.2 s | 2 | 171 |
| What is the price of bitcoin in USD right now? | 3 of 3 | 3.7 to 4.5 s | 2 | 171 |
| What is the weather in Jaipur right now, including humidity and wind degrees? | 4 of 4 | 3.6 to 10.1 s | 2 | 126 |
| What is the temperature in Mumbai right now? | 4 of 4 | 4.2 to 7.5 s | 2 | 124 |

**Lead with Google rankings, then the exchange rate. Keep bitcoin as the spare.** Three or four runs are a small sample, and Produck's dashboard answered 503 for about a minute during the test. Record early and keep a good take.

**Leave these out of the video**
- Stock prices: the app itself failed in 2 of 4 runs.
- Subscribers of a YouTube channel: the app returns views, not subscribers.
- "What industry is TerraPower in?": the web answers it ("Nuclear power"), so no Produck app is called.
- Places, podcasts and jobs: the web is read first, so they take about 10 seconds and up to seven calls.

**Credits:** the balance went from 416 to 397 for about 48 questions and a few lookups, with 50 more held for pending runs. That is well under one credit a question on average, but Produck shows no price for each call.

**What the live questions found, now fixed**
- Produck's catalogue offers nothing for "current weather for a city" and the right tools for "get current weather by city". The same words failed again on every retry. The words are changed, and a second lookup now uses other words.
- Prices months apart, in five currencies, were treated as equal. Now only prices close to the newest are kept, the newest first.
- Google positions came back in order of relevance. Now position 1 comes first.
- Exa lists pages of its own (`exa.ai/library`) that answer "too many requests". They used up the call limit. Other sites are read instead, and a site that asked us to slow down is not asked again in the same run.
- When an app fails, one other tool that fits is asked before the web.

Run it again with `node --env-file=.env --import tsx bench/produck/rounds.mjs <new-name> 3 rank rate bitcoin`. Reports stay in the ignored folder `.cache/demo-runs/`.

## Lead with Google positions

Ask **What are the Google rankings for "sqlite query planner"?**

Serper returned [SQLite Query Planning](https://www.sqlite.org/queryplanner.html) at position 1 (e3) and [Next Generation Query Planner](https://www.sqlite.org/queryplanner-ng.html) at position 2 (e1). Show the position column. The evidence IDs reflect relevance order. The map omits some positions. Plain web found pages about how SQLite works but no ranking evidence. All its outbound calls succeeded.

## Show a fresh quote

Ask **What is the SGD to INR exchange rate with bid, ask and refresh time in UTC?**

Alpha Vantage e1 showed rate 71.81294742, bid 71.81019339 and ask 71.81570145 at 08:06:29 UTC. The workbench fills in clipped labels from the local evidence. Open the surrounding text to check the original header. Plain web returned bid and ask without a complete timestamped quote. One web page rate-limited the request. This measures evidence coverage, not market accuracy.

| Question | Produck app time / outbound attempts | Plain web time / outbound attempts | Source tokens, app / web |
| --- | --- | --- | --- |
| Google positions | 4.811 s / 2 | 11.379 s / 4 | 665 / 14,708 |
| SGD to INR | 3.064 s / 2 | 4.061 s / 4 | 171 / 8,298 |

Both used the research API with the same question, four-attempt cap, 45-second deadline, fresh directories and local models off. Web disables Produck apps but still uses Exa through Produck. Timings include opening every cited passage and reading the trace. They exclude process startup, formatting, saving and user interaction.

**Backup only.** “What is the weather in Jaipur right now, including humidity and wind degrees?” API Ninjas e1 reported 21% humidity and 220° in 6.784 s / 3 calls. Web returned headings in 3.807 s / 4 calls. These exploratory timings cover research only. A later HTTP run failed discovery twice and returned partial in 6.804 s. No lookup was saved for that failure.

## What the saved step buys

Each pair ran cold first. After checking the citation, the runner saved the request and the successful Produck catalogue lookup locally. A fresh process loaded only that lookup into an empty project. QuackLens applied its normal tool checks and called Alpha Vantage again. No answer, snapshot or task crossed runs. Reuse timing includes loading the lookup. Each side made three local HTTP requests (research, trace, open).

| SGD/INR trial | Cold | Local reuse | Provider refresh UTC | Displayed credit change, cold / reuse |
| --- | --- | --- | --- | --- |
| First | 3.064 s / 2 outbound | 2.314 s / 1 outbound | 08:06:29 → 08:06:57 | mixed with probes / 409 → 409 |
| Isolated repeat | 3.737 s / 2 outbound | 1.829 s / 1 outbound | 08:09:41 → 08:10:08 | 406 → 406 / unobserved |

The quote values stayed equal within each pair. In the repeat, discovery took 2.054 s. The live app call itself took 1.622 s cold and 1.752 s on reuse. No per-call credit amount was reported. The dashboard rounds or groups usage, so unchanged readings cannot establish free calls. The last reading before further testing was 406, down from 416 across all activity. Reserve at least 167 for recording.

**Native Produck workflow unverified.** Produck rejected the save nomination with HTTP 422 because it had no matching captured call in Codex. The recording Mac now trusts all six Produck hooks. Both the Codex hook list and Produck doctor confirmed the change. The existing session predates that approval. A new session must still demonstrate native capture, approved save and replay before we can claim it. These measurements isolate QuackLens discovery reuse only. Avoid claiming native workflow speed or credit savings.

## Normal project cache across restarts

On 1 January we also ran the identical SGD/INR question through the HTTP API with its normal project cache, without moving any files. Timings include research, trace and evidence open in sequence. A prior cold attempt in another empty project was blocked by app discovery and router failures.

| Request | Elapsed | Outside calls | Provider refresh UTC |
| --- | ---: | ---: | --- |
| New project | 4.186 s | 2 | 08:17:48 |
| Immediate repeat | 6 ms | 0 | 08:17:48 |
| New process after the five-minute quote lifetime | 2.295 s | 1 | 08:23:02 |
| Immediate repeat | 8 ms | 0 | 08:23:02 |

The two instant repeats showed an earlier reading. Only the third request demonstrated fresh data with a reused catalogue. To record that behavior, keep the project and cache directory unchanged, wait over five minutes, then inspect Steps taken. Look for cached discovery, a new app call and a later provider timestamp.

## Run it

Use Node 24, installed project dependencies, the signed-in local Produck plugin and a local .env with PRODUCK_API_KEY. Runs spend credits. Pick a new trial name for each sequence. Replace rate with rank or weather for the other prompts.

```sh
node --env-file=.env --import tsx bench/produck/demo.mjs cold rate take1
node --env-file=.env --import tsx bench/produck/demo.mjs reuse rate take1
node --env-file=.env --import tsx bench/produck/demo.mjs web rate take1
```

Inspect the printed rows, source handles, timestamps and gaps. The local reports and lookup are under ignored .cache/demo-runs/take1/rate/. Keep these private. A partial app answer exits unsuccessfully. Reusing an existing arm fails before any calls. Run the offline checks with `node --import tsx --test --test-concurrency=1 bench/produck/*.test.mjs`. They use the real HTTP and stdio interfaces with synthetic provider responses.

To exercise live Produck and a direct W3C reread, run `QUACK_DEMO_LIVE=1 node --env-file=.env --import tsx --test bench/produck/product.test.mjs`. This opts in to at most three metered attempts, plus the direct public reread. The remaining checks use supplied evidence or zero external budget. The local server and project cache last only for the test. A failed provider response fails the test. Do not silently replace it with a recorded answer.

## Results from other plugins

Claude Code has an opt-in hook for selected public web tools. In this Codex session the handoff was explicit. With outside calls disabled the question “When was the World Wide Web Consortium founded?” initially returned partial. Passing a public quote and its [W3C source](https://www.w3.org/about/history/) to /api/research/save let QuackLens reread and verify the page directly. The next research request returned October 1994 via the graph in 5 ms with one reused snapshot, zero outside calls and zero credits. That timing excludes the initial search and verification. Keep changing app data out of that durable fact path.

## Workbench and extraction checks

The Research workbench opens a local passage when a live table header is clipped. It accepts the longer header only for the same URL, quote and column count. A single set of live search results is shown in numeric position order. The underlying evidence IDs and API ordering stay intact.

Comparison on 1 January 2027 used 49bcb1f, Tirth's fe2ce26, main ac17020 and the head of PR 47 (7c62370) in separate checkouts. The same HTML went through each checkout's Research handler with optional models off. Three pages also ran through direct URL research on main, with one direct request each and a zero-credit ceiling.

| Case | Result |
| --- | --- |
| [W3C delivery slots](https://www.w3.org/WAI/tutorials/tables/two-headers/) | The cited 11:00–13:00 row has Closed under Wednesday. The time and column header both matter. |
| Merged HTML headers | The Noida row retained March 51 and April 82 under their respective Orders headers. |
| Printed SVG bars | The parent missed the value. fe2ce26 matched Noida to 72 but left the visual warning. Main and PR 47 returned the row without that warning. |
| SVG accessibility text | The parser preserved the city and order count. The question about how many orders Noida had surfaced the right point as a near match on main. The generic value question returned no candidate. |
| [Charts.css bar example 4](https://chartscss.org/charts/bar/) | All four versions returned found for a year with an empty progress cell. The workbench now warns when a row has only a label. The API still needs to abstain on this input. |
| [Highcharts line demo](https://www.highcharts.com/samples/highcharts/demo/line-chart) | Only a description came back. The static reader did not execute the chart's JavaScript. |
| Unlabelled SVG bars, canvas fallback, embedded PNG | Main and PR 47 left the value open. A bare page image does not run the local OCR converter. |

After this comparison, Research was changed to leave the Charts.css question open with the gap `blank_cell`, and to answer the generic value question from SVG accessibility text when one point names the city and one number.

The 13 original chart tests at fe2ce26 passed. PR 47 changes passage search and reading. Its chart, layout, slicing and conversion files match main. Test the source format and the question separately. A chart point can be extracted successfully and still fail selection.
