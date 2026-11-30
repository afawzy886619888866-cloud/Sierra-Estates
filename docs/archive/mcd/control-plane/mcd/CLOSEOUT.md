# CLOSEOUT

CLOSEOUT verifies completed contract work and records its result. Do not use it to add scope or perform unapproved implementation.

## Steps

1. Read `GUARDRAILS.md`, `MCD_PLAYBOOK.md`, `mcd/BOARD.md`, and the completed cards.
2. Resolve the board and milestone via `GET /api/find`. Confirm the operator authorized `/closeout`.
3. Check each card's acceptance criteria against the implementation and exact test output. If a criterion fails, leave the card open and report the blocker.
4. Write a detailed immutable `outcomes` artifact with `POST /api/milestones/{milestoneId}/artifacts`.
5. Move only verified cards to the Done list through the API.
6. Archive through `DELETE /api/milestones/{milestoneId}` only when all required cards are done and no deferred work needs to remain in the milestone. This route also appends a generated outcomes snapshot.
7. Write `task.{issueNumber}.handoff` memory via `POST /api/memory/events` with `sourceType: verified-system`, `bucket: ref`, and a 7-day TTL when an issue number applies.
8. Report the outcome and stop. Do not start another MCD phase without a new operator request.

Artifacts are immutable; create a new revision through the API if a correction is required.
