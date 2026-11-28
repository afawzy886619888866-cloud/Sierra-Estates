# Sierra Estates MCD Guardrails

These guardrails govern work performed through Micro-Contract Development (MCD).

## Phase boundaries

- EVALUATE is read-only research. Do not edit project files or write board artifacts in this phase.
- CONTRACT persists the evaluated findings and authors milestone-bound contract cards through the Command Deck API. Do not implement.
- EXECUTE implements only explicitly authorized cards and their approved file scope.
- CLOSEOUT verifies acceptance and records outcomes through the API.
- Never chain phases. At each phase boundary, present the result and wait for authorization for the next phase.
- Do not request approval for routine inspection, tests, or other actions already inside the authorized phase.

## Scope and evidence

- Read the canonical command document for the current phase before acting.
- Treat each contract card as an isolated context window. Do not expand its approved paths or acceptance criteria.
- Use repository, test, and Command Deck evidence. Do not invent findings or report side effects as successful when they failed.
- If a required command document, API, milestone, or contract is unavailable, state the concrete blocker and stop.

## Command Deck write boundary

- Resolve the port from `.amphion/config.json` and use `http://127.0.0.1:{port}`.
- All board, card, milestone, artifact, and memory writes must use the Command Deck API.
- Never write directly to SQLite, legacy `state.json`, or runtime files as a substitute for an API write.
- `.amphion/command-deck/`, `.amphion/memory/`, and other local runtime state must remain ignored and untracked.
- Use `GET /api/find` or `GET /api/state` to resolve IDs. The server assigns issue numbers and artifact revisions.
- Findings and outcomes are immutable API artifacts; create a new revision rather than editing or deleting one.

## Milestones and authorization

- Reuse the milestone bound to a referenced card. For new work, use the milestone the operator explicitly names.
- If no milestone is named and more than one is eligible, present choices instead of inferring from order, recency, or open status.
- A user request to fix code starts research, not implementation. Implementation requires a scoped card and explicit `/execute` authorization.
- Keep secrets, credentials, personal data, and unrelated work out of cards and artifacts.
