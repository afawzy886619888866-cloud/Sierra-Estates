# Retired Agent Rules & Legacy Workflows Archive

Archived on **2026-12-28** during documentation single-source-of-truth consolidation (zero hard deletions per `RULES.md`).

## Why These Files Were Retired

These files belonged to earlier, superseded agent conventions (the MCD / `.amphion` control-plane protocol, the legacy 4-agent separation model, and standalone IDE rule files that duplicated or contradicted canonical project facts).

| Archived Path | Original Location | Reason Retired |
| --- | --- | --- |
| `dot-agent-workflows/` | `.agent/workflows/` | Legacy MCD workflow prompts (`bug`, `closeout`, `contract`, `docs`, `evaluate`, `execute`, `help`, `remember`); MCD is retired. |
| `dot-agents-workflows/` | `.agents/workflows/` | Duplicate copy of the retired MCD workflow prompts. |
| `clinerules` | `.clinerules` | Standalone legacy Cline instruction file replaced by root canonical docs. |
| `cursorrules` | `.cursorrules` | Legacy Cursor root rule file replaced by `.cursor/rules/sierra.mdc` pointer. |
| `agent-separation.md` | `.agents/rules/agent-separation.md` | Superseded legacy 4-agent separation rules replaced by `agents/lanes.json`, `agents/fleet.json`, `OWNERS.md`, and `.github/agents/roster.yml`. |

## Current Single Source of Truth

All AI agents and contributors now read these four files in order:
1. [`PROJECT.md`](../../../PROJECT.md) — canonical system identities ("The system, in facts").
2. [`BRAIN.md`](../../../BRAIN.md) — live generated system state (never edit by hand).
3. [`RULES.md`](../../../RULES.md) — non-negotiable rules and CI guards.
4. [`AGENTS.md`](../../../AGENTS.md) — PR lanes, ownership areas, and verification checks.
