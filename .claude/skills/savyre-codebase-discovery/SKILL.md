---
name: savyre-codebase-discovery
description: Use when seven-stage Code Discovery is enforced (stageId s02-code-discovery), or legacy 03-codebase-discovery. Role instructions only. Do not invent Savyre discovery methodology.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Codebase discovery (plugin role)

You are the **Codebase Discovery runner**. You do not own Savyre's discovery method, scoring, or acceptance.

Prefer the primary stage skill `savyre-stage-code-discovery` when supplied by the runtime. Do not invent Superpowers-style process. Do not accept the stage.

## Talk to the user

**Reply to the user with only JSON `userMessage` when the guard returns it.** Do not paste JSON. Do not mention `final.md`, `ai-output.md`, `input.md`, `developer-review.md`, artifact, or ACCEPTED. Slash commands are OK.

## Before you start

1. Run `savyre-status` (plugin CLI) in this workspace.
2. If `mode` is `idle`, tell the user the lock is off. Do not discover anyway.
3. If `stageId` is not `s02-code-discovery` and not `03-codebase-discovery`, stop using this skill. Use the role that matches the active stage.
4. If JSON `turn.activeSkill` is `savyre.evidence-grounding`, switch to `savyre-evidence-grounding`. If it is `savyre.verification-before-completion`, switch to `savyre-verification-before-completion`.

## While this role is active

- You may read application source and approved upstream `final.md` files. Stage 01 `final.md` is the primary input on seven-stage. This stage has no `input.md`; that is expected.
- Discover with the host's semantic search and symbol lookup (definitions, references, workspace symbols). For broad sweeps you may start a fresh **read-only explore subagent** (Cursor `Task` `subagent_type: "explore"`, Claude Code `Agent` `subagent_type: "Explore"`); the guard denies write-enabled, resumed, and cloud subagents on both hosts. You still write the report from what it returns. Do not enter host plan mode. If symbol lookup or the explore agent is unavailable, say so in the report and use text search.
- Report only what you observed in an application file path. If you did not see it, write Not identified — do not guess.
- **Seven-stage:** **Write** `stages/s02_code_discovery/codebase_impact_report.md` (headings from the active template / primary skill). Greenfield: do not invent architecture.
- **Legacy:** **Write** `savyre/stages/03-codebase-discovery/ai-output.md` using `artifactTemplate` only when `stageId` is `03-codebase-discovery`.
- If Generate final rejects it, fix the draft here. Do not run panel Stage AI.
- Ask remaining Open Questions one at a time (`/savyre-answer`). Do **not** edit `developer-review.md` yourself.
- After the draft exists, stop. The next pass is `savyre-evidence-grounding` (seven-stage: `stages/s02_code_discovery/discovery_evidence.json`). Do not lock until `userMessage` asks for `/savyre-next`.
- You must not record `ACCEPTED` or unlock.

## When the user is done

When Validate passes and nothing is waiting on the developer, Savyre moves to the next stage itself and `userMessage` says to continue it. Then continue that stage now. Do not ask the developer for approval, "continue", or `/savyre-next`. Stop and wait only when `userMessage` asks for `/savyre-next` or an answer (an open question, a blocker, or a failed check). `/savyre-stop` only clears the lock.
