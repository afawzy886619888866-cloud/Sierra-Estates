# The rules, one state each

The table Ahmed asked for on 20 December: every rule in `RULES.md` with one of
four states and the evidence for that state. `docs/RULES-GAPS.md` answers the
other question - which past mistake each rule came from - and this file answers
what is actually enforced today.

**Counted 2026-12-23, on main `ab57c7e9` plus the r17 guard, which landed the same day.**

- Rules in `RULES.md`: **41** (R1-R22, R24-R39, R41-R43; R23 and R40 do not exist).
- Enforced by code that runs in CI: **30** (28 guards, R37's migration checksum, R15's unit test).
- Of those, watched failing on a deliberate break or on something real: **28**.
- Enforced but never red-proved: **2** (R15, R20).
- Written with no mechanical check: **11** (R18, R21, R22, R24-R29, R41, R42).
- Retired: **0**.

Five of the red proofs are real failures rather than planted ones: R10 (a route
read an undeclared token), R13 (main was unprotected), R30 (the 15:15 deploy
shipped an older commit and called it a pass), R37 (#705 edited an applied
migration and every `supabase/**` push was refused), and the lane guard, which
caught its own author on #593.

**2026-12-31.** `RULES.md` now carries R52 to R69, from the error register in
`docs/MISTAKES.md` (entries 26 to 45). The counts above were taken on
2026-12-23 and no longer describe the file; the state of every rule, including
the new ones, is in [`docs/RULES-ENFORCEMENT.md`](RULES-ENFORCEMENT.md), which is
the one table kept current.

## The states

- **Enforced, red-proved** - a check exists, and it has been watched failing: on
  a deliberate break, or on something that actually happened. This is the only
  state that is evidence.
- **Enforced, never red-proved** - a check exists and has only ever been green.
  Treated as unproven: a check nobody has watched fail reports as a pass.
- **No mechanical check** - the rule is held by judgement or by reading. Named
  here rather than implied, so the count above cannot be read as coverage.
- **Retired** - none. A rule is retired with its reason in `RULES.md`, never
  deleted, and none has been.

## The table

| Rule | What it says | State | Evidence |
|---|---|---|---|
| R1 | No invented data on a product surface | Enforced, red-proved | r01; red on a planted invented-data array |
| R2 | A contact detail belongs to the row or the config, never to code | Enforced, red-proved | r02; red on a planted literal |
| R3 | A write that failed must answer as a failure | Enforced, red-proved | r03; red on a planted catch answering success |
| R4 | An identifier that names a stored row comes from the row | Enforced, red-proved | r04; red on a planted Math.random() id |
| R5 | A bounded read is not a filter | Enforced, red-proved | r05; red on a planted limited-then-filtered read |
| R6 | A run that did nothing must not report success | Enforced, red-proved | r06; red on a planted skip_reason with proceed still true |
| R7 | A host-local file is not a data source | Enforced, red-proved | r07; red on a planted read with no existsSync probe |
| R8 | Product copy states only what the data says | Enforced, red-proved | r08; red on a planted count in copy (JSX text only; boundary in RULES.md) |
| R9 | One canonical backend, named in one place | Enforced, red-proved | r09; red on a planted second Supabase project |
| R10 | Every name the code reads is declared, and no value is ever written down | Enforced, red-proved | r10; **red on something real** (a route read HERMES_FOLLOWUP_TOKEN undeclared) |
| R11 | A status a person reads must say what happened | Enforced, red-proved | r11; red on a planted status |
| R12 | A locale tree must not silently fall behind its sibling | Enforced, red-proved | r12; red on a planted missing stylesheet |
| R13 | A pull request is gated by a check that can attach to it | Enforced, red-proved | r13; **red on something real** (main was unprotected) |
| R14 | A CI job that can print a contact writes to a file, or runs the fixture | Enforced, red-proved | r14; red on a planted contact print |
| R15 | Every number in a report comes from the system that did the work | Enforced, never red-proved | packages/inventory-pipeline test; no deliberate break recorded |
| R16 | A free budget that is idle is spent on the business, not on itself | Enforced, red-proved | r16; red on a weakened freeBudgetGate |
| R17 | No number reaches a report before it is read from its source | Enforced, red-proved | r17; red on a planted report carrying "1,287 … 280 were reclassified", named with its line (table rows and fenced output not checked; boundary in RULES.md) |
| R18 | Nothing he asks for today is re-dated to tomorrow | No mechanical check | judgement, held by the writer |
| R19 | The number he publishes is 01133892192 | Enforced, red-proved | r19; red on a planted dead number |
| R20 | The brand is Sierra Estates | Enforced, never red-proved | r20; has only ever been green here |
| R21 | No personal name in a video, a deck cover or a title card | No mechanical check | named as not written rather than faked |
| R22 | His words are the words | No mechanical check | judgement, held by the writer |
| R24 | An explanation of a sheet, a table or a dashboard is a screenshot | No mechanical check | judgement, held by the writer |
| R25 | Never "waiting on you" | No mechanical check | greppable in reports, not in the code |
| R26 | Programming decisions are made here; anything of taste comes back to him | No mechanical check | judgement, held by the writer |
| R27 | Never change data in bulk to fix a display problem | No mechanical check | judgement, held by the writer |
| R28 | The admin is Arabic and English together, always | No mechanical check | checkable in the rendered page; not written |
| R29 | Never a static image under a live badge | No mechanical check | checkable in the rendered page; not written |
| R30 | A deploy is not green until the served artifact proves it | Enforced, red-proved | r30 + check-deploy-markers; **red on something real** (15:15 shipped an older commit and passed) |
| R31 | The migrations the Worker bundles are the migrations in the repository | Enforced, red-proved | r31; red on a planted missing app copy |
| R32 | A price must be possible for the row it sits on | Enforced, red-proved | r32; red on removing assertPriceSane |
| R37 | An applied migration is history; never edit it, not even a comment | Enforced, red-proved | apply-supabase-migrations checksum + pinned allowlist test; **red on something real** (#705 edited applied 052 and every supabase push was refused) |
| R33 | A paging loop's exit test is the raw page size | Enforced, red-proved | r33; red on a planted filtered exit test |
| R34 | A cron that answers success has written its run | Enforced, red-proved | r34; red on stripping the run writer from research-sweep |
| R35 | A phone written to a contact column is a number | Enforced, red-proved | r35 + phone-sanity test; red on removing the check from insertRecord |
| R36 | A run that opens a row closes it | Enforced, red-proved | r36; red on dropping the close calls from the dispatcher |
| R38 | A dedupe window is at most a quarter of the interval between the runs it guards | Enforced, red-proved | r38; red on an 8h window against a 24h cadence |
| R39 | A counter that only ever reads zero is not a status | Enforced, red-proved | r39; red on putting skippedDuplicate back |
| R41 | Gemini refuses requests from Egypt, so a Worker here uses Workers AI | No mechanical check | read from a provider row's health.lastError; not guarded |
| R42 | A matcher must be proven on a real positive, and a negation is never inferred from a leading word | No mechanical check | the positive half has a gate test; the negation half has none |
| R43 | A normalizer that erases a script gives every row in that script no identity | Enforced, red-proved | r43; red on a planted character class |

## What this table does not say

A red-proved guard proves the check can fail; it does not prove the check looks
in the right place. r01 reads JSX text and not compiled output, r08 reads copy
and not data, and both boundaries are written in `RULES.md` next to the rule.
The twelve rules with no mechanical check are not less real than the rest -
they are simply the ones a machine cannot yet hold, and pretending otherwise
is the failure this programme exists to stop.
