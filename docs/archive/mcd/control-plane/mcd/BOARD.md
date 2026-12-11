# Command Deck Board Rules

## Resolve board and milestone

- Read the configured port from `.amphion/config.json`.
- Use `GET /api/find` for the compact board map or `GET /api/state` when full state is required.
- If a request names an existing issue/card, use that card's `milestoneId`.
- For new work, use the milestone explicitly named by the operator. If the request does not identify one and multiple milestones are eligible, ask the operator to select one or authorize creating a milestone.
- Do not infer the milestone from order, recency, the `active` Kanban list, or `acceptsNewCards`. Milestone availability is not task selection.

## Card status

`backlog` means scoped but not authorized for implementation; `active` means in progress; `blocked` means unable to proceed; `qa` means awaiting review; `done` means verified and complete. Use list IDs returned by the API, not hard-coded IDs.

New cards belong in Backlog. After `/execute` is authorized, move only the authorized cards to Active through the API. The server assigns issue numbers and IDs.

## API routes

- Read board map: `GET /api/find` (optional `q`, `milestoneId`, `list`, `boardId`)
- Read full state: `GET /api/state`
- Create milestone: `POST /api/milestones`
- Create/update card: `POST /api/cards`, `PATCH /api/cards/{id}`
- Move card: `POST /api/cards/{id}/move`
- Write findings/outcomes: `POST /api/milestones/{id}/artifacts`
- Write memory event: `POST /api/memory/events`
- Query memory: `GET /api/memory/query?q={prefix}`
- Archive milestone: `DELETE /api/milestones/{id}` (also appends a generated outcomes snapshot)

Never write board state through SQLite, filesystem edits, or a hand-crafted replacement for the API.
