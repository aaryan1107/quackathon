# Run the local demo

From the repository root use Node 24 and npm ci. Copy .env.example to .env only if absent. Set QUACK_PUBLIC_LOOKUP=1 to enable the free public adapters. Optional QUACK_OUTCOMES=1 writes ignored JSONL. Set a fresh QUACK_KNOWLEDGE_SCOPE to test a cold graph. No paid key is needed for the examples.

1. For Neo4j, start a loopback Community server with HTTP Query API v2. Set QUACK_NEO4J_PORT, QUACK_NEO4J_USER and QUACK_NEO4J_PASSWORD privately. Tested on Community 5.26.12 with Java 21. Leave password blank for local snapshots only.
2. Import the operator's export using [corpus instructions](CORPUS_INGESTION_REPORT.md). Raw records are not distributed. Without them, context stays empty and planning falls back.
3. For local models start Ollama with OLLAMA_MAX_LOADED_MODELS=1, then run `ollama pull qwen3:4b` and `ollama pull qwen3-embedding:0.6b`. Set QUACK_MODEL_PORT to the service port. Install [compact pair models](NEURAL.md) for neural reranking and verification.
4. Run `npm run dev`. Open http://localhost:5173/#integrated and check the catalog counts. Enable one lookup and optionally local models. Run the provided question. Inspect the founder, the founding year and the trace: the sample claim says 1991, the record says 2006, so it is contradicted. The facts are labelled as data fields, not quotes. DBpedia was slow and often unreachable on 31 December, so run this once before recording, on the same day. The saved copy then answers without a call. Click a related question and run again with public lookup off. The graph should show only observed companies. A timeout or an upstream change is a gap.
5. Try Verify with the sample conditional claim. Replace the claim with the full passage and compare. Use Search for supplied passages or a supported entity question and Intelligence for a two-hop lookup. Research and Page tools retain the original contracts.

```sh
curl -s http://127.0.0.1:3001/api/adaptive/status
curl -s -H 'Content-Type: application/json' http://127.0.0.1:3001/api/adaptive/integrated \
  -d '{"query":"Who founded TerraPower?","claims":["TerraPower was founded by Bill Gates.","TerraPower was founded in 1991."],"maxCalls":1,"neural":true}'
curl -s -H 'Content-Type: application/json' http://127.0.0.1:3001/api/adaptive/intelligence \
  -d '{"query":"What industries are companies founded by Bill Gates in?"}'
npm run mcp
```

The MCP process speaks stdio. Set QUACK_API_ORIGIN if using a different backend port. Connect it through an MCP host. All twelve tools remain available. The runnable demo does not constitute an official submission or a captured Produck network workflow.
