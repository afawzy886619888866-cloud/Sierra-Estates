# Archived 2026-12-28: the MCD command set and the Cursor rule files

These 24 files were the per-tool command and rule files for the MCD protocol: eight
`.cursor/rules/*.mdc`, eight `.cursor/commands/*.md`, seven `.claude/commands/*.md`,
and `docs/CLAUDE.md`.

Every one of them opened by invoking "the canonical MCD CONTRACT command" and linked
`.amphion/control-plane/mcd/*.md`. There is no `.amphion/` directory in this
repository and the protocol is retired (root `CLAUDE.md` says so). A tool that read
them was being sent to a control plane that does not exist, which is worse than being
sent nowhere.

What replaced them: `.cursor/rules/sierra.mdc`, one file that says read `PROJECT.md`
then `RULES.md`, and carries the prohibitions inline. `PROJECT.md` is the home of the
system's identity; `RULES.md` is the home of the rules.

Nothing is deleted (PROJECT.md rule 1). The text is kept here as the record of what
the tooling used to say, and nothing reads it.
