---
name: bug
description: Create and link a prioritized bug card to the explicitly selected Command Deck milestone via POST /api/cards.
---

# BUG

This skill handles the creation of a new bug card on the active Command Deck board.

1. Ensure you have the context of the bug (title and description) from the user's request.
2. Resolve the board and milestone through `GET /api/find`. Reuse the milestone of a referenced card; otherwise require the user to name the milestone when more than one is eligible. Never infer it from list order or open status.
3. Create a bug card through `POST /api/cards` with the selected `boardId`, `milestoneId`, backlog `listId`, `title`, `description`, `acceptance`, and `kind: "bug"`. The server assigns the issue number.
4. Do not implement the fix during bug-card creation. After creating the card, report its issue number and wait for `/execute`.
