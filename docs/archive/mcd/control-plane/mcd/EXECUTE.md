# EXECUTE

EXECUTE implements only contract cards explicitly authorized by the operator.

## Pre-flight

1. Read `GUARDRAILS.md`, `MCD_PLAYBOOK.md`, `mcd/BOARD.md`, and the target card's acceptance criteria.
2. Confirm explicit `/execute` authorization and query the board through `GET /api/find`.
3. Verify the exact card is in the explicitly selected milestone and its approved paths, non-goals, and validation commands are present. If not, stop and return to CONTRACT.
4. If launched from the Command Deck dashboard, write `phase.intent.execute` to `/api/memory/events` with `sourceType: verified-system`.

## Implementation

- Make the smallest changes that satisfy the card. Do not edit outside approved paths or expand scope.
- Preserve unrelated worktree changes. Never edit Command Deck runtime data or write board state outside the API.
- Run the card's exact tests, type-checks, and lint/build gates when feasible; report exact commands and results.
- If a requirement is blocked or the contract must change, stop implementation and return the card for CONTRACT. Do not claim success or use silent fallbacks.

## Handoff

Report changed paths, behavior, validation, and unresolved blockers. Do not write the final outcomes artifact or close the milestone in EXECUTE. Stop and wait for `/closeout`.
