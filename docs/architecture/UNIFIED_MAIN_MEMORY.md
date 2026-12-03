# One main memory for the whole project (design, draft)

Goal (owner, 2026-12-03): every part (inventory, RAG, harness, agents, WhatsApp, Telegram, OpenClaw) keeps its own memory, and one main memory collects all of it and improves itself through the harness and RAG, like NotebookLM.

Status: map and proposal only. Nothing in this PR changes runtime behavior. The map comes from searching the code for who imports what; it is not a line-by-line audit.

## 1. What exists today

| Piece | Where | Stores in |
| --- | --- | --- |
| Memory engine (agents, execution logs, learning, brain RAG, eval harness) | packages/memory-engine | in-process cache + MemoryStore (supabase-store / memory-store) |
| SharedMemoryBus (agent namespaced memory, pub/sub) | packages/memory-engine/src/shared-memory-bus.ts | obsidian-store.json (file) via packages/obsidian |
| MemoryService (remember/recall, unified facade) | apps/sierra-estates-realty/lib/services/memory-service.ts | Supabase table unified_memory |
| Broker memory | migrations 054 (broker_memory_entries, broker_memory_digests), lib/memory/broker-soul | Supabase |
| RAG retrieval + golden-set harness | lib/server/rag-harness.ts, rag-thresholds.ts, api/internal/run-harness | Supabase vectors (Gemini 768-dim, match_listings_gemini) |
| Self-improve loop | api/cron/idle-self-improve (runs harness, seeds NLP corpus into memory, GitHub radar) | MemoryService |
| Inventory memory | packages/gravity-memory (Python), InventoryDomainService, dedupe | Supabase inventory tables |
| WhatsApp bot memory | packages/whatsapp-shared (unified-memory-engine.js, memory-service.js, hermes-agent.js), apps/agents/whatsapp-bot | its own JS memory layer (partly separate from MemoryService) |
| Telegram | api/telegram/webhook (uses NLP memory, RAG harness) | MemoryService/NlpMemoryService |
| OpenClaw | packages/agents/openclaw.ts, api/openclaw-terminal | MemoryService + OpenClaw local episodic JSONL on the owner PC |
| DeepSeek reasoning | packages/deepseek-harness | reads SharedMemoryBus |

## 2. The gaps (why it is not "one memory" yet)
1. Three write paths: Supabase unified_memory (MemoryService), obsidian-store.json (SharedMemoryBus), and a separate JS layer in whatsapp-shared. They do not read each other.
2. OpenClaw episodic memory lives in a file on the owner PC, invisible to the cloud app.
3. Inventory (gravity-memory, Python) has its own facts and does not publish events to memory.
4. The harness scores RAG retrieval for listings only; nothing feeds its results back into what gets remembered or retrieved.
5. No single read API that searches all of it with provenance (which component said it, when, how sure).

## 3. Proposed design (small steps, each its own PR)
Keep every component's own memory. Add one main memory on top:

- **Main memory = Supabase `unified_memory` + one pgvector index.** It is already the cloud store, already has TTL, categories and agent ids. No new database.
- **Event contract.** Each component publishes a small event: `{ source, kind, key, text, facts, confidence, ts }` through one function, `MemoryService.remember()`. Local memories stay as they are; they just also publish.
- **Adapters (one PR each):**
  1. SharedMemoryBus writes through to `unified_memory` (file stays as cache).
  2. whatsapp-shared memory publishes conversations summaries and broker replies.
  3. gravity-memory / inventory publishes unit changes (price, availability, owner confirmed).
  4. OpenClaw publishes its episodic entries via an authenticated API route.
  5. Telegram publishes intake and decisions.
- **Main read API.** `recall(query, {sources?, since?})` returns top matches with source and confidence, using the existing Gemini embeddings.
- **Self-improvement loop (uses what exists).** The nightly `idle-self-improve` job: (a) dedupes and merges near-duplicate memories, (b) expires stale facts (availability older than N days is marked unconfirmed), (c) runs the RAG golden set plus a new "memory recall" golden set built from real past questions, (d) writes the scores to memory, and opens an alert when a threshold drops. Changes to thresholds or prompts stay proposals that the owner approves.
- **Safety.** Existing `validateMemorySafety` and `vault-sanitizer` run on every write; owner phone numbers stay in the private tables and are not copied into embeddings text without the existing owner-privacy rules (lib/server/owner-privacy.ts).

## 4. Order of work
1. Adapter 1 (SharedMemoryBus -> unified_memory) + the event contract + tests.
2. Main `recall` route + admin search box.
3. Adapters 2 to 5.
4. Nightly consolidation + memory golden set.

## 5. Decisions needed from the owner
- Is Supabase `unified_memory` the main memory (recommended), or should it be a separate store?
- Which sources first: WhatsApp conversations, inventory changes, or OpenClaw?
- Should the nightly loop only report, or also auto-merge duplicates?
