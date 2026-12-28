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
