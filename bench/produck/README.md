# QuackLens live recording guide

Run on main engine db6fabd, 1 January 2027. These are selected live examples. Prices, search positions and weather change. Read the fresh row during recording.

## Lead with Google positions

Ask **What are the Google rankings for "sqlite query planner"?**

Serper returned [SQLite Query Planning](https://www.sqlite.org/queryplanner.html) at position 1 (e3) and [Next Generation Query Planner](https://www.sqlite.org/queryplanner-ng.html) at position 2 (e1). Show the position column. The evidence IDs reflect relevance order. The map omits some positions. Plain web found pages about how SQLite works but no ranking evidence. All its outbound calls succeeded.

## Show a fresh quote

Ask **What is the SGD to INR exchange rate with bid, ask and refresh time in UTC?**

Alpha Vantage e1 showed rate 71.81294742, bid 71.81019339 and ask 71.81570145 at 08:06:29 UTC. Open the evidence for the full header. Plain web returned bid and ask without a complete timestamped quote. One web page rate-limited the request. This measures evidence coverage, not market accuracy.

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

The quote values stayed equal within each pair. In the repeat, discovery took 2.054 s. The live app call itself took 1.622 s cold and 1.752 s on reuse. No per-call credit amount was reported. The dashboard rounds or groups usage, so unchanged readings cannot establish free calls. The last reading before the final app call was 406, down from 416 across all activity. Reserve at least 167 for recording.

**Native Produck workflow unverified.** Produck rejected the save nomination with HTTP 422 because it had no matching captured call in Codex. The Produck diagnostic confirmed that Codex skipped untrusted capture hooks. For a native run, review Produck in Codex /hooks and start a new session after approving the hooks you trust. These measurements isolate QuackLens discovery reuse only. Avoid claiming native workflow speed or credit savings.

## Run it

Use Node 24, installed project dependencies, the signed-in local Produck plugin and a local .env with PRODUCK_API_KEY. Runs spend credits. Pick a new trial name for each sequence. Replace rate with rank or weather for the other prompts.

```sh
node --env-file=.env --import tsx bench/produck/demo.mjs cold rate take1
node --env-file=.env --import tsx bench/produck/demo.mjs reuse rate take1
node --env-file=.env --import tsx bench/produck/demo.mjs web rate take1
```

Inspect the printed rows, source handles, timestamps and gaps. The local reports and lookup are under ignored .cache/demo-runs/take1/rate/. Keep these private. A partial app answer exits unsuccessfully. Reusing an existing arm fails before any calls. Run the offline checks with `node --import tsx --test bench/produck/demo.test.mjs`.

## Results from other plugins

Claude Code has an opt-in hook for selected public web tools. In this Codex session the handoff was explicit. With outside calls disabled the question “When was the World Wide Web Consortium founded?” initially returned partial. Passing a public quote and its [W3C source](https://www.w3.org/about/history/) to /api/research/save let QuackLens reread and verify the page directly. The next research request returned October 1994 via the graph in 5 ms with one reused snapshot, zero outside calls and zero credits. That timing excludes the initial search and verification. Keep changing app data out of that durable fact path.
