# The gap list: every mistake, and whether a check has ever caught it

One table. Every mistake we have a record of, the rule that now covers it or
NONE, and whether that check has ever been seen to fail. The last column is the
one that matters: a check nobody has watched fail reports as a pass, and that is
the through-line of 2026-12-22.

States in the last column:

- **red, real** — it failed on something that actually happened.
- **red, plant** — someone broke the rule on purpose, watched it fail, put it back.
- **unproven** — it has only ever been green.

## Today's failures

| Mistake | Where | Covered by | Ever seen failing |
|---|---|---|---|
| Ingest slot skipped itself on a 12-hour dedupe guard on a once-a-day job | `app/api/cron/dispatch/[job]/route.ts:392` via `hasRecentSuccess` | NONE | - |
| Research sweep exited 0 with no run_id | `app/api/cron/research-sweep/route.ts` | R34 `r34-cron-records-its-run` (this change) | red, plant |
| finishRun ran out of budget and wrote nothing | `lib/server/automation-run.ts` | R36 `r36-run-closes` (this change) | red, plant |
| Deploy gate's empty-sha branch | `.github/workflows/deploy-cloudflare.yml` | R30, which has no guard | unproven |
| Phantom `skippedDuplicate` | `packages/inventory-pipeline/src/orchestrator.ts` | NONE | - |
| A post-fetch filter ended a paging loop | paging reads | R33 `r33-page-exit-on-filtered-size` | red, plant |
| A broker-sheet sentence became a phone number in 7,042 lead rows | `leads` writes | R35 `r35-phone-is-a-number` (this change) | red, plant |
| The SQL editor was shared between lanes | pull requests | lane guard | red, real (#593) |

## The older record, by rule

| Rule | What it covers | Guard | Ever seen failing |
|---|---|---|---|
| R1 | invented rows on a product surface | r01 | red, plant (a price literal in product code; JSX counts) |
| R2 | contact literals | r02 | red, plant |
| R3 | a failed write answering success | r03 | red, plant |
| R4 | ids from randomness | r04 | red, plant |
| R5 | a bounded read used as a filter | r05 | red, plant |
| R6 | a run that did nothing reporting success | r06 | red, plant |
| R7 | host-local file reads | r07 | red, plant |
| R8 | written-down counts in copy | r08 | red, plant (JSX text only; boundary in RULES.md) |
| R9 | one canonical backend | r09 | red, plant |
| R10 | env names declared | r10 | red, real (a route read HERMES_FOLLOWUP_TOKEN undeclared) |
| R11 | honest run status | r11 | red, plant |
| R12 | locale stylesheets | r12 | red, plant |
| R13 | a PR gated by a check that can attach | r13 | red, real (main was unprotected) |
| R14 | contacts printed in CI | r14 | red, plant |
| R15 | a report's number comes from the system that did the work | none (a unit test) | unproven |
| R16 | idle budget spent on the business | r16 | unproven |
| R17 | a number read before it is reported; the brake | r17 (patch, not landed) | red, plant |
| R18 | nothing re-dated to tomorrow | NONE | - |
| R19 | the published number | r19 | red, plant |
| R20 | the brand name | r20 (exists, wired by another lane) | unproven here |
| R21 | no personal name in a title card | NONE | - |
| R22 | his words are the words | NONE | - |
| R24 | an explanation is a screenshot | NONE | - |
| R25 | never "waiting on you" | NONE | - |
| R26 | taste comes back to him | NONE | - |
| R27 | never change data in bulk to fix a display | NONE | - |
| R28 | the admin is Arabic and English together | NONE | - |
| R29 | never a static image under a live badge | NONE | - |
| R30 | a deploy is not green until the artifact proves it | NONE | - |
| R31 | the bundled migrations are the repo's migrations | r31 | red, plant |
| R32 | a price must be possible for its row | r32 | red, plant |
| R33 (history) | an applied migration is never edited | NONE | - |
| R33 (paging) | a paging loop exits on the raw page size | r33 | red, plant |

Two numbering faults, recorded rather than fixed here: R33 is used twice, for
migration history and for paging; and R23 does not exist.

## Counts

- Mistakes with a check that has failed for real: 3 (R10, R13, lane guard).
- Rules whose check has failed on a planted break: 20.
- Rules with no mechanical check: 13 (R15, R17 pending, R18, R21, R22, R24-R30,
  R33-history). R17's guard is written and proven, waiting to land.
- Today's eight failures: 3 covered by a check proven red (R33, R34, R36), 1
  covered by a check never proven (R30), 1 covered by a real-failing check (lane
  guard), and 3 with nothing (the dedupe window, the phantom skippedDuplicate,
  the phone parse before R35).

## The three checks this list pays for

1. R36, a run that opens a row closes it. Silent no-op runs are the most
   expensive failure we have: a green run that did nothing is worse than a red one.
2. R35, a phone written to a contact column is a number. One sentence reached
   7,042 rows before anyone noticed.
3. R34, a cron that answers success has written its run. A green answer with no
   run row is indistinguishable from a run that never happened.

Still naked after these three, in order of cost: the dedupe window on a
once-a-day job (a job that skips itself and says nothing), the phantom
`skippedDuplicate` in the inventory pipeline, and R30's deploy-artifact check.
