# The gap list: every mistake, and whether a check has ever caught it

One table. Every mistake we have a record of, the rule that now covers it or
NONE, and whether that check has ever been seen to fail. The last column is the
one that matters: a check nobody has watched fail reports as a pass, and that is
the through-line of 2026-12-22.

**The honest state of the program, in two lines:** 26 guards run in
`pnpm check:rules`; 5 of them have failed on something that actually happened
(R10, R13, R30, R37, the lane guard) and 20 have failed only on a planted break.
Nine rules have no mechanical check at all (R18, R21, R22, R24-R29), one is
covered by a unit test rather than a guard (R15), and one has a guard written and
proven but not landed (R17). A green run here means the checks we have hold; it
does not mean the rules are covered.

States in the last column:

- **red, real** — it failed on something that actually happened.
- **red, plant** — someone broke the rule on purpose, watched it fail, put it back.
- **unproven** — it has only ever been green.

## The worked example: a gate that cannot fail

2026-12-22, 15:15. A deploy finished and reported `gate=success deploy=success`.
It shipped `0ff8b31f` while main's head was `d2bdb18` - a commit older than the
one it set out to ship - and two live reads confirmed the old build was serving.

Nothing was lying. The read-back step really did ask Cloudflare which version was
live. It had two branches for the answer it could not read: no deployment
returned, or a version with no tag, and both printed a `::warning::` and then
`exit 0`. On the one day it mattered, the check that exists to prove the deploy
was the thing that reported it green.

That is the whole thesis of this file in one incident: **a check that cannot fail
reports as a pass**, and it did it on the one thing that decides whether any of
the day's work reaches a client. R30 now reads the commit from the served bytes -
`/api/version` answers with the sha the artifact was built from - and
`scripts/verify-served-commit.mjs` fails on a mismatch, distinguishes a
superseded-while-running deploy (a re-run) from a shipped-older-commit (a
failure), and treats "cannot read it" as a failure to prove. The guard
`r30-deploy-proves-served-commit` refuses the warn-then-`exit 0` shape by name,
so it cannot come back the way it arrived.

## Today's failures

| Mistake | Where | Covered by | Ever seen failing |
|---|---|---|---|
| Ingest slot skipped itself on a 12-hour dedupe guard on a once-a-day job | `app/api/cron/dispatch/[job]/route.ts:392` via `hasRecentSuccess` | R38 `r38-dedupe-window-under-cadence` (this change) | red, plant |
| Research sweep exited 0 with no run_id | `app/api/cron/research-sweep/route.ts` | R34 `r34-cron-records-its-run` (this change) | red, plant |
| finishRun ran out of budget and wrote nothing | `lib/server/automation-run.ts` | R36 `r36-run-closes` (this change) | red, plant |
| Deploy gate's empty-sha branch, and the 15:15 deploy that shipped `0ff8b31f` while main was `d2bdb18` and called it a pass | `.github/workflows/deploy-cloudflare.yml` | R30 `r30-deploy-proves-served-commit` (this change) | **red, real** (the guard reproduces the historical warn-then-`exit 0` branch) |
| Phantom `skippedDuplicate` | `packages/inventory-pipeline/src/orchestrator.ts` | R39 `r39-no-phantom-counter` (this change) | red, plant |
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
| R10 | env names declared | r10 | **red, real** (a route read HERMES_FOLLOWUP_TOKEN undeclared) |
| R11 | honest run status | r11 | red, plant |
| R12 | locale stylesheets | r12 | red, plant |
| R13 | a PR gated by a check that can attach | r13 | **red, real** (main was unprotected) |
| R14 | contacts printed in CI | r14 | red, plant |
| R15 | a report's number comes from the system that did the work | none (a unit test) | unproven |
| R16 | idle budget spent on the business | r16 | red, plant |
| R17 | a number read before it is reported; the brake | r17 (patch, not landed) | red, plant |
| R18 | nothing re-dated to tomorrow | NONE | - |
| R19 | the published number | r19 | red, plant |
| R20 | the brand name | r20 (wired by another lane) | unproven here |
| R21 | no personal name in a title card | NONE | - |
| R22 | his words are the words | NONE | - |
| R24 | an explanation is a screenshot | NONE | - |
| R25 | never "waiting on you" | NONE | - |
| R26 | taste comes back to him | NONE | - |
| R27 | never change data in bulk to fix a display | NONE | - |
| R28 | the admin is Arabic and English together | NONE | - |
| R29 | never a static image under a live badge | NONE | - |
| R30 | a deploy is not green until the artifact proves it, including which commit it shipped | r30 | **red, real** (15:15: `gate=success deploy=success` on an older commit) |
| R31 | the bundled migrations are the repo's migrations | r31 | red, plant |
| R32 | a price must be possible for its row | r32 | red, plant |
| R33 | a paging loop exits on the raw page size | r33 | red, plant |
| R34 | a cron that answers success wrote its run | r34 | red, plant |
| R35 | a phone written to a contact column is a number | r35 | red, plant |
| R36 | a run that opens a row closes it | r36 | red, plant |
| R37 | an applied migration is never edited | `scripts/apply-supabase-migrations.mjs` + `__tests__/supabase-migration-chain.test.ts` | **red, real** (#705 edited applied migration 052; every push touching `supabase/**` was refused) |
| R38 | a dedupe window is shorter than its cadence | r38 | red, plant |
| R39 | a counter that only reads zero is not a status | r39 | red, plant |

One correction to the earlier version of this table: R37 (then listed as
"R33 history") was recorded as NONE. It has a check, and that check failed for
real on 2026-12-22 when #705 edited an applied migration. The real-failure count
is four, not three.

## Numbering

R23 does not exist. R33 was used twice — migration history and paging loops. The
migration-history rule is now R37; the paging rule kept R33 because it is the one
that shipped in a merged pull request (#768). R23 stays a documented hole:
renumbering the file to close it would break every reference and buy nothing.

## Counts

- Guards in the runner: 26 (`r01`-`r39`, with R23 and R15 absent by design).
- Failed on something real: 5 (R10, R13, R30, R37, the lane guard).
- Failed only on a planted break: 20.
- Never seen failing at all: 1 (r20, wired by another lane).
- Rules with no mechanical check: 9 (R18, R21, R22, R24, R25, R26, R27, R28, R29).
- Rules covered by a test rather than a guard: 1 (R15).
- Guards written and proven, not landed: 1 (R17).

## The window cap (decision, 2026-12-22)

The 20-hour windows on daily jobs were the finding, and the decision is main's:
**a dedupe or cooldown window may cover at most a quarter of the cadence** - six
hours on a daily job, forty-five minutes on a three-hourly one. A window that
long does not skip the job outright; it leaves a blind spot in which the next run
silently skips, which is how the ingest slot disappeared for hours. Applied the
same day: six jobs at 20h and `memory-consolidation` at 12h came down to 6h,
`sync-leads` from 8h to 6h, the three 3-hourly jobs from 2h to 45m, and
`sync-master-sheet` - which carried 20h with no declared cadence at all - to 0,
because a deliberate manual dispatch must run. r38 now fails above the cap, and
an 8-hour plant that the old rule would have passed is the red proof.

## What is still naked, in the order it costs

1. The nine rules listed above, none of which has a mechanical check: R18, R21,
   R22, R24-R29.
