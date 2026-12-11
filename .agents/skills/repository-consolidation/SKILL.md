---
name: repository-consolidation
description: Evidence-led consolidation of overlapping repository components, workflows, branches, or data paths, with explicit user review and approval before any deletion or migration.
---

# Repository Consolidation

Use this skill when asked to reduce duplication or consolidate applications,
packages, services, agents, workflows, documentation, branches, or data paths.
It is for deliberate, evidence-based consolidation—not routine feature work or
general cleanup.

## Non-negotiable safeguards

- “Consolidate” is not blanket permission to delete, migrate, merge, or rewrite.
- Do not delete, migrate, deprecate, rename, or redirect anything during
  discovery. Do not alter production data, schemas, deployments, branches, or
  pull requests as part of an assessment.
- Preserve unrelated working-tree changes. Inspect the current status and
  follow all applicable repository instructions before editing.
- Do not classify something as unused or redundant based only on a text search,
  age, naming, or a stale document. Verify callers, runtime wiring, tests,
  configuration, deployment paths, and data ownership.
- Never invent evidence. Mark uncertain status as unknown and identify the
  checks needed to resolve it.
- Follow the repository's system-of-record, hosting, secret-handling, and
  package-manager rules. In Sierra Estates, Supabase is authoritative, Google
  Sheets are mirrors, and production uses the existing unified Cloudflare
  Worker.

## Workflow

1. **Set boundaries.** Restate the requested consolidation scope and what must
   remain unchanged. Inspect the worktree status and relevant instructions.
   If the scope is too broad to determine affected systems safely, narrow it
   before proposing changes.
2. **Build an evidence-based inventory.** For each candidate, identify its
   purpose, owners, callers/consumers, interfaces, data, tests, configuration,
   deployment/runtime wiring, and operational dependencies. Compare behavior
   and responsibility, not just filenames or apparent similarity.
3. **Classify candidates.** Recommend one of: keep, combine, migrate,
   deprecate, or remove. Cite the evidence and note gaps. Explain what behavior,
   data, interface, or operational capability must be preserved.
4. **Present a reviewable proposal.** For each proposed change, state the exact
   source and destination, affected assets, expected behavior, dependencies,
   risks, verification plan, and rollback/preservation plan. Keep safe,
   non-destructive observations separate from destructive operations.
5. **Stop at the approval gate.** Before performing any proposed deletion or
   migration, show the exact operation and its consequences, then obtain
   explicit user approval for that operation. Approval for one item does not
   authorize other items. General requests such as “consolidate everything”
   are not approval. If approval is absent or ambiguous, do not proceed with
   the destructive or migration step.
6. **Execute only approved work.** Make the smallest reversible changes in
   verified slices. For migrations, preserve compatibility where needed,
   protect data, and provide a rollback path. For branch or pull-request
   changes, do not force-push, merge, or delete remote refs unless each exact
   action is approved. Run targeted checks after each slice and inspect the
   final diff for unrelated changes.

## Report format

Return a concise inventory of candidates with their evidence and recommended
disposition, followed by a list of proposed operations marked **Needs approval**.
Include the approval decision/status, verification performed, unresolved
uncertainties, and any actions deliberately left untouched. If no safe
consolidation is supported by evidence, say so instead of manufacturing work.
