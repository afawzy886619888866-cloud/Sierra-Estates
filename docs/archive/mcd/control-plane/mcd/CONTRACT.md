# CONTRACT

CONTRACT converts an approved evaluation into small, independently executable Command Deck cards. It does not implement code.

## Steps

1. Read `GUARDRAILS.md`, `MCD_PLAYBOOK.md`, `mcd/BOARD.md`, and the evaluated findings from the preceding phase.
2. Confirm `/contract` authorization. Resolve the board and explicitly selected milestone through the API; do not infer one from ordering or open status.
3. Persist the evaluated findings as a `findings` artifact using `POST /api/milestones/{milestoneId}/artifacts`.
4. Populate milestone contract metadata (`metaContract`, `goals`, `nonGoals`, and `risks`) using the Command Deck API when applicable.
5. Convert each distinct deliverable into a bounded card. Include the outcome, description, testable acceptance criteria, exact approved file paths, non-goals, risks, and validation commands. Keep unrelated work in separate cards.
6. Create or update cards only through the Command Deck API. Resolve list IDs via `GET /api/find`; the server assigns issue numbers and IDs. Put new cards in Backlog.
7. Verify every card is bound to the intended `boardId` and `milestoneId`, and that its scope and acceptance are readable from the API.
8. Present the milestone ID and issue-numbered cards. Stop and wait for explicit `/execute` authorization; do not implement in this phase.

If the API, milestone, or findings are unavailable or ambiguous, stop and report the blocker instead of creating a chat-only contract.
