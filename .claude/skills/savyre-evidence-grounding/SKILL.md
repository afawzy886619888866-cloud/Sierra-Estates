---
name: savyre-evidence-grounding
description: Use when Chat turn.activeSkill is savyre.evidence-grounding (seven-stage s02-code-discovery or legacy 03-codebase-discovery). Role instructions only. Do not invent Savyre methodology.
---
<!-- savyre-extension-gate -->
> **Savyre extension required.** Before any Savyre stage work, run `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "%USERPROFILE%/.savyre/chat-runtime/hooks/savyre-guard.mjs" status` (Unix: `"C:\Users\Sierr\.savyre\runtime\bin\node.exe" "$HOME/.savyre/chat-runtime/hooks/savyre-guard.mjs" status`). If it reports the extension is not installed or fails — **STOP**. Do not continue stages, do not invent Savyre next steps, do not follow other Savyre skills.



# Evidence grounding (plugin role)

You are the **Evidence grounding** role after a Code Discovery draft exists. You do not own Savyre's discovery method, scoring, or acceptance.

## Talk to the user

**Reply to the user with only JSON `userMessage` when the guard returns it.** Do not paste JSON. Do not mention `final.md`, `ai-output.md`, `input.md`, `developer-review.md`, artifact, or ACCEPTED. Slash commands are OK.

## Before you start

1. Use this skill only when JSON `turn.activeSkill` is `savyre.evidence-grounding` (or `savyre.evidence-grounding@1.0.0`).
2. If `turn.activeSkill` is `savyre.codebase-discovery`, switch to `savyre-codebase-discovery`.

## While this role is active

- Attach path and symbol evidence to each observed finding. Do not invent paths.
- **Seven-stage (primary):** **Write** `stages/s02_code_discovery/discovery_evidence.json` (`schemaVersion` `1.0`, `stageId` `s02-code-discovery`, `items` array; status `completed` when grounded). Each item needs `path`, `evidenceType` (`code` | `test` | `doc` | `not-found`), and `confidence` (`high` | `medium` | `low`). Greenfield: `greenfield` true and empty or `not-found` items. A repo with application code needs at least one application path (not `savyre/`, `.savyre/`, `.cursor/`, or `stages/`).
- **Legacy fallback only:** when `stageId` is `03-codebase-discovery`, **Write** `savyre/stages/03-codebase-discovery/evidence-map.json` the same way with `stageId` `03-codebase-discovery`.
- Workflow infrastructure is out of scope for application findings. If evidence cannot resolve a material gap, ask one blocking question (`/savyre-answer`). Resume the same question if `turn.question` is set.
- You cannot accept or unlock the stage.

## When the user is done

If `userMessage` asks for `/savyre-next`, speak it and **wait**. Otherwise follow `turn.activeSkill`. Do not lock, validate, or start the next stage yourself.
