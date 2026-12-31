# Operational corpus import

On 31 December 2026, the local export held 31 loose files, including 20 JSONL files. The original 793-row estimate predates five expanded modules. The four schema companions, four validation reports and three additional manifests provide reference metadata. Only JSONL contributes records.

| Domain | Original estimate | Loaded | Source entries |
| --- | ---: | ---: | ---: |
| Providers | 93 | 93 | 37 |
| Search | 105 | 114 | 36 |
| Graph | 102 | 133 | 29 |
| Verification | 139 | 203 | 58 |
| Adaptive compute | 88 | 109 | 30 |
| Security | 66 | 109 | 15 |
| Multimodal | 111 | 111 | 44 |
| Foundations | 89 | 89 | 42 |
| Total | 793 | 961 | 291 |

Of 1,081 JSONL rows, 105 earlier search rows and 15 standalone security manifest rows repeated objects in larger files. The import found no conflicting IDs within a module or dangling recognized references. Zero rows entered quarantine. The 291 source identities include 283 distinct HTTP(S) URLs and eight records without a usable web URL. URL identity does not establish independent authorship, current availability or reuse rights. Multiple editions may represent one paper. The graph module's supplied work IDs remain in the raw records.

## Reproduce

Run from the repository root after npm ci. The input must use the original export filenames, including numbered suffixes. Keep original files outside Git.

```sh
node --import tsx --test tests/corpus.test.ts
node --env-file-if-exists=.env --import tsx scripts/corpus.ts "$HOME/Desktop/Projects/quackathon/zip"
# Alternatively, for a ZIP of those JSONL files
python3 scripts/corpus-archive.py /path/to/export.zip
```

Set QUACK_NEO4J_PASSWORD and optional QUACK_NEO4J_PORT and QUACK_NEO4J_USER in the local environment to project into the loopback database. An unset password selects local snapshots only. Run one importer at a time. The ZIP helper stages regular JSONL content in a temporary directory, refuses path traversal, links, duplicate output names, nested archives and oversized members, and ignores JSON and Markdown companions.

## Checks and limits

- This machine produced SHA-256 revision `6bef4adf758343025ced6a80ff1332bfe05f65c4ab0229c7186a6cd9f8d7d44f` for both loose files and a temporary ZIP constructed from the same 20 files. Reimporting into local Neo4j preserved 961 QLOperation nodes and 1,839 QL_REFERENCE edges for this revision. QL_EDITION_OF connects source rows to QLResearchSource nodes. The smoke query for Firecrawl returned four distinct source-linked candidates.
- Each row retains module, filename, line, original JSON, declared status, version and license when available. The importer validates basic structure, identities and known links. It does not validate every domain-specific field, check quotations against online originals or grant training permission.
- One parameterized Cypher transaction writes each graph projection. An atomic pointer in `.cache/corpus/active` selects the SHA-256 snapshot after successful checks. Conflicts and malformed or orphaned records block activation. Inspect the rejected revision's quarantine array locally. Preserve old snapshots for rollback.
- Server-wide planning data is shared across the local operator's projects. Never load tenant documents, credentials or private research into this catalog. Retrieval uses lexical shortlisting, one-hop source links and, when configured, graph confirmation. Database errors fall back to the local snapshot. At most six snippets of 360 characters each are returned. The catalog supplies untrusted planning context. It cannot grant permissions, provide verified answer labels or authorize provider calls.
