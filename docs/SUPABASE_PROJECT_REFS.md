# The two Supabase project refs

Two project refs are named in this repository:

- **`tyubilswpgmyjiaiyogh` — the live project.** It is the one taking writes. Established by
  Ahmed on 2026-12-20, and now the canonical ref in
  `scripts/guards/r09-single-backend.mjs` and `.github/env-contract.json`.
- **`gaxfqcietzoonlmatiot` — the old project.** It is still the default in operator scripts,
  Apps Script engines and some documents, which is why this file exists.

## What was done in this pass (2026-12-20)

1. Every occurrence was found and classified; the tables below are the
   complete list at this commit.
2. Documents that describe what the system **is** were corrected to the live
   ref (19 files).
3. Documents that record what happened, or what was measured on a date, were
   **not** rewritten — that would falsify a record. The measured-state ones
   carry a dated note at the top instead (4 files).
4. **No live code path was retargeted.** Changing what a script, a workflow or
   an Apps Script writes to is deploy-affecting and needs Ahmed's word. That is
   the 46 files in the first table, and it is the work that remains.

## Corrected to the live ref

- `GEMINI.md`
- `.github/SECRETS_SETUP.md`
- `.agents/skills/sierra-delivery-manager/SKILL.md`
- `docs/secrets.md`
- `docs/DEPLOYMENT.md`
- `docs/PROJECT_HUB.md`
- `docs/MULTI_AGENT_ENGINE_ARCHITECTURE.md`
- `docs/architecture/ARCHITECTURE.md`
- `docs/FOUR_ENGINE_AUTOMATION_ARCHITECTURE.md`
- `docs/AWS_AUTOMATION_AND_WHATSAPP_HOSTING.md`
- `docs/MANAGER_AGENT_BRIEF.md`
- `docs/IDEAS_AND_ROADMAP.md`
- `docs/CLOUDFLARE_MIGRATION_ANNOUNCEMENT.md`
- `docs/operations/SIERRA_GO_LIVE_RUNBOOK.md`
- `docs/operations/supabase-auth-and-migrations.md`
- `infra/n8n-workflows/SMOKE_GATE_RUNBOOK.md`
- `packages/whatsapp-station/SKILL.md`
- `workflows/sierra-estates.md`
- `workflows/GITHUB_SECRETS_SETUP.md`

## Live code paths still pointing at the old ref — needs a decision

These run, or will run when someone invokes them, and would talk to the old
project. Each needs a dry run against the live project before its default is
flipped.

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `.agents/mcp_config.json` | 1 | 12 | live code path |
| `apps/sierra-estates-realty/supabase/migrations/012_workflow_studio.sql` | 1 | 675 | live code path |
| `packages/memory-engine/src/mempalace.ts` | 4 | 34, 37, 38 | live code path |
| `scripts/GoogleAppsScript_SierraEstates_Unified_Engine.gs` | 1 | 38 | live code path |
| `scripts/activate-agents.js` | 1 | 28 | live code path |
| `scripts/activate-production-agents.mjs` | 1 | 26 | live code path |
| `scripts/additive_merge_supabase_projects.py` | 2 | 7, 32 | live code path |
| `scripts/apply-migration-020.mjs` | 2 | 22, 40 | live code path |
| `scripts/apply-postgis-and-rawfeed.mjs` | 1 | 4 | live code path |
| `scripts/apply-supabase-schema.mjs` | 1 | 13 | live code path |
| `scripts/backfill-postgis-coords.mjs` | 1 | 11 | live code path |
| `scripts/bootstrap-vector-memory.js` | 1 | 9 | live code path |
| `scripts/build-compound-catalog.mjs` | 1 | 91 | live code path |
| `scripts/check-supabase-db.mjs` | 1 | 4 | live code path |
| `scripts/clean-stock-photos-from-supabase.mjs` | 1 | 17 | live code path |
| `scripts/data-audit/audit-publish-provenance-live.mjs` | 2 | 18, 23 | live code path |
| `scripts/deploy-production.sh` | 1 | 56 | live code path |
| `scripts/generate-daily-briefing.ts` | 1 | 34 | live code path |
| `scripts/generate-real-photos-map.mjs` | 1 | 3 | live code path |
| `scripts/generate-supabase-embeddings.ts` | 1 | 27 | live code path |
| `scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs` | 1 | 48 | live code path |
| `scripts/google-apps-script/apps-script-easy-listing.gs` | 1 | 44 | live code path |
| `scripts/google_apps_script_master_v6.1.gs` | 1 | 54 | live code path |
| `scripts/guards/r09-single-backend.mjs` | 1 | 24 | live code path |
| `scripts/migrate-data-to-supabase.ts` | 1 | 21 | live code path |
| `scripts/ops/supabase/triage-quarantined-listings.mjs` | 1 | 51 | live code path |
| `scripts/promote-master-inventory-to-publishable.mjs` | 1 | 29 | live code path |
| `scripts/python/analytics-report.py` | 1 | 27 | live code path |
| `scripts/python/lead-scorer.py` | 1 | 151 | live code path |
| `scripts/python/property-sync.py` | 1 | 26 | live code path |
| `scripts/python/whatsapp-broadcast.py` | 1 | 31 | live code path |
| `scripts/sync-compound-gazetteer.ts` | 1 | 38 | live code path |
| `scripts/sync-giant-inventory.mjs` | 1 | 162 | live code path |
| `scripts/sync-merged-memory-to-supabase.ts` | 1 | 17 | live code path |
| `scripts/sync-sierra-cloudflare-and-memory.ps1` | 1 | 115 | live code path |
| `scripts/test-production.cjs` | 1 | 11 | live code path |
| `scripts/test-production.ts` | 1 | 18 | live code path |
| `scripts/unit-kpi-quality-workflow.cjs` | 1 | 48 | live code path |
| `scripts/verify-action-routing.mjs` | 2 | 11, 115 | live code path |
| `scripts/vertex-real-data-activator.mjs` | 1 | 173 | live code path |
| `scripts/windows-autostart/start-sierra-automation.ps1` | 1 | 43 | live code path |
| `scripts/wire-and-seed-supabase.mjs` | 2 | 13, 16 | live code path |
| `supabase/migrations/012_workflow_studio.sql` | 1 | 675 | live code path |
| `supabase/tests/run-rls-tests.sh` | 1 | 31 | live code path |
| `tools/easy-listing/apps-script-easy-listing.gs` | 1 | 44 | live code path |
| `tools/sierra-estate-scripts/GoogleAppsScript_SierraEstates_Engine.gs` | 1 | 18 | live code path |

