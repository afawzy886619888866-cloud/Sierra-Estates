<<<<<<< HEAD
# Retired Agent Rules & Legacy MCD Workflows Archive

These files were archived (never deleted, per `RULES.md`) on 2026-12-28 during the canonical documentation consolidation.

## Why These Files Were Retired

- **`dot-agent-workflows/`** (formerly `.agent/workflows/`) and **`dot-agents-workflows/`** (formerly `.agents/workflows/`): Legacy MCD / Amphion command workflows (`bug.md`, `closeout.md`, `contract.md`, `docs.md`, `evaluate.md`, `execute.md`, `help.md`, `remember.md`) that depended on the retired `.amphion/` control plane and port `8888` Command Deck.
- **`.clinerules`** and **`.cursorrules`**: Legacy root-level IDE instruction copies superseded by the canonical 4-file architecture (`PROJECT.md`, `BRAIN.md`, `RULES.md`, `AGENTS.md`) and `.cursor/rules/sierra.mdc`.
- **`agent-separation.md`** (formerly `.agents/rules/agent-separation.md`): Legacy 4-agent model (`OpenClaw Architect`, `Vertex Omni Agent`, `Concierge`, `Deployment Agent`) replaced by the 4 PR lanes (`agents/lanes.json`), 7 domain fleet agents (`agents/fleet.json`), and 7 owner domains (`.github/agents/roster.yml`).

## Where Active Instructions Live Now

1. `PROJECT.md` — Canonical System Definition ("The system, in facts").
2. `BRAIN.md` — Generated live system state (rebuilt via `scripts/brain/build.mjs`).
3. `RULES.md` — Non-negotiable engineering and operational rules.
4. `AGENTS.md` — PR lanes, ownership areas, and working agreement.
=======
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
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
