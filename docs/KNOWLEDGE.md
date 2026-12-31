# Public relationship graph

The adaptive endpoint gates external requests with `QUACK_PUBLIC_LOOKUP=1` and a positive call budget. The helper below is a direct operator smoke test that explicitly allows one free public GET. It requires Node 24 and a local .env for the optional Neo4j mirror. Omit `--env-file=.env` for a file-only run. No Produck credentials are needed.

```sh
QUACK_KNOWLEDGE_SCOPE=demo-$(date +%s) node --env-file=.env --import tsx --input-type=module <<'JS'
import { knowledge } from './server/knowledge.ts';
for (const q of [
  'Who founded TerraPower?',
  'What industry is TerraPower in?',
  'Which companies did Bill Gates found?',
  'What industries are companies founded by Bill Gates in?'
]) {
  const start = performance.now();
  const result = await knowledge(q, q.startsWith('Who') ? 1 : 0, AbortSignal.timeout(25000));
  console.log(q, (performance.now()-start).toFixed(2), result);
}
JS
```

## Measured on 31 December 2026

Node 24.24.0 on Apple Silicon, new local scope, Neo4j enabled, one live [DBpedia record](https://dbpedia.org/data/TerraPower.json). Times cover the helper including persistence, excluding inference and the HTTP layer. These are individual observations with no claim about tail latency or answer accuracy.

| Request | Calls | ms | Result |
| --- | ---: | ---: | --- |
| Founder | 1 | 2349.97 | Bill Gates |
| Industry | 0 | 1.09 | Nuclear power |
| Inverse founder | 0 | 0.47 | TerraPower, partial |
| Founder to company to industry | 0 | 0.33 | Both cited edges, partial |

Two earlier Microsoft requests hit the 10 s transport ceiling. An explicit 25 s signal subsequently succeeded in 15,605 ms. Existing direct reads without an explicit signal keep the original 10 s limit. A missing edge is a gap. The graph cannot establish that its list of companies or founders is exhaustive.

A separate read of the Neo4j mirror returned TerraPower and Nuclear power together. Bind `$ns` to the SHA-256 hex digest of `foundation:` followed by the server-owned scope. This diagnostic inspects history, so old observations can appear.

```cypher
MATCH (person:QLPublicEntity {ns:$ns, name:'Bill Gates'})<-[:DENOTES]-()
      <-[:QL_PUBLIC_FACT {predicate:'foundedBy'}]-(org)
      -[:QL_PUBLIC_FACT {predicate:'industry'}]->(industry)
RETURN org.name, industry.value
```

## Supported inputs

| Provider and data access | Example | Stored properties |
| --- | --- | --- |
| [DBpedia](https://www.dbpedia.org/resources/linked-data/) | Who founded Microsoft? | Founder, founding date, industry, subsidiary, explicit corporate-suffix redirects |
| [Wikipedia](https://www.mediawiki.org/wiki/Wikimedia_REST_API) | Wikipedia: Microsoft | First extract sentence for a matching article |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) | Wikidata: Q2283 | English label and description |
| [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) | Crossref: 10.1038/nature14539 | Title, up to eight authors |
| [OpenAlex](https://help.openalex.org/api/) | OpenAlex: 10.1038/nature14539 | Title, up to eight authors |

All five examples returned live evidence. The graph renders structured fields as sentences. Only article extracts are verbatim. In particular a rendered sentence must not be represented as a direct quotation from a JSON record. Scope is limited to the explicit question patterns and identifiers in `server/knowledge.ts`. Unknown names, ambiguous pages, missing fields, invalid JSON and incomplete responses can produce gaps. No provider field controls a subsequent external request.

## Storage and trust

- Local snapshots live in `QUACK_CACHE_DIR/foundation/<scope hash>`, defaulting to `.cache/produck/foundation`. `QUACK_KNOWLEDGE_SCOPE` defaults to local. Use one trusted server process and isolated cache per project. This is not a multi-user authorization service.
- Every write creates an exclusive file with normalized edges, provider, source identifier, acquisition time and a SHA-256 digest of the decoded response. The filename includes the normalized snapshot digest. Reads check schema, time and digest. Local write access remains privileged. The raw response is not archived.
- The local graph lists and sorts the scope directory, then reads up to 128 candidate files, taking the newest valid record per URL. New filenames add two short hashes (34 characters including separators) for entity routing and source deduplication. Direct lookups skip unrelated groups. DBpedia names that differ only by a company suffix share a group, but reuse still requires an exact subject or an explicit redirect. Older filenames without hints remain eligible and count against the read limit. Inverse and two-hop queries still search only a recent window and report partial coverage. Founder and founding-date edges expire after 90 days and other properties after 24 hours. These are local reuse limits, not assertions about real-world validity. `QUACK_CACHE_MODE=refresh` bypasses reuse and `replay` disables public calls. A stale two-hop destination is reported as missing until explicitly requested.
- Optional Neo4j writes are a parameterized single-statement mirror. The relation digest joins to its QLPublicSnapshot. There is no automatic merge across providers or display-name similarity, no global entity registry, no source independence guarantee, no scheduled retention, no as-of query or revocation API. Keep historical copies separate from current evidence.
- Security checks use fixed hosts, guarded DNS resolution, no redirects, bounded response sizes, exact identifier matching, typed predicates and instruction filtering. Treat all results as untrusted candidates. A local checksum cannot protect against a malicious operator.

A local offline check used 131 synthetic companies, each with one founder, and 30 serial replays each for the oldest and newest company. The oldest went from 0/30 to 30/30 hits. The newest stayed at 30/30 with median lookup time dropping from 7.05 to 0.18 ms. The 131 JSON bodies totalled 31,482 bytes in both runs, excluding filenames, filesystem allocation and Neo4j. This fixture times the local knowledge function only. It gives no end-to-end MCP latency or production sizing guarantee. Historical files still accumulate.

Run offline regressions with `node --import tsx --test tests/knowledge.test.ts`.

### Read validation and operator revocation

With Neo4j configured, graphRecords checks the relationships for each eligible local snapshot against the scoped Neo4j snapshot digest, subject, predicate and object before reuse. The local snapshot bounds the allowed set. An incomplete reachable graph can suppress a result. Transport failure falls back to local snapshots with a visible warning. The operator may deny a comma-separated list of exact canonical URLs via QUACK_REVOKED_SOURCES. Restart the process after changing it. This reversible deny list prevents direct and inverse reuse and new public acquisition of those records. It does not erase historical files or control the separate legacy Research API.
