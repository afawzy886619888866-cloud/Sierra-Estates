# HELP

Use this document and `MCD_PLAYBOOK.md` as the canonical MCD help sources.

- **EVALUATE** researches a request and presents findings; it does not edit source files or write a findings artifact.
- **CONTRACT** persists the findings and creates milestone-bound, testable cards through the Command Deck API.
- **EXECUTE** implements only explicitly authorized cards and their approved paths.
- **CLOSEOUT** verifies acceptance and records outcomes.
- **REMEMBER** records a memory checkpoint without changing phase.
- **BUG** creates a bug card through the API in an explicitly selected milestone; it does not implement the fix.
- **DOCS** derives project strategy documents from source context, then waits for `/evaluate`.

At phase boundaries, report the result and request the next phase once. Do not ask for approval for every read, test, or command already inside the authorized phase. If the board, milestone, contract, or API is ambiguous or unavailable, state the blocker and stop.
