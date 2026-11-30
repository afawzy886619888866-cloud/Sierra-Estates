# Micro-Contract Development Playbook

MCD moves work through four isolated phases. Each phase has one canonical command in `mcd/`.

| Phase | Purpose | Canonical output | Handoff |
|---|---|---|---|
| EVALUATE | Inspect the request and gather evidence | Findings presented in chat; optional phase-intent memory via API | Stop and request `/contract` |
| CONTRACT | Turn findings into bounded, testable work | Findings artifact and milestone-bound cards via API | Stop and request `/execute` |
| EXECUTE | Implement approved cards only | Code and exact validation results | Stop and request `/closeout` |
| CLOSEOUT | Verify and record completed work | Outcomes and final card/milestone state via API | Report completion |

## Operating sequence

1. Read the current phase command before acting.
2. Read `.amphion/config.json`, then query the Command Deck with `GET /api/find` or `GET /api/state`.
3. Bind work to an explicitly identified milestone. Reuse a referenced card's milestone. If the task does not name one and multiple candidates exist, ask the operator to choose; never select by list order or by `acceptsNewCards` alone.
4. When an issue number is known, read its handoff with `GET /api/memory/query?q=task.{issueNumber}.handoff`.
5. Keep research, contract, execution, and closeout separate. Do not repeatedly request approval for reads or checks inside an authorized phase.

## Artifact timing

- EVALUATE presents findings and waits; it does not persist the findings artifact.
- CONTRACT writes the canonical `findings` artifact, then creates or updates the contract cards.
- EXECUTE records exact verification results in its handoff; it does not write the final `outcomes` artifact.
- CLOSEOUT writes the detailed `outcomes` artifact. Archiving through `DELETE /api/milestones/{id}` also creates a generated outcomes snapshot; do not mistake that API behavior for a failed or missing write.

## Command Deck

All board changes go through the local HTTP API. Do not edit the runtime database or `state.json` directly. Use server-assigned IDs and issue numbers. See [BOARD.md](./mcd/BOARD.md) for lookup, milestone, and status rules.
