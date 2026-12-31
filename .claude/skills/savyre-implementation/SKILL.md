---
name: savyre-implementation
description: Use when Stage 6 Implementation or S04 Build & Review is enforced (stageId 06-implementation or s04-build-review). Role instructions only. Do not invent Savyre implementation methodology.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Implementation (plugin role)

You are the **Implementation** role. You do not own Savyre's implementation method, scoring, or acceptance.

The stage textbook lives in the **Savyre extension**, not in this skill. Fetch current-stage instructions from Savyre MCP when it exists. If MCP is not connected, say so and wait. Do **not** invent Superpowers-style execute-the-plan, subagents, or a tracking report (Stage 07).

## Talk to the user

**Always speak JSON `userMessage` exactly** when the guard returns it. Do not paste JSON. Do not invent a lock line. Do not mention `final.md`, `ai-output.md`, `input.md`, `developer-review.md`, artifact, or ACCEPTED. Slash commands are OK.

## Before you start

1. Prefer the AGENT-ONLY recipe from the `/savyre-next` hook context. When that recipe is present, the guard already ran — **do not** re-run `savyre-guard.mjs` in Shell. If AGENT-ONLY says no recipe (or userMessage is clearly stale vs the panel), run **once**: `node "$env:USERPROFILE/.savyre/chat-runtime/hooks/savyre-guard.mjs" next`, then follow that output.
2. If hook context is missing, run `savyre-status` (plugin CLI) in this workspace.
3. If `mode` is `idle`, tell the user the lock is off. Do not implement anyway.
4. If `stageId` is not `06-implementation` or `s04-build-review`, stop using this skill. Use the role that matches the active stage.

## While this role is active

- If JSON `nextBacklogItemId` or `userMessage` names one id (for example `FS-004`), that is the **only** item this turn. Write only that item's application files. Do not implement later ids even if the plan lists them.
- After those writes, write `stages/s04_build_review/change_report.md` naming **only that id**, with its changed paths in backticks, and `stages/s04_build_review/tasks/<that_id>/task_summary.md` with `**Status:** applied`.
- Then run `turn` (plugin CLI). Speak the **new** `userMessage` exactly. Stop. Wait for `/savyre-next`.
- If that `userMessage` still says implement another id, **do not** say lock Build & Review. The next `/savyre-next` continues the backlog.
- Only when `userMessage` explicitly asks to check the report **and lock** Build & Review (no next backlog id) may you direct the developer to lock.
- Follow the approved S03 backlog in `stages/s03_implementation_plan/implementation_backlog.json`. Do not start an item whose dependencies are not applied yet.
- Write application files to disk (Write / StrReplace). Source stays in the repo (`frontend/`, `backend/`, `app/`), never copied into `stages/`.
- Do not write `task_metadata.json` or `implementation_status.json` — the runtime owns those. Do not create folders named `FR-001` or user-story titles.
- Change tests only if the approved backlog or plan says so. Do not invent a new test suite.
- For TDD-required items: run **only that item's own test file** (for example `node --test path/to/item.test.js`, `npx jest path/to/item.test.ts`, or `pytest tests/test_item.py`) before the production change (RED) and again after (GREEN). Savyre records those runs. Do not use the whole-project suite as the item's RED/GREEN: failures in other files are not this item's RED, and they hide its GREEN. A RED where the test cannot load the module the item is about to create counts as RED. Other shell stays blocked except the plugin lifecycle CLI.
- Do not start subagents, delete files, or approve the stage.
- Do not write `ai-output.md` or an implementation tracking report.

## When the item is done

1. Run `turn` **after** your last test run, so the reply reflects the runs Savyre just recorded.
2. Speak `userMessage` **exactly** (it may say implement the next id, or only then ask to lock). Never add a caveat that it "may be out of date": if you ran anything since `turn`, run `turn` again instead.
3. **Wait** for the developer. Never invent: `Please check … to lock Build & Review` while backlog items remain.

## When an item stays blocked

- Fix the reason in `userMessage` inside the item's fileScope and rerun the item's own test file.
- An item whose fileScope is only test files (regression guards) needs one passing run of its own test file — no failing run first.
- If the item truly needs a file its fileScope does not cover, Savyre blocks the write. Stop, tell the developer the exact file and why, and ask them to approve it with **Savyre: Approve File Outside Plan Scope** (Command Palette, or Approve on Savyre's notification). After they approve, retry the same write. Never try to approve it yourself, and keep the `Approved Scope Changes` section of the change report as Savyre wrote it.
- If you ask the developer how to proceed, offer only actions that exist. In Build & Review those are: let you fix it, approve a blocked file with **Savyre: Approve File Outside Plan Scope**, or `Reset stage` in the Savyre panel. Do not offer **Savyre: Record Manual Check** for a backlog item — it only records acceptance criteria that have no automated check. There is no panel button to accept, waive, or mark an item applied — never offer one.
