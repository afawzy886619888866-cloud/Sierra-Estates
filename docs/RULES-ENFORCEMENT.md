# Which rules are actually enforced

Every rule in RULES.md, and the state of the check behind it. This file exists
because "we have a guard for that" is a claim, and a claim is worth what has been
watched. The question is not whether a check exists, but whether anyone has ever
seen it fail.

| State | Meaning |
|---|---|
| proven red on a real mistake | The check failed on something that actually happened, not on a break someone staged. |
| proven red on a deliberate break | Someone broke the rule on purpose, watched the guard fail, and put it back. The break is recorded. |
| guarded, not yet watched failing | A guard exists but nothing shows it failing. This is the state that looks like enforcement and is not. |
| unguarded | No mechanical check: held by a test, by judgement, or not written yet, and the rule says which. |
| not written yet | The rule names the check it needs and says it does not have it. |

The count, as of 2026-12-22 (R17 left the unguarded list on 2026-12-23; `docs/RULES-STATE.md` holds the live count):

- **17 of 28 rules have a guard** (R1 to R14, R16, R19, R20). There is no R23.
- **16 of those 17 have been watched failing on purpose** (R1 to R14, R16, R20).
- **1 has never been watched failing** (R19).
- **2 checks in the whole estate have been watched failing on something real**: R13, and the lane guard, which is not a numbered rule and is listed below.
- **10 rules have no guard at all** (R15, R18, R21, R22, R24 to R29). Most say so in their own Check line, which is the honest version of the same fact.

A check nobody has watched fail is a check we are trusting on faith. That is the
sentence this file exists to keep in front of us.

## The rules

