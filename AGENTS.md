# Sierra Estates — Agent Guide

Read this first. It replaces the retired MCD protocol; the archive is in `docs/archive/mcd/`.

## Ground truth
- Supabase is the sole system of record. Google Sheets tabs are mirrors. A failed Supabase write fails the request — never fake success, never `local-*` ids.
- No fabricated data. An unreachable source returns an empty set, not a guess.
- Phone normalization: `apps/sierra-estates-realty/lib/utils/phone.ts` (`normalizeEgyptianPhone`).
- Unit codes: `apps/sierra-estates-realty/lib/server/unit-codes.ts` — deterministic, never random, never re-minted on re-ingest.
- Honest side effects: sheet / Telegram / WhatsApp writes report `ok:false` with the error.
- Secrets stay server-side. `.env.example` is canonical.

## How to work here
- No phase gate. A request to fix or change code is authorized for the scope asked. No board, no contract card, no local service is required to start.
- Nothing in this repo depends on a server on port 8888. If a tool or doc asks you to start a Command Deck, it is stale: say so and continue.
- Smallest correct diff. Fix the cause, not the symptom. No unrelated refactors.

## Write new facts to unified memory, right away
Whenever a new fact about the business or project arrives (a number, a decision, a correction, a stated preference), write it into `unified_memory` in the same working session, so no knowledge lives in one place only (a chat, a PR description, one agent's head).

How to write (pick one):
- Code: `MemoryService.rememberUnified({ agentId, category, key, value, source })` in `apps/sierra-estates-realty/lib/services/memory-service.ts`. It checks for secrets, publishes to the shared bus and upserts into `unified_memory` (unique on `agent_id,key`, so re-writing a key updates it).
- HTTP (admin-authenticated): `POST /api/memory` with `{ "action": "write", "key": "...", "data": { ... }, "agentId": "..." }`.
- Seed files: put the fact in `docs/memory-seed/*.json` in the same PR. Each entry has `agentId`, `category`, `key`, `value`, `source`. Load them with the call above once the PR is merged.

Rules:
- Write the fact, its source (who said it, when) and whether it is an owner-stated figure or a measured one.
- Do not put secrets or tokens in memory.
- A correction replaces the old value under the same key; do not leave both.
- Memory only persists if `MEMORY_PERSISTENCE=database` is set. See `docs/architecture/UNIFIED_MAIN_MEMORY.md`.

## Checks before you call it done
pnpm lint
pnpm type-check
pnpm --filter sierra-estates-client-page test:ci
pnpm build

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
