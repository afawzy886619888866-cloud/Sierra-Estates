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

## Checks before you call it done
pnpm lint
pnpm type-check
pnpm --filter sierra-estates-client-page test:ci
pnpm build