| Rule | State | The check | Evidence |
|---|---|---|---|
| **R1** No invented data on a product surface | proven red on a deliberate break | scripts/guards/r01-invented-product-data.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R2** A contact detail belongs to the row or the config, never to code | proven red on a deliberate break | scripts/guards/r02-contact-literals.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R3** A write that failed must answer as a failure | proven red on a deliberate break | scripts/guards/r03-ok-true-from-catch.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R4** An identifier that names a stored row comes from the row | proven red on a deliberate break | scripts/guards/r04-derived-identifier.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R5** A bounded read is not a filter | proven red on a deliberate break | scripts/guards/r05-bounded-read-as-filter.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R6** A run that did nothing must not report success, and a deploy ships a commit that is green and still on main | proven red on a deliberate break | scripts/guards/r06-green-skip.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R7** A host-local file is not a data source | proven red on a deliberate break | scripts/guards/r07-host-local-read.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R8** Product copy states only what the data says | proven red on a deliberate break | scripts/guards/r08-copy-numbers.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R9** One canonical backend, named in one place | proven red on a deliberate break | scripts/guards/r09-single-backend.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R10** Every name the code reads is declared, and no value is ever written down | proven red on a deliberate break | scripts/guards/r10-env-contract.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R11** A status a person reads must say what happened | proven red on a deliberate break | scripts/guards/r11-status-honesty.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R12** A locale tree must not silently fall behind its sibling | proven red on a deliberate break | scripts/guards/r12-locale-stylesheets.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R13** A pull request is gated by a check that can attach to it | proven red on a real mistake | scripts/guards/r13-ci-check-attached.mjs | The live half was red on main for the real gap: `FAIL R13 is broken: could not read branch protection for main`. |
| **R14** A CI job that can print a contact writes to a file, or runs the fixture | proven red on a deliberate break | scripts/guards/r14-contact-in-ci.mjs, __tests__/rules-enforcement.test.ts | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R15** Every number in a report comes from the system that did the work | unguarded (held by a unit test) | packages/inventory-pipeline/src/__tests__/pipeline.test.ts | Held by a unit test, not by a rule guard: `packages/inventory-pipeline/src/__tests__/pipeline.test.ts`. |
| **R16** A free budget that is idle is spent on the business, not on itself | proven red on a deliberate break | scripts/guards/r16-idle-research.mjs | Red recorded in the re-proof table in RULES.md section 3, with the guard's output. |
| **R17** No number reaches a report before it is read from its source | proven red on a deliberate break | scripts/guards/r17-unsourced-figures.mjs | Reads the report directories out of the jobs declared in `agents/run-agent.mjs`. Red on a planted report: it named `1,287` and `280` on the line they sat on. |
| **R18** Nothing he asks for today is re-dated to tomorrow | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R19** The number he publishes is 01133892192 | guarded, not yet watched failing | scripts/guards/r19-dead-number.mjs | The guard exists and the rule is written, but nothing shows it failing. The dead-number cleanup owns wiring it into `check:rules`, and it must be shown red against a planted dead number before that counts. |
| **R20** The brand is Sierra Estates | proven red on a deliberate break | scripts/guards/r20-brand-name.mjs | Red recorded in R20's own Check line: writing `Emerald Estates` in copy. | <!-- brand-ok: R20's own example of a deliberate break -->
| **R21** No personal name in a video, a deck cover or a title card | not written yet | - | Its own Check line says not written yet, and names it rather than faking it. |
| **R22** His words are the words | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R24** An explanation of a sheet, a table or a dashboard is a screenshot | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R25** Never "waiting on you" | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R26** Programming decisions are made here; anything of taste comes back to him | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R27** Never change data in bulk to fix a display problem | unguarded (judgement) | - | Its own Check line says judgement, held by the writer. No mechanical check, none claimed. |
| **R28** The admin is Arabic and English together, always | not written yet | - | Its own Check line says not written yet, and names it rather than faking it. |
| **R29** Never a static image under a live badge | not written yet | - | Its own Check line says not written yet, and names it rather than faking it. |
| **R46** A green names what it changed, and a red names why | proven red on a real mistake | scripts/guards/r46-a-green-names-its-evidence.mjs | Run against main as it stood on 2026-12-24, before the rule had fixed anything, it failed on the three real incidents: `apps/sierra-estates-realty/app/api/cron/work-queue/route.ts:144 conditional-success-without-error`, `queue-executor.ts:537 run-green-after-refused-close`, and `probe-names-no-commit` in `.github/workflows/production-smoke.yml` and `scripts/ops/sierra/smoke_production.sh`. Four violations, no staged break. |
| **R47** A merge that is not deployed has to say so | written, **not yet run** | `apps/sierra-estates-realty/app/api/cron/deploy-staleness/route.ts` and `lib/server/deploy-staleness.ts` | Its unit test proves the reading in each state, including the unreadable one. The check itself has not run against production yet: it needs the deploy that carries it. The first ledger row it writes is its proof, and until that row exists this line must not claim one. |
| **R48** A pull request that conflicts with main runs no check | proven red on a real mistake | `scripts/check-protection.mjs`, the live half of R13, in `.github/workflows/protection-check.yml` | `__tests__/protection-check.test.ts` proves it four ways: a conflicted pull request with no run is named as conflicted and not as pending; one is still named with a check run on its head (#794's head carried one, `Supabase Preview` skipped, which is why R13's run count never named it); a state GitHub is still computing is a finding; an unreadable state is a finding. Read against the live repository on 2026-12-26 the decision named four of ten open pull requests (#1173, #764, #678 conflicted, and #791), so the first scheduled run after this row lands is expected to be red until they are re-landed or closed. |
| **R49** The workflows that check, merge, sync and prove are never switched off without a freeze note | proven red on a deliberate break | `scripts/check-protection.mjs` (`CORE_WORKFLOWS`), same run | The same test file: `auto-merge.yml` at `disabled_manually` is the one finding, `deploy-vercel.yml` at `disabled_manually` next to ten active workflows is none, a list that could not be read is a finding, and a core workflow file that is gone is named. Read against the live repository on 2026-12-26: 63 workflows, ten core, all active, no finding. The first scheduled run after this row lands is its proof against production. |

| **R52** A gate that refuses prints the numbers it compared, on the failing path | proven red on a real mistake | scripts/guards/r52-refusal-shows-its-numbers.mjs | The guard was written on 2026-12-31 against the code as it stood, and it failed on the real defect: `snapshot-to-kv.mts:512` refused with a bare count and `:519` printed the breakdown after the throw. Three nightly runs had already failed that way. Green on the fixed file. |
| **R53** A photo test names the hosts the site serves from | proven red on a deliberate break | scripts/guards/r53-photo-hosts-agree.mjs | Adding `media.sierra-estates.net` to `NOT_A_UNIT_PHOTO_HOSTS` gives `every migrated image counts as "no real photo"`. Green on main, where all 2,491 map entries point at that host and no deny list names it. |
| **R54** A column a rule reads is in the query that feeds it | proven red on a deliberate break | scripts/guards/r54-column-contract.mjs | Removing `reconfirmed_at` from `const COLUMNS` gives `an unselected column is null, and a null date fails open`. The real incident is `77dcdaa` (#1748): 181 in the catalogue, 145 answering 404. |
| **R55** The catalogue count and the pages that exist are one set | guarded, not yet watched failing | scripts/ops/catalogue-integrity.mjs, .github/workflows/catalogue-integrity.yml | Written on 2026-12-31 (`945dee0`, #1750) after the divergence it measures. It has not yet been watched failing on a real divergence; the first run that catches one is its proof. |
| **R56** Session material is never tracked | proven red on a deliberate break | scripts/guards/r56-no-session-material.mjs | A force-added `apps/agents/whatsapp-multi-session/logs/line-9/qr_1.png` gives `a pairing code is a live credential for a phone, not a screenshot`. The real incident is `81509fc` (#1784), two pairing screenshots in a public repository. |
| **R57** The push helper stages named paths, and its block list is the ignore list | proven red on a deliberate break | scripts/guards/r57-push-helper-blocklist.mjs | Deleting the `whatsapp-auth` pattern gives `missing "git reset -q --": the prune step that unstages session material before the commit`. The real incident is the blind `git add -A` in `git-push-all.bat`. |
| **R58** A working directory is not a web root | proven red on a deliberate break | scripts/guards/r58-harvester-writes-outside-public.mjs | 2027-01-02. It holds the rule where the rule's own row said it could be held: the harvester's own output, not a blanket ban over the Excel inventory, the CSV exports and the brochure builds. Every `fs.*` write in `infra/whatsapp-scraper/src/owners-harvester.js` must be rooted in `OUTPUT_DIR`. Red on a deliberate break: the November bug put back as `fs.writeFileSync("apps/sierra-estates-realty/public/whatsapp_qr.html", ...)` gives `a writeFileSync to a fixed path (...) cannot be moved off the directory it names, and a working file in a served directory is a page`. Green on main. |
| **R59** A workflow pins the action versions the repository's own test allows | proven red on a real mistake | __tests__/actions-and-workflows.test.ts | It failed on the parents of `7d222a3` and `6707974`: two new workflows pinned `actions/checkout@v4` and `actions/setup-node@v4`. |
| **R60** One pull request carries one change | unguarded (held by the lane guard) | .github/workflows/lane-guard.yml | The lane guard enforces one lane and one owner per pull request and was red on #593. Nothing counts the changes inside a lane: #1749 carried 214 files and passed every check the repository has. |
| **R61** A migration number comes from the ledger, and a renumber moves the ledger row with it | guarded, not yet watched failing | scripts/queue/migration-numbers.mjs, run at .github/workflows/ci.yml:102 | It fails on a duplicate, a file with no row, a row with no file and a mirror that disagrees. It was written after the 101/104/107 collisions of 2026-12-24; the 161 collision of 2026-12-30 was resolved by hand before it could be caught. |
| **R62** A credential is created for one job, and its scope is written beside it | not written yet | - | Impossible from the tree: a token's scopes live in GitHub's settings. `scripts/check-secrets-presence.mjs` proves a name exists, never what the value may do. |
| **R63** A review state records who approved it | not written yet | - | `supabase/tests/` is where the assertion belongs, next to the RLS tests. It is not written, and a SQL file nothing runs would be a document. |
| **R64** A sync writes only the fields it owns | proven red on a real mistake | scripts/inventory/sync-master-sheet.test.mjs | `351f369` (#1737) fixed a sync that wrote an empty cell over a photo; the test beside it fails if the empty-cell path writes again. |
| **R65** A queue is counted per action, and a flag carries its own reason | unguarded (needs a product change first) | - | 2027-01-02: the queue already carries the reason per row - `blockers: string[]` on each candidate in `app/(en)/api/admin/pf-approval/route.ts`, each entry naming its own cause - but nothing counts them. The response returns `candidates` and no action total, so there is nothing to assert against. What it needs: the count in the response, then a guard that the count equals the sum of blockers and that every candidate that is not ready names at least one reason. |
| **R66** A refused save says so, and a locked field is named | unguarded (needs a product change first) | - | 2027-01-02: the client already names a field when the portal refuses - `lib/property-finder-client.ts:172-177` turns `errors[].pointer` into a field summary - but the save at `:217` returns void and nothing reads the record back, so the incident itself is invisible: a portal that answers success and discards looks exactly like one that saved. What it needs: a read-back after the write, compared with what was sent, before the success can be reported. |
| **R67** A stored order survives an upload | unguarded (needs a product change first) | - | 2027-01-02: images go up as `PropertyFinderImage[]` (`lib/property-finder/types.ts`) and the type carries no order or position field at all, so there is no stored order for an upload to preserve and nothing for a check to assert. What it needs: a position column, an upload path that writes it, and a re-upload path that appends rather than renumbers. |
| **R68** A metered balance is a reading with a date, and a relist is not an edit | proven red on a deliberate break | scripts/guards/r68-metered-balance-carries-its-date.mjs | 2027-01-02, document first: `docs/MASTER-BOOK.md:587` and `:393` stopped stating 2,444 as live and now say last measured 2026-12-30 00:04 at 0, after 70 expired while 93 listings were renewed in the final seven minutes of the cycle, and that the balance moves with every relist. Red on a deliberate break: the figure put back gives `a credit balance is stated as a fact with no date it was read`. The generated logs under `brain/work/` are outside the check on purpose: they are rendered from the `work_queue` row by `scripts/brain/build-work.mjs`, and a hand edit there is overwritten by the next rebuild, so the figure is the row's to change and guarding the copy would be red every six hours for a defect no repository edit can fix. |
| **R69** A claim about a system is read from that system before it is said | unguarded (judgement) | - | No test fails on a wrong sentence. R17 fails on a figure never read from a source and R46 fails on a green run that does not name what it changed; neither covers a cause offered without reading it. |

**Added 2026-12-31.** R52 to R69 came out of the error register in
[`docs/MISTAKES.md`](MISTAKES.md), entries 26 to 45. Five of them were written
with a guard in the same commit (R52, R53, R54, R56, R57); two already had one
(R59, R61) and one had a test (R64); two point at checks written that day by
other lanes (R55, and R52's neighbour in the snapshot builder). Nine of them had
no mechanical check. Two got one on 2027-01-02 (R58, R68), each proved by breaking
it first; the other seven still say what would hold them, and three of those
(R65, R66, R67) say the thing to assert on does not exist yet.

Rows R30 to R45 are not in this table yet. The guards exist and pass; the
accounting has not caught up, and that gap is the next pass over this file.

## Checks that are not numbered rules

| Check | State | Evidence |
|---|---|---|
| `.github/workflows/lane-guard.yml`, one lane one owner | proven red on a real mistake | It failed #593, where the agent that wrote the rule declared the wrong owner for the paths it touched. The base-branch copy of the rule caught it, so the pull request could not grade its own homework. |
| `scripts/check-secrets-presence.mjs`, which declared names the store is missing | unguarded | Operator-run only, because GitHub does not let a workflow list repository secrets. It has not been recorded failing. |
| `scripts/guards/r13-ci-check-attached.mjs`, the repository half of R13 | proven red on a deliberate break | A `paths-ignore` under `pull_request`, and separately the token removed from the protection workflow. |

## How each state was established

- **Proven red on a real mistake**: the failure is recorded against a real
  incident, a pull request that really failed or a repository state that really
  was unprotected. Not a staged break.
- **Proven red on a deliberate break**: the break is written down, either in the
  re-proof table in RULES.md section 3 or in the rule's own Check line, with the
  guard's actual output.
- **Guarded, not yet watched failing** is the state that flatters a program. It
  is here so it cannot hide.
- **Unguarded** is not a criticism when the rule is a judgement call. "The admin
  is Arabic and English together" cannot be a grep, and pretending otherwise
  would be worse than saying so.

This file is a record, not a gate. `pnpm check:rules` is the gate; this is the
account of what the gate has actually caught.

