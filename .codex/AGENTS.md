# ECC for Codex CLI

The identity of this system - the site, the one Worker, the live and the dead Supabase refs, the master sheet and
its tab, and the one migration path - is stated once, in `PROJECT.md` under "The system, in facts". Read it there;
this file adds Codex-specific conventions only.

This supplements the root `AGENTS.md` with a repo-local ECC baseline.

## Repo Skill

- Follow repository-specific conventions in the root `AGENTS.md` and `CONTRIBUTING.md`.
- Keep user-specific credentials and private MCPs in `~/.codex/config.toml`, not in this repo.

## MCP Baseline

Treat `.codex/config.toml` as the default ECC-safe baseline for work in this repository.
The generated baseline enables GitHub, Context7, Exa, Memory, Playwright, and Sequential Thinking.

## Multi-Agent Support

- Explorer: read-only evidence gathering
- Reviewer: correctness, security, and regression review
- Docs researcher: API and release-note verification

## Workflow Files

- No dedicated workflow command files were generated for this repo.

Use these workflow files as reusable task scaffolds when the detected repository workflows recur.