# Sierra Estates: the project idea, and what is built but not switched on

Status: DRAFT audit. Read-only review of `main` at c2fc8e0. Nothing here was run against production, so anything that depends on live env values or Cloudflare/Supabase settings is marked "unverified".

## 1. The idea in plain words

Sierra Estates is a real-estate system that develops itself. It learns from the real-estate market around it (listings, brokers, owners, clients, WhatsApp talk, inventory, prices) and uses what it learns to get better at the next conversation, listing and answer.

The learning loop:

1. **Sense the market**: listings and Property Finder data, sheets, WhatsApp groups and 1-on-1 replies, Telegram, client questions on the site, daily price index per compound.
2. **Record**: Supabase is the source of truth (listings, leads, outreach log, `unified_memory`, `broker_memory_*`).
3. **Learn**: replies are classified (available, sold, opt-out, price, photos); prices are learned into memory (`price-index`); the Soul digests broker memory (`memory-consolidation`); zero-hit RAG questions are harvested.
4. **Check itself**: the RAG accuracy gate and run-harness score the answers; `idle-self-improve` proposes fixes.
5. **Act, with approval**: WhatsApp sends, publishing and fixes still need the user's explicit go-ahead.

What already feeds learning (built): WhatsApp ingest to broker Soul, Telegram to Soul, OpenClaw chat to Soul, price-index, RAG harness, inbox reply classifier. What is not closing the loop is in sections 2 and 3: durable storage is off by default, consolidation is not scheduled, and the gateway link is unverified.

## 2. Built vs switched on

| Piece | Built? | Switched on? | Evidence |
|---|---|---|---|
| Memory engine with Supabase store (`packages/memory-engine`) | Yes | NO by default. `MEMORY_PERSISTENCE` defaults to `memory` (RAM, lost on restart). Only `database`/`supabase` selects Supabase | `memory-engine.ts` L290-310; `.env.example` L27 has `database`, docs/ONBOARDING.md says required |
| `unified_memory` + `agent_executions` tables | Yes, migration 051 | Unverified whether applied. `apply-migrations` is deliberately in no schedule | `supabase/migrations/20261120_051_agent_memory_tables.sql`; automation-jobs.ts |
| Memory API routes (`/api/memory`, `/ecc`, `/brain`) and `MemoryService` | Yes | Work only if the store above is durable | `app/api/memory/*`, `lib/services/memory-service.ts` |
| Broker "Soul" memory (`broker_memory_entries`, `broker_memory_digests`, `super_broker_memory`) | Yes | Entries are written by WhatsApp ingest, Telegram, OpenClaw chat | `lib/memory/broker-soul.ts` and 9 callers |
| `memory-consolidation` cron (digest + insights) | Yes | NO. Registered in the dispatcher and described as running in the `25 */3 * * *` window, but that schedule in `.github/workflows/automations.yml` only runs `lead-timers,check-availability-sla,llm-catalog-refresh`. Its job entry has `window: null`. Nothing schedules it | automations.yml L38-46 and L80-87; automation-jobs.ts L117-122 |
| `idle-self-improve` | Yes | Scheduled on the operator host runner (`workflows/runner.js`), so it runs only while the runner runs and `CRON_SECRET` is set. Not in GitHub schedules | runner.js L120, L177, L420-428 |
| RAG accuracy gate + `/api/internal/run-harness` | Yes | Runner workflow, same condition as above | runner.js L508 |
| OpenMemory adapter | Yes | NO unless `OM_URL`/`OPENMEMORY_URL` and `OM_API_KEY` are set. Not in any env example or wrangler file | `openmemory-adapter.ts`; grep of wrangler.jsonc and .env.example |
| Obsidian / brain-RAG | Yes | NO unless `OBSIDIAN_VAULT_DIR` is set. Needs a path on the operator machine, not available in the Worker | `brain-rag-engine.ts`, docs/OBSIDIAN_MEMORY.md |
| `unified-memory-engine.js` in `whatsapp-shared` | Yes | Imported by `hermes-agent.js` and `index.js`. Unverified whether the running gateway uses hermes-agent | `packages/whatsapp-shared/src` |
| `gravity-memory` (Python) | Yes | No caller found outside its own package. Treat as NOT connected | `packages/gravity-memory` |
| Learning and audit flags | Yes | On by default (`MEMORY_LEARNING`, `MEMORY_AUDIT` are only off if set to `false`) | memory-engine.ts L307-308 |

Why it feels like separate memories: there are three stores (`unified_memory` for agents, `broker_memory_*` for brokers, files for Obsidian) and the first falls back to RAM unless one env value is set.

## 3. Switch on, in this order

No new code is needed for steps 1 to 4.

1. **Make sure the tables exist.** Confirm migration 051 (`unified_memory`, `agent_executions`) and 054 (`super_broker_memory`) are applied. Use the existing admin `apply-migrations` action; do not schedule it.
2. **Set `MEMORY_PERSISTENCE=database`** in the Worker secrets and on the operator host (runner and gateway). Without it every restart wipes memory. Check afterwards that a row appears in `unified_memory` after one WhatsApp message.
3. **Schedule `memory-consolidation`.** One line: add it to the `25 */3 * * *` target list in `.github/workflows/automations.yml` (it already has a 12h dedupe). This workflow file needs the full-access token to push. Until then the "Run" button in Admin → Super Broker Memory works by hand.
4. **Confirm the runner is up** on the operator PC (`idle-self-improve` and the RAG gate live there) and `CRON_SECRET` is set. This is the nightly loop. Today it only reports; it changes nothing without approval.
5. **WhatsApp first** (user priority): confirm the gateway loads `hermes-agent` with the unified engine, so replies and lessons land in `unified_memory`.
6. **Optional later:** OpenMemory (`OM_URL`, `OM_API_KEY`) and Obsidian (`OBSIDIAN_VAULT_DIR`). Both need a host or path the user must provide. `gravity-memory` has no caller; decide whether to wire or retire it.

## 4. Open items for the user

- Do you want `unified_memory` to be the one main memory, with the broker Soul feeding into it? (Today they are separate tables.)
- OK to push the one-line schedule change in step 3 with the full-access token?
- Which machine runs the runner and gateway, so steps 2 and 4 are done once?

## 5. Not verified

Live Worker/Supabase env values, whether migrations are applied, whether the gateway process uses `hermes-agent`. Each needs a live check or a one-line admin status page.