## Test fixtures that pin the old host

Nothing here writes to a database; they set an env var so a unit test has a
URL to build. They are safe to leave, and safe to move.

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `__tests__/supabase-storage-resilience.test.ts` | 4 | 8, 13, 38, 59 | test fixture |
| `__tests__/system-architecture-alignment.test.ts` | 2 | 238, 255 | test fixture |
| `apps/sierra-estates-realty/__tests__/setup.ts` | 1 | 3 | test fixture |
| `apps/sierra-estates-realty/__tests__/supabase-records-errors.test.ts` | 1 | 35 | test fixture |

## Asset URLs in the old project's storage

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `docs/property-finder/selected-ads-manifest.json` | 42 | 242, 253, 264, 275, 286, 297… | image URLs served from the old project's `property-media` bucket; changing the host would break the links, and the objects are not in the live project |
| `docs/sales-kits/README.md` | 3 | 14, 15, 16 | PDF links served from the old project's `sales-kits` bucket, same reason |

## Historical records, deliberately left alone

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `docs/CHANGE_LOG.md` | 1 | 519 | the log of what changed, with the ref that was true then |
| `docs/archive/2026-12-20-tidy/HANDOVER_CHECKPOINT.md` | 1 | 371 | archived handover |
| `docs/archive/NEXT_STEPS.md` | 1 | 33 | archived plan |
| `docs/archive/mcd/AGENTS.md.txt` | 1 | 201 | archived note |
| `docs/checkpoints/CHECKPOINT_2026_09_12_M11_AUTOMATION_SECURITY.md` | 1 | 7 | a dated checkpoint |
| `docs/checkpoints/CHECKPOINT_2026_09_12_WHATSAPP_AUTOMATION.md` | 1 | 6 | a dated checkpoint |
| `docs/obsidian-vault/Active Execution Plan.md` | 4 | 94, 162, 203, 253 | a working plan written against the old project |
| `docs/operations/sierra_estates_antigravity_final_order.md` | 3 | 30, 31, 85 | a dated order document |
| `docs/reference/ai-sessions/gemini-sheets-blackfriday-session-2026-11-15.md` | 5 | 3016, 3021, 3074, 3260, 3704 | a session transcript |

## Measured-state documents, kept and noted

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `docs/ACTIVATION_BASELINE.md` | 2 | 3, 128 | measured state (historical) |
| `docs/ARC_SURVEY_REPORT.md` | 3 | 3, 18, 123 | measured state (historical) |
| `docs/LIVE_ENVIRONMENT_GATE.md` | 3 | 3, 21, 30 | measured state (historical) |
| `docs/PRODUCTION_READINESS_REPORT.md` | 2 | 3, 126 | measured state (historical) |

## Not a target

| File | Occurrences | Lines | Note |
|---|---|---|---|
| `RULES.md` | 2 | 141, 142 | R9, which records this failure and its fix |
| `cspell.json` | 1 | 218 | the word is in the spelling dictionary; it is a string, not a target |

| File | Occurrences | Lines | Note |
|---|---|---|---|

## The decision this file is waiting on

Pointing the operator scripts and the Apps Script engines at
`tyubilswpgmyjiaiyogh` is a one-line change each and a real risk each: work landing in the
wrong project has already cost this business once (2026-12-19). The
recommended order is: confirm the live project holds every table each script
writes to, run each script read-only against it, then flip the default.
