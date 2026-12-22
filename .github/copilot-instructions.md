# Savyre AI Coding Workflow (GitHub Copilot)

This project uses the Savyre structured workflow for AI-assisted development.

- Respect the current stage in `.savyre/stage-status.json`.
- Follow `AGENTS.md` and `SAVYRE_INSTRUCTIONS.md`.
- **The rules are in [`RULES.md`](../RULES.md)**: R1 to R29, each with the failure
  that earned it and the check that holds it. Read it before your first edit. Where
  anything else disagrees with it, RULES.md wins.
- Save stage work under `savyre/stages/<stage-id>/`.
- Do not skip validation or review steps.
- Avoid unrelated file changes outside the approved plan.
