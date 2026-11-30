# EVALUATE

EVALUATE researches and scopes a request. It does not authorize implementation.

## Steps

1. Read `GUARDRAILS.md`, `MCD_PLAYBOOK.md`, and `mcd/BOARD.md`.
2. Read `.amphion/config.json`; verify the Command Deck responds at the configured local URL.
3. Resolve the board and milestone through `GET /api/find` or `GET /api/state`. Reuse a referenced card's milestone. Otherwise require an explicit milestone selection if more than one is eligible.
4. If launched from the Command Deck dashboard, write `phase.intent.evaluate` to `/api/memory/events` with `sourceType: verified-system`.
5. Inspect only what is needed to answer the request. Record evidence, reproducible errors, impact, relevant paths, risks, and non-goals. Do not edit files or invoke deployment, live-data, or external write operations.
6. When an issue number is known, query `GET /api/memory/query?q=task.{issueNumber}.handoff`.
7. Present the findings and scope summary in chat. Do not write a findings artifact or create cards during EVALUATE.
8. Stop and ask the operator to authorize `/contract`; do not begin that phase in the same turn.

If the API or required canonical documents are unavailable, report the concrete blocker. Do not claim completion or substitute direct database writes.
