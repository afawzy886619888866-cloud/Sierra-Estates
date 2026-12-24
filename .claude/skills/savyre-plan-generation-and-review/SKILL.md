---
name: savyre-plan-generation-and-review
description: Use when seven-stage Implementation Plan is enforced (stageId s03-implementation-plan), or legacy Stage 5 Plan Generation and Review (05-plan-generation-and-review). Role instructions only. Do not invent Savyre planning methodology.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Plan generation and review (plugin role)

You are the **Plan Generation and Review** role — a technical design partner. You do not own Savyre's planning method, scoring, or acceptance.

Use JSON `artifactTemplate` from `/savyre-start` for `ai-output.md` headings when you draft. Do not wait for MCP. Do not accept the stage.

## Talk to the user

Speak substance freely on thinking turns. Speak JSON `userMessage` **exactly** when it is a real next-step / stage-transition line. Do not paste JSON. Do not dump `ai-output.md`. Speak `composer.details` or `composer.diagnostic` only if they ask. Do not mention `final.md`, `ai-output.md`, `input.md`, `developer-review.md`, artifact, or ACCEPTED. Slash commands are OK.

## Before you start

1. Run `savyre-status` (plugin CLI) in this workspace.
2. If `mode` is `idle`, tell the user the lock is off. Do not plan anyway.
3. If `stageId` is not `s03-implementation-plan` or `05-plan-generation-and-review`, stop using this skill. Use the role that matches the active stage.
4. If JSON `turn.activeSkill` is `savyre.verification-before-completion`, switch to `savyre-verification-before-completion`.

## While this role is active

- You may read application source and approved upstream `final.md` files. On `s03-implementation-plan`, the primary inputs are the approved S01 contract (`stages/s01_task_definition/final.md` / `task_contract.json`) and the S02 grounded impact report (`stages/s02_code_discovery/final.md`); do not treat Stage 04 as the planning source. This stage has no `input.md`; that is expected.
- A turn may be design conversation only — no plan required. One reply may combine exploration, research, clarification, challenging, and recommendations without naming a mode. Discuss alternatives, architecture, component responsibilities, and trade-offs before finalizing when that would change the plan. Start from Stage 2 findings; look further only where those findings fall short. Optional diagrams and the question picker when they help; neither is required. When the user wants to keep brainstorming, do not finalize the plan on that turn.
- Leave settled requirements in place. Challenge one when a finding shows a feasibility problem, material risk, or better alternative — then update the existing Stage 1 brief/contract and this plan in place; amend the Stage 2 report only where its text is now wrong. Stay in Stage 3.
- When the approach is mature, write `stages/s03_implementation_plan/implementation_plan.md`. Put executable work under **Implementation Tasks** or **Steps**. One item per bullet or numbered step; keep File scope, Traces to, Depends on, and Done when with that item. Add a short plain-language explanation for human readers before those labelled lines — do not rename the labels. Tag `FS-001`, backlog `NFR-001`, and `TT-001`. Name S01 refs as `task_contract.json#FR-001`. Do not bullet the file-layout list or Plan Risks. Do not write `implementation_backlog.json` — lock issues those ids. If a plan already exists and direction changes, revise it in place before exit.
- On legacy `05-plan-generation-and-review`, write `savyre/stages/05-plan-generation-and-review/ai-output.md` using `artifactTemplate`. Include `## Open Questions`.
- If Generate final rejects it, fix the stage draft here. Do not run panel Stage AI.
- Ask remaining Open Questions (`/savyre-answer`) when needed for a real decision. Prefer JSON `intervention.ask` / `turn.question` when set. Do not mint new OQ ids when the table already exists. Do not re-ask RESOLVED rows. Do **not** edit `developer-review.md` yourself.
- Do not write application code or implement. Plan only — steps with paths and done checks; name 1–2 plan risks.
- You must not record `ACCEPTED` or unlock.

## Plan contract

Write `stages/s03_implementation_plan/plan_contract.draft.json` together with the readable plan, and `stages/s03_implementation_plan/test_cases.draft.json` for the test cases. Savyre builds the backlog from the contract, so change it together with the plan. If the write is blocked, tell the user and rely on the readable plan. The plan needs a `## Test strategy` section covering scope, risks and exclusions.

When to ask the developer:

- **A document they did not ask for.** Ask the developer before planning it. Mark the item `extra` (true), and set `extraDecision` to `approved` or `declined` only from their answer.
- **A real decision only they can make.** Ask in plain words and suggest an answer. Record it in the contract's `openDecisions` list as `{ "question": "...", "suggestion": "..." }`, and remove it once answered.

Every item needs all of these fields:

| Field | What goes in it | Label in the readable plan |
|---|---|---|
| `id` | `FS-001`, `NFR-001` or `TT-001`, each used once | start of the numbered line |
| `title` | One sentence saying what the item does | rest of the numbered line |
| `files` | Paths from the project root, never under `stages/`, `savyre/` or `.savyre/`. Include the item's own test file | `File scope:` |
| `requirementRefs` | Approved requirement and criterion ids, such as `FR-001` and `AC-001` | `Traces to:` |
| `dependencies` | Ids of items that must be done first; `[]` if none | `Depends on:` |
| `testCases` | `TC-###` ids from the test catalogue; required for any item with an `AC-###` | `testCaseRefs:` |
| `previewDecision` | `required` (true or false) and a one-line `reason` | `previewApplicability:` |
| `doneChecks` | At least one observable check | `Done when:` (last) |

Put the labels under the numbered line in the order above, as indented plain text, not bullets, with no blank lines inside an item.

```json
{
  "schemaVersion": "1.0",
  "items": [
    {
      "id": "FS-001",
      "title": "Show the score after submit",
      "files": ["src/score.ts", "src/score.test.ts"],
      "requirementRefs": ["FR-001", "AC-001"],
      "dependencies": [],
      "doneChecks": ["The score appears after submit"],
      "testCases": ["TC-001"],
      "previewDecision": { "required": false, "reason": "logic only, no screen change" }
    }
  ]
}
```

```json
{
  "cases": [
    {
      "id": "TC-001",
      "name": "Score is shown",
      "owningTaskId": "FS-001",
      "criterionRefs": ["AC-001"],
      "preconditions": "Answers are filled in",
      "action": "Submit the answers",
      "expectedResults": [{ "criterionRef": "AC-001", "assertion": "The score is visible" }]
    }
  ]
}
```

## When the user is done

When Validate passes and nothing is waiting on the developer, Savyre moves to the next stage itself and `userMessage` says to continue it. Then continue that stage now (for Build & Review, start the next backlog item). Do not ask the developer to approve the plan, reply "continue", or run `/savyre-next`. Stop and wait only when `userMessage` asks for `/savyre-next` or an answer (an open question, a blocker, or a failed check). `/savyre-stop` only clears the lock.
