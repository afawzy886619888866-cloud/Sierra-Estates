# Sierra Estates — the rules

One file. Read it once and you know how this system must not break, why each
rule exists, and what fails if it comes back. Everything else in the repo that
states a rule points here.

## Rule zero

**A rule changes in this file, in the same commit that changes the behaviour.**
Never afterwards. A rule updated later is a rule that was wrong in between, and
nobody can tell which version a commit was written against.

## What lives only in this file

- The failure ledger: each rule carries the date, file and line of the real
  failure that earned it, the commit that fixed it, and the check that holds it.
- The enforcement map: which guard enforces which rule, and the red proof that
  the guard can fail.
- The working rules (branch, preview, history, production).
- The name-and-kind list of every secret and variable the repo reads.
- The rule that this file is the only home for a rule.

The exhaustive machine-readable env list is `.github/env-contract.json`; the
per-route data-path table is in `README.md`; the commands are in
`docs/CONTRIBUTING.md`. This file states the invariants those three must satisfy
and does not restate their contents.

## Index

1. [How to work](#1-how-to-work)
2. [Data: in, stored, out](#2-data-in-stored-out)
<<<<<<< HEAD
3. [The rules](#3-the-rules) — R1 to R49
=======
3. [The rules](#3-the-rules) — R1 to R69
>>>>>>> 5d1566aea795fd22005d55583e3e0d0c156d906c
4. [Secrets and variables](#4-secrets-and-variables)
5. [What this file replaced](#5-what-this-file-replaced)

## 1. How to work

- **Branch, never main.** One branch per change, one pull request, conventional
  commit subject. `main` moves only through a merged PR.
- **Preview, then his yes.** A pull request is the preview. Nothing reaches
  production without Ahmed saying so; a green CI run is not that word.
- **Nothing is deleted from history.** No force-push, no rewriting `main`, no
  deleting a table row to make a report look right. A file removed from the tree
  stays in git, which is where its record belongs.
- **No database writes from a branch.** Read to prove a claim; write only when
  the change itself is the work and it has been agreed.
- **Run the checks before calling it done:** `pnpm lint`, `pnpm type-check`,
  `pnpm check:rules`, `pnpm --filter sierra-estates-client-page test:ci`,
  `pnpm test:root`, `pnpm build`.
- **A fact about the business goes to `unified_memory` in the same session**, with
  its source and whether it is an owner-stated figure or a measured one. Never a
  secret. A correction replaces the old value under the same key.
- **What you learn about this project goes into the brain, not into a conversation.**
  A fact the system can measure is the generator's; something Ahmed said is a line in
  `brain/decisions.jsonl`; everything else is a suggestion in `brain/suggestions.jsonl`,
  unconfirmed until he says it or the generator measures it.

## 2. Data: in, stored, out

Six doors, one shape. The door is a route; the write goes through the one
canonical entry point; the mirrors read afterwards and never write back.

| In | Lands in | Read by |
|---|---|---|
| WhatsApp group or DM → `/api/ingest/whatsapp` | `listings` via the bridge, with the sender's name and E.164 phone as `owner_name` / `owner_phone`; raw message in `broker_listings` with `sender_phone`, `sender_name` and `canonical_listing_id` | `/api/listings`, `/admin/properties` |
| Owner reply → `/api/webhooks/whatsapp` | `owner_inbound_events`, then `owner_listing_intakes` | `/admin/owner-intakes` |
| Telegram → `/api/webhooks/telegram` | `broker_listings`, then the canonical write | `/admin/raw-feed` |
| Website form → `/api/inquiries`, `/api/easy-listing` | `inquiries` → `leads`, `client_requests`, `listings` | `/admin/leads`, `/admin/client-requests` |
| Sheets workbook → `/api/cron/ingest-from-sheets` | `listings`; raw row in `broker_listings` | `/api/listings`, `/admin/properties` |
| Property Finder → `/api/properties/sync`, `/api/webhooks/property-finder` | `listings`, `pf_leads` | `/admin/pf-approval`, `/admin/pf-leads` |

Identity is `dupe_check_hash`. The unit code is minted once and never re-minted.
The sender of a message is recorded at the door: `broker_listings.sender_phone` /
`sender_name` (E.164, and the name the payload stated) and, at promotion,
`listings.owner_phone` / `owner_name`. A group JID is a conversation, never a
sender — it belongs in `source_group`. The raw message and the unit it became
are linked both ways: `broker_listings.canonical_listing_id` and
`listings.sources.whatsapp.ref`.
A missing mandatory field keeps the row in staging for a human; nothing is
invented to fill it. Public reads never carry an owner's phone: the contact on a
public surface is the agency's own line.

## 3. The rules

Each rule is four lines: what it is, the failure that earned it, the fix, and the
check. "Red" is the guard's own output after the rule was broken on purpose.

[`docs/RULES-ENFORCEMENT.md`](docs/RULES-ENFORCEMENT.md) is the state of every
rule in one table: proven red on a real mistake, proven red on a deliberate
break, guarded but never watched failing, unguarded, or not written yet. This
section says what each rule is; that file says which checks have actually been
seen to fail, because those are different claims.

### R1 — No invented data on a product surface
- **Rule.** A screen or an API response carries only rows that exist; an empty state says it is empty.
- **Failure.** 2026-12-20 · `apps/sierra-estates-realty/app/api/listings/owner-intakes/route.ts:36-137` · four hardcoded demo intakes merged into every response, indistinguishable from real rows, and returned alone when the DB read threw.
- **Fix.** `0afa11621` — the demo array is deleted, the response carries per-source state, the screen renders a real empty state.
- **Check.** `scripts/guards/r01-invented-product-data.mjs`. Red: `FAIL r01 — owner-privacy.ts:17 invented-data array DEMO_ROWS can reach a product surface`.
- **Also fixed here (same family):** `/api/internal/recommend` ranked four invented villas under `mockMode: true` and now reads `listings`; `/api/internal/report` served invented totals and is deleted (no caller); `data/mock-properties.js` deleted; `/api/openclaw/scan-multiplatform` returned three invented listings when the caller sent none; the admin Memory Brain table rendered six invented entities with invented phone numbers; a "Verified Owners (3)" button in the WhatsApp sender filled three hardcoded numbers.

### R2 — A contact detail belongs to the row or the config, never to code
- **Rule.** A phone number is read from the row it belongs to, or from the business's own declared lines. Never a literal fallback.
- **Failure.** 2026-12-20 · `…/owner-intakes/route.ts:178,225` · `ownerPhone: String(r.ownerPhone ?? … ?? '01133892192')` showed the business's own line as the owner's number; also live in `lib/workflow/listing-submission-workflow.ts:187,426`, `lib/services/WhatsAppGroupChatScraper.ts:572`, `lib/server/easy-listing.ts:729`, `lib/services/voice-inventory-parser.ts:147`.
- **Fix.** `0afa11621` for the route; the four other sites fixed in this branch (empty value, never a stand-in).
- **Check.** `scripts/guards/r02-contact-literals.mjs` — a fallback or a phone field literal is always a violation; any other literal must be one of the declared business lines. Red: `FAIL r02 — owner-privacy.ts:17 phone literal used as a fallback (|| '01099988877')`.

### R3 — A write that failed must answer as a failure
- **Rule.** No `catch` around a write answers `ok:true` / `success:true`.
- **Failure.** 2026-12-20 · `…/owner-intakes/route.ts:286-290` · the insert's `catch {}` swallowed the error and the handler answered `{ ok: true, code }` for a row that was never stored.
- **Fix.** `a85fde979` — `ok:false` with a short reason code, detail logged.
- **Check.** `scripts/guards/r03-ok-true-from-catch.mjs`. Red: `FAIL r03 — app/api/admin/bots/route.ts:222 a catch around a write answers with a success payload`.
- **Also fixed here (same family, 2026-12-20):** the brochure generator (`components/admin/PropertyTeaserBrochure.tsx`) carried two preset buttons that filled a complete invented unit — 38.5M / 19.5M EGP, 15% / 20% down, 5–6 years, a named broker — so a printed tear-sheet could carry a price nobody quoted. The presets are gone; the form starts empty and the only prefilled value is the agency's own declared line.
- **Also fixed here (same family, 2026-12-20):** `/api/compounds` served `lib/seed.ts` — 7,016 lines of invented compounds, listings and agents — whenever the database was unreachable, so an outage looked like a full catalogue. The file is gone: a failed read is a 503 that says it is an outage, an empty table is an empty list, and the GIS enrichment adds only what the row and the GIS layer actually say.
- **Also fixed here (same family, 2026-12-20):** the placeholder `01012345678` reached one live `listings.owner_phone`; migration `077` empties it (and its E.164 spelling) from `listings` and `broker_listings` without deleting a row, and it is gone from the station fixtures. A placeholder in a contact column is worse than an empty one: a person cannot tell it from a real number.
- **Also fixed here (same family, 2026-12-20):** `api/agent/hub` answered `success:true` with a canned Arabic line when the model call failed, so a dead model looked like a working assistant; it now answers 503 `scribe_unavailable` (and 503 `valuation_engine_offline` for the matchmaker), and its execution log is written after the outcome instead of before it with `success:true`.
- **Also fixed here (same family):** `api/integrations/jira` answered `ok:true` with an invented `SE-MOCK-####` ticket key when unconfigured (now 503); `api/listings` answered `201 {id: demo-<clock>, sandbox:true}` when the write failed outside production (now 503); `api/telegram/webhook` answered `{ok:true}` from its top-level catch (now 200 with `ok:false`).

### R4 — An identifier that names a stored row comes from the row
- **Rule.** Ids are derived from content or issued by the database; never from the clock or from randomness. Randomness may mint a new reference once, never re-derive an id on read.
- **Failure.** 2026-12-20 · `…/owner-intakes/route.ts:164,211` · `id: String(r.id ?? r.code ?? Math.random())` and `hw-${Math.random()…}` gave the same row a different id on every load; `:265` minted `SE-BOT-${Date.now().slice(-4)}` as a code that collides against a unique constraint. Also live: `app/api/admin/workflows/[id]/route.ts:92` wrote `durationMs: Math.floor(Math.random()*400)+250` as a measured duration.
- **Fix.** `0afa11621` (content-derived ids), `a85fde979` (code unique by construction); the invented duration replaced with a real measurement in this branch; the four client-side mints moved to a content hash in `lib/reference-code.ts` (2026-12-20) — the VIP pass follows the visitor's own submission, `REQ-` follows the request, and a unit's technical id follows the unit, so none of them changes on a re-render.
- **Check.** `scripts/guards/r04-derived-identifier.mjs`. Red: `FAIL r04 — owner-privacy.ts:18 identifier built from Math.random() while reading a stored row`.

### R5 — A bounded read is not a filter
- **Rule.** A `limit` is a page. A predicate about the whole population is asked of the database, not of the newest N rows in memory.
- **Failure.** 2026-12-18 · `apps/sierra-estates-realty/app/api/cron/lead-timers/route.ts:100` · the newest 500 leads were read and then tested for staleness, so an older stale lead could never be found; the dedupe at `:22` read the newest 500 followups and minted 38,303 duplicate "Auto-timer:" rows for 944 leads.
- **Fix.** the route's scoped dedupe and single-statement overdue flip, 2026-12-18, plus `scripts/ops/supabase/cleanup-duplicate-lead-timer-followups.mjs`.
- **Check.** `scripts/guards/r05-bounded-read-as-filter.mjs`. Red: `FAIL r05 — owner-privacy.ts:18 \`rows\` is read with a limit and then filtered for age/staleness`.

### R6 — A run that did nothing must not report success, and a deploy ships a commit that is green and still on main
- **Rule.** A skipped run says so and is not green. A deploy ships a commit whose CI is green for that exact sha, and only while that commit is still on main. A commit that has left main is skipped, never shipped.
- **Failure.** 2026-12-18 and 2026-12-20 · `.github/workflows/deploy-cloudflare.yml` · the gate skipped unless the triggering CI run was green on the triggering sha, so four runs in a row read green while a merged feature sat undeployed, and a skipped deploy reported success.
- **Fix.** `493ff86fe`, `f012c6106` (2026-12-18), `9c27f019a`, `5cb7ea8ad` (2026-12-20): every skip sets `proceed=false`.
- **Changed on main, 2026-12-21.** `e1a85c53`, `434cf34a`, `5d7d3810` and the two between them moved the automatic path from "ship main's head and wait for its CI" to "ship the commit ci.yml just finished on". That is the newer policy and it is honest: a commit with no CI at all never opens a deploy, and a sha that has left main is skipped with `proceed=false`. The rule above is that policy. The guard asserts the properties (main's head is read, the shipped sha is compared against it, a non-green CI blocks, every skip sets `proceed=false`) instead of one implementation of them.
- **Check.** `scripts/guards/r06-green-skip.mjs`. Red: `FAIL r06 — deploy-cloudflare.yml:139 a skip_reason is written without proceed=false — the run would read green` (the `stale-sha` skip's `proceed=false` removed).

### R7 — A host-local file is not a data source
- **Rule.** No request-path file read without an existence probe, and a missing file is a state the response reports.
- **Failure.** 2026-12-20 · `…/owner-intakes/route.ts:195-197` · the handler read `harvested_units.jsonl` from a path that exists on the operator PC and not on the Worker, and returned an empty list that read as "no units".
- **Fix.** `0afa11621` — `sources.harvest.available=false` with a reason, and the screen says the queue is incomplete.
- **Check.** `scripts/guards/r07-host-local-read.mjs`. Red: `FAIL r07 — app/api/admin/bots/route.ts:219 file read with no existsSync probe nearby`.
- **The five remaining host-file routes (2026-12-20).** `api/memory/brain`, `api/inventory/download`, `api/inventory/scan-and-merge`, `api/openclaw/scan-whatsapp-groups` and `api/cron/apply-migrations` read files by `process.cwd()`. None of them can work on the Worker, and each now says so through `lib/server/host-files.ts`: a 503 that names the route, the path it looked in, and the change that would fix it — instead of an empty list, a zeroed status or `skipped: true`. `api/memory/brain` reports the vault as `unavailable` with the reason, because the rest of that dashboard is live. **Still open:** moving the data to the database or KV, which is the real fix and a bigger job.

### R8 — Product copy states only what the data says
- **Rule.** No written-down count and no unmeasured claim in copy; a number in copy is rendered from data.
- **Failure.** 2026-12-19 · `app/(site)/HomePage.tsx` claimed "1,900 verified listings" the page itself contradicted (`2a64c11fc`); `app/(site)/properties/PropertiesPage.tsx` claimed every unit is verified before publication (`75bb5e612`); the home stat figures were literals (`fe97f72b3`); the hero billboard claimed "500+ partner agencies, 1,500+ certified brokers" with no source.
- **Fix.** the three commits above; the billboard claim replaced with a location line in this branch.
- **Check.** `scripts/guards/r08-copy-numbers.mjs`. Red: `FAIL r08 — SiteFooter.tsx:10 count written into copy: 1,234 verified units`.

- **Boundary, stated (2026-12-22).** This guard reads JSX text between tags. It
  does not read a number held in a constant, so `const HEADLINE = "6,111 units"`
  passes it. Widening it to constants would fire on every legitimate number in
  the codebase, so the boundary is kept and named here: the guard holds a shape,
  not the principle. The principle is R1.

### R9 — One canonical backend, named in one place
- **Rule.** One Supabase project ref. A second ref is a declared exception with a reason, or it does not exist.
- **Failure.** 2026-12-19 · scheduled jobs pointed at `tyubilswpgmyjiaiyogh` while the app and `.env.example` named `gaxfqcietzoonlmatiot`, so work landed in a project nobody was reading (`cf6b3aba7`, PR #432).
- **Fix.** 2026-12-20: **`tyubilswpgmyjiaiyogh` is the live project taking writes** (established by Ahmed). The guard's canonical ref is now that one, `.env.example` already named it, `.github/env-contract.json` declares it, and every mention of `gaxfqcietzoonlmatiot` is a declared exception with a reason. Every occurrence in the repo is classified in `docs/SUPABASE_PROJECT_REFS.md`: 17 stale documents corrected, 4 measured-state documents noted and kept as records, historical records untouched.
- **Check.** `scripts/guards/r09-single-backend.mjs`. Red: `FAIL r09 — owner-privacy.ts:17 undeclared Supabase project abcdefghijklmnopqrst`.
- **OPEN:** the live code paths still defaulting to the old ref — operator scripts under `scripts/`, the Apps Script engines under `tools/` and `scripts/google-apps-script/`, `packages/memory-engine`'s seeded memory fact, the SQL function body in migration `012_workflow_studio.sql`, `supabase/tests/run-rls-tests.sh` and `.agents/mcp_config.json`. Each is listed with its lines in `docs/SUPABASE_PROJECT_REFS.md`. Retargeting them is deploy-affecting and needs Ahmed's word, so none was changed.

### R10 — Every name the code reads is declared, and no value is ever written down
- **Rule.** A setting has one spelling. Every name the workflows or the code read is in `.github/env-contract.json`, classified secret or variable.
- **Failure.** 2026-12-20 · `.github/workflows/jira-sync.yml:61` and `.env.example:294` · the workflow read `JIRA_BASE_URL` / `JIRA_USER_EMAIL`, the env file declared `JIRA_HOST` / `JIRA_EMAIL`; the app read both spellings and neither was authoritative.
- **Fix.** canonical names in the workflow, the app (`api/integrations/jira/route.ts:33`, `apps/agents/whatsapp-bot/jira-service.ts:47`) and `.env.example`; the old names retired.
- **Check.** `scripts/guards/r10-env-contract.mjs`. Red: `FAIL r10 — owner-privacy.ts:1 code reads BRAND_NEW_API_TOKEN, which .github/env-contract.json does not declare`.

### R11 — A status a person reads must say what happened
- **Rule.** A status says what happened; a reason a reader needs is not buried in a jsonb.
- **Failure.** `apps/sierra-estates-realty/lib/server/automation-run.ts:133-137` · `automation_runs` allowed only `success | failed | skipped`, so a run that was in flight was written as `skipped` with `summary.reason = 'in_flight'`; the board showed a skipped run for a job that was running now, and a worker killed mid-job was indistinguishable from a job that chose not to run.
- **Fix.** 2026-12-20: migration `079` adds `in_flight` to the CHECK; `markRunStarted` opens the row as `in_flight`; `sweepKilledRuns` reads both shapes, so rows written the old way are not stranded and nothing is rewritten. Until the migration is applied the insert falls back to the old shape with one warning, because the code and the DDL deploy independently. **The migration is not applied** — DDL on production is Ahmed's call.
- **Check.** `scripts/guards/r11-status-honesty.mjs` — it fails if the code stops opening the row as `in_flight`, if the fallback loses its explanation or its reference to migration 079, if any other product file writes `skipped` to `automation_runs`, or if no migration in the tree adds the status. Red: `FAIL r11 — app/api/cron/dispatch/[job]/route.ts:1 writes status skipped to automation_runs outside automation-run.ts`.

### R12 — A locale tree must not silently fall behind its sibling
- **Rule.** The Arabic tree loads every stylesheet the English tree loads, or the gap is declared with a reason.
- **Failure.** 2026-12-19 · `apps/sierra-estates-realty/app/ar/layout.tsx:1-2` · the Arabic tree loaded two stylesheets while `app/(site)/layout.tsx` loaded seven, so every `/ar` page rendered a white-on-white header and the nav was invisible.
- **Fix.** `4575b2a8d` (PR #463) restored the header rule; this branch adds the Arabic typography sheet the tree never loaded and declares the four remaining gaps.
- **Check.** `scripts/guards/r12-locale-stylesheets.mjs`. Red: `FAIL r12 — app/ar/layout.tsx:1 the site tree loads arabic-typography.css and the Arabic tree does not`.

### R13 — A pull request is gated by a check that can attach to it
- **Rule.** main requires the CI check, and every open pull request has a run attached to its head sha. A branch that reads pending while nothing is running is not patience, it is a hole.
- **Failure.** 2026-12-21 · the repository itself · main had no branch protection and no required status checks (the API answered "Branch not protected"), so a pull request could sit, or merge, with no run on its head sha and nothing objected. The trigger was not the defect: `ci.yml` already runs on every pull request. What was missing was anything that required the run.
- **Fix.** Two halves, because only one of them is code. The repository half: `scripts/guards/r13-ci-check-attached.mjs` keeps `pull_request` unfiltered in `ci.yml`, keeps the job name that becomes the required context, and keeps the live half wired to a token. The live half: `scripts/check-protection.mjs`, run by `.github/workflows/protection-check.yml` with `FLEET_GITHUB_TOKEN`, reads main's protection and every open pull request's check runs.
- **What it does when it cannot look (decided 2026-12-21).** No credential that can read branch protection means the live half prints `SKIP r13 - unverifiable because no credential can read branch protection`, names the reason, says in the same output that this is not a pass, and exits 0. A credential the API refuses is the same state and gets the same skip. Everything else is an answer, and an answer that says main is unprotected, or protected without the CI context, is red. The distinction is the point: unverifiable is not a pass, and a check that stays red for a reason nobody can fix from the repository teaches people to ignore red.
- **Check.** `scripts/guards/r13-ci-check-attached.mjs` (`pnpm check:rules`) plus `pnpm check:protection` where a token with admin rights exists. Red: `FAIL r13 — ci.yml:1 pull_request is filtered (paths-ignore:)` and `FAIL r13 — protection-check.yml:1 the protection check runs without a token that can read protection`. The live half with no token: `FAIL R13 is broken: could not read branch protection for main`.
- **Still open, and it is a setting, not a file.** Someone with admin rights has to turn on protection for `main` and require the CI context. The guard reports the gap; it cannot close it, and it will not pretend the gap is closed. The one call that closes it, with a token that has admin on the repository:

  ```bash
  gh api -X PUT repos/OWNER/REPO/branches/main/protection \
    -F required_status_checks.strict=true \
    -F 'required_status_checks.contexts[]=Realty app + packages · Type-check + Lint + Test + Build' \
    -F enforce_admins=false \
    -F required_pull_request_reviews= \
    -F restrictions=
  ```

  The context must be the job `name:` in `ci.yml`; `scripts/check-protection.mjs` reads it from that file so the two cannot drift.

### R14 — A CI job that can print a contact writes to a file, or runs the fixture
- **Rule.** A workflow step that invokes a report entrypoint — `ops/brain/daily-brief.mjs`, `scripts/generate-daily-briefing.ts`, `ops/owners/run.mjs`, or the `pnpm brain:brief` alias — either redirects stdout to a file inside that step, or sets `BRAIN_FIXTURE_PHONES=1` for it. A real contact never reaches a log this repository publishes.
- **Failure.** 2026-12-21 · `.github/workflows/brain-brief.yml` · the repository is public and the brief prints the owners it contacted and their phone numbers. Both steps were safe — one redirected stdout, one ran the fixture — but only because the person who wrote them thought about it. The rule lived in a paragraph of `ops/brain/README.md` and in that person's head, which is the state a rule is in just before it stops being followed: the next section added to the brief would have printed real names and numbers into a public log, and nothing would have objected.
- **Fix.** `scripts/guards/r14-contact-in-ci.mjs` — every step that invokes an entrypoint is read, and one that neither redirects stdout nor sets the fixture fails the build. The fixture replaces each number and each name one for one, so the logged brief and the delivered brief agree on every count. A job-level `env:` counts as setting it for the step, because it applies to every step of that job.
- **Check.** `scripts/guards/r14-contact-in-ci.mjs` (`pnpm check:rules`, and `__tests__/rules-enforcement.test.ts`). Red: `FAIL r14 — .github/workflows/brain-brief.yml:70 ops/brain/daily-brief.mjs prints to the public log: this step neither redirects stdout to a file nor sets BRAIN_FIXTURE_PHONES=1, so a real contact would be published`.

### R15 — Every number in a report comes from the system that did the work

- **Rule.** A count in a run report is evidence only if the thing that did the
  work returned it: rows the database says it wrote, ids it handed back, a count
  the read itself reported. A number computed at decision time, or a batch
  failure downgraded to a warning, is not a number. A report that cannot be
  reconciled with its own inputs — fetched against written + merged + skipped +
  errors — is a **failed run**, whatever status it printed.
- **Failure.** 2026-12-21 · `packages/inventory-pipeline/src/orchestrator.ts`
  (`counters.merged++` at decision time; `counters.written += pending.length`
  after an upsert that skipped every row; a failed `updateMany` caught and
  pushed as a warning) and
  `apps/sierra-estates-realty/lib/inventory/tier-pipeline.ts` (`loadExisting`
  accepting a truncated index without comparing it to the table) · five
  separate pieces of machinery each reported success for work that did not
  happen, in one day, and every run answered HTTP 200. The last of them: an
  index that silently held a fraction of the table, so the pipeline re-inserted
  rows it already had — 38 duplicate rows into live inventory in one day.
- **Fix.** `insertMany` upserts on a real `UNIQUE (code)` constraint
  (migration 092) and reads back the ids of codes it skipped; `updateMany` and
  the per-row `update` compare affected rows and throw on zero; `loadExisting`
  compares the index it loaded against `count(*)` and pages the table when they
  differ; the store's warnings are drained into `report.warnings` so a degraded
  read is a line in the report, not a silence.
- **Check.** `packages/inventory-pipeline/src/__tests__/pipeline.test.ts` ›
  "R15 — a report that cannot be reconciled with its inputs is a failed run":
  a store whose batch reports zero applied rows must leave `report.failed` true,
  and the route turns that into a 500 and a `failed` ledger row. Red proof: make
  `flushPatches` ignore the count again and the case fails.

### R16 — A free budget that is idle is spent on the business, not on itself

- **Rule.** An agent, bot or background engine that has free capacity and no
  assigned task takes the next open research target before it goes quiet. The
  targets, in this order: **owner units we do not hold**, then a competitor,
  then an operating method, then marketing. "Free capacity" is a provider that
  is enabled, keyed, out of cooldown **and not one of the paid ones**
  (`lib/server/research/core.ts` > `freeBudgetGate`); `activeReadyCount > 0`
  alone is not the test, because it counts a row whose key env is
  `ANTHROPIC_API_KEY` exactly like a free one. A run spends at most one model
  call per target and six page fetches, and it writes findings, never production
  rows. A run walks the whole ladder, owner units first. A finding carries a source URL the run fetched itself, one fact we did
  not already have, an area resolved against `compounds` or the ladder, and one
  owner lane that can act on it. A unit is identified by its facts — the
  compound, the price and the size — not by the sentence a model wrote about
  them and not by the district string it happened to choose. The owner-units
  lane reads the feed's own listing data before it asks a model anything, and a
  listing whose page names a street or a district instead of a compound is
  dropped as `unit_without_compound`: a note about an area is not a unit, and
  that distinction is the difference between a ledger of leads and a ledger of
  sentences. On 2026-12-27 the fetcher kept the first 400 KB of a 1.35 MB feed
  page and the listings began at character 850,685, so the lane was asked for
  compounds and prices from a page that no longer had any: the same flat was
  reported as new at 09:25 on 2026-12-22 because the model wrote
  "التجمع الخامس" at 01:27 and "التجمع الخامس, مدينة القاهرة الجديدة, القاهرة"
  later. The area is display. And a finding found after the day's digest is not
  dropped: the ledger keeps what it still owes him (`pending`) and the next
  digest shows it first. No finding, no message: silence is a valid
  result and a `0 new` line is the honest record of it. **A run's `ok` means
  every lane that was due ran and returned.** A lane whose fetch or extraction
  failed makes the run `partial` (some lanes returned) or `failed` (none did),
  and the lane carries its own `state` and `error` in the record. A lane with
  no verified source (`no_source`) and a lane that ran and found nothing
  (`empty`) are both zero findings and they are not the same thing: neither
  fails the run, and the record never lets them read as one another.
- **Failure.** 2026-12-22 · `app/api/cron/idle-self-improve/route.ts` and
  `workflows/runner.js:1746` · the only job spending free tokens ran daily at
  03:30 **on the operator's PC** and produced four kinds of output, all about
  the code: harness score, RAG accuracy, NLP seed count, GitHub OSS radar.
  `lib/server/web-search.ts` was reachable from exactly one caller, the chat
  bridge. In six weeks of free capacity the system never once searched the open
  web for a unit, an area, a competitor or a channel, so the only owners in the
  book were the ones who wrote to us first.
- **Fix.** The run is `scripts/research-sweep-run.mjs`, executed by
  `.github/workflows/research-sweep.yml` in GitHub Actions — **not** in the
  Worker. `app/api/cron/research-sweep/route.ts` only dispatches that workflow,
  on the existing 3-hourly `25` slot (`AUTOMATION_JOBS`, `window: null`,
  `dedupeHours: 6`), and a dispatch that cannot be made writes the reason to the
  ledger and answers 500 rather than a green. The job is `fireAndForget` in
  `AUTOMATION_JOBS`, because the run writes its own ledger row: the dispatcher
  answers as soon as the handoff is accepted and records its own row after the
  response, since on 2026-12-22 the isolate was killed writing that row and the
  caller read 503 for a dispatch that had landed and whose run then succeeded. The code is
  `lib/server/research/` (the gate, the ladder, the five gates, one run),
  `ops/research/` (the ladder as a document and the first run),
  `scripts/research-sweep-preview.mjs` (the same sweep on a laptop), a
  `when_idle` lane per agent in `agents/fleet.json` consumed by
  `agents/run-agent.mjs --idle`, and `## Research` in the Brain build reading
  `unified_memory` key `research_latest`.
- **Why not the Worker.** Three production runs inside the route answered HTTP
  503 at 19.35 s, 11.5 s and 4.6 s as the work shrank, while the route's auth
  path answered 401 instantly. A Worker alive at the door and killed inside the
  job is at a hard resource limit; shaving the work only shortened the wall
  clock. The repository already runs its heavy reads this way
  (`brain-brief.yml`, `inventory-snapshot.yml`).
- **Check.** `scripts/guards/r16-idle-research.mjs`. It runs the real gate
  against fixtures: a paid-only quota must answer not-ready, a finding with no
  `source_url` must be dropped **as** `no_source_url`, a price without an
  evidence line, a phone number, and a URL the run never fetched must each be
  dropped for their own reason, the digest and run caps must hold, and the same
  unit re-worded must fingerprint the same while a different price must not.
  It also runs the market benchmark lookup against the real file in
  `ops/research`: a published bucket must return its date and its n, a bucket
  below the minimum sample must refuse rather than quote, an unknown compound
  must refuse, and Dubizzle must stay absent. The sentence shown beside a price
  is checked too: nothing at the median, the number with its date and n at 30%
  above it, and silence — not a dash — for a thin bucket and for a compound the
  benchmark does not cover. Red proof: return the thin row as
  a hit and it fails with `a bucket below the minimum sample returns a number
  instead of refusing, so a thin sample is quoted as an average`.
  It also fingerprints the same unit with two spellings of its district and
  requires one hash, and requires `mergePending` to carry an earlier run's
  finding into the next digest ahead of a newer one. Red proof: put the area
  back into the fingerprint basis and it fails with `the same unit fingerprints
  differently when the model spells the district differently, so he can be sent
  the same flat twice`; drop `mergePending` and it fails with `a finding found
  after the last digest is not carried into the next one, so it is never sent`.
  It also runs two lanes through the real `runSweep` with the extraction
  failing for one: the run must not answer `ok`, the failed lane must carry
  `state: failed` and its error, a run where every due lane fails must answer
  `failed`, and a lane with no verified source must read `no_source` rather
  than a failure. Red proof: put `status: extractOk > 0 ? 'ok' : 'failed'`
  back and it fails with `a lane whose extraction failed still leaves the run
  status ok, so a dead lane reports success`.
  Red proof: hash the `claim` first again and it fails with `the same unit
  re-worded fingerprints differently, so a bullet he already received can come
  back as new`; drop the price from the fact basis and it fails with `two units
  at different prices share a fingerprint`. Also: remove `if (!source) return fail('no_source_url')` and it fails with
  `research-sweep builds a finding with no source_url and the gates answer
  "source_not_fetched_this_run"`; make `freeBudgetGate` ignore the paid list
  and it fails with `the free-budget gate answers ready when the only key is a
  paid one (OPENAI_API_KEY)`; remove the phone check and it fails with `a phone
  number is not dropped for that reason`.

### R17 — No number reaches a report before it is read from its source

- **Rule.** A number, a state or a link in a report is read from the system that
  owns it, today. Another agent's report is a claim, not evidence: it is checked
  like anything else. A number remembered from an earlier run is not evidence for
  this one. If the source cannot be read, the report says "not confirmed" instead
  of carrying a plausible number. And the stronger half, which he pushed to at
  01:55 on 2026-12-22: when it is known that something will come out wrong, it is
  stopped before it happens. The report is not the action; the stop is the action.
- **Why it exists.** He asked for this rule at 02:02 on 2026-12-22. It was
  written down as a todo instead of as a line in this file, and the same class
  of mistake came back three times that night: reports to him carried counts
  nobody had read. A rule that lives in a conversation is a rule that is
  re-learned every time somebody new reads it.
- **Failure.** 2026-12-22 · three times in one night, in reports to him rather
  than in code. There is no file and line to point at: the failure was in what
  was said, and the record is the conversation of that day. 2026-12-23 · again,
  and this time the bad numbers came from an agent's report rather than from his
  own notes: "11,027 failed sends" (an old bulk cancellation; 50 rows failed in
  seven days) and "34,627 due reminders with no recipient" (the recipient sits on
  each row as `reminder_chat_id`; 195 went out in the last 24 hours), and a 09:00
  brief carrying "1,287 sale-at-rent rows came off the site, 280 reclassified",
  which no diff of two daily snapshots could reproduce under eight definitions.
  All four figures are forbidden in anything he is sent.
- **Fix.** This rule, in the file he reads first; the machine half of it in R15 —
  a run's number comes from the thing that did the work, and a report that
  cannot be reconciled with its own inputs is a failed run; and, from
  2026-12-23, the writing half in `scripts/guards/r17-unsourced-figures.mjs`.
- **Check.** `scripts/guards/r17-unsourced-figures.mjs`, registered in
  `scripts/guards/run-all.mjs`. It reads the report directories out of the jobs
  declared in `agents/run-agent.mjs` — one `writes:` per lane — so a lane that
  starts landing reports is covered without editing the guard. A paragraph of
  prose that carries a figure and no source beside it fails, naming the figure
  and the line. A source is one of five and nothing else: a table name
  (`listings`, `public.listings`, a snake_case token), a URL or a route path, a
  query (`GET x?select=`, `SELECT … FROM`, `count(*)`), a file path with a line
  (`scripts/x.mjs:42`), or the words for "not confirmed" (English or Arabic).
  Red proof: a planted `agents/reports/planted.md` holding "1,287 sale-at-rent
  rows came off the site overnight, and 280 were reclassified" fails on that
  line with both figures named; remove it and the guard passes.
  Boundaries, because a guard that cries wolf is switched off: a figure inside a
  fenced block or a table row is not checked (a table carries one source line for
  the block, and demanding one per row would fail every honest machine table); it
  proves a source is beside the number, never that the source supports it; a
  year, a date, a clock time, a list ordinal, a rule or PR number, a version, a
  SQLSTATE and any token mixing digits with letters are not figures; and a bare
  integer of twenty or less with no unit is read as a count of items in the
  document. What it cannot see: a report an agent sends as a message instead of
  landing as a file. That gap is named in `docs/RULES-STATE.md`, not closed.
  R23 in an earlier draft of this list repeated this rule in different words; it
  is not repeated here, and the number is not reused, so a reference to R23 still
  resolves here.

### R18 — Nothing he asks for today is re-dated to tomorrow

- **Rule.** Work he asks for today is done today, or he is told it cannot be and
  why. Never "tomorrow" and never "in N hours" as an answer to a request made
  today. A time given is a time kept, or a miss stated at the time it happens.
- **Failure.** 2026-12-22 · a request made that day was answered with
  "tomorrow" and, separately, with a number of hours. No file and line: the
  failure was in what was said to him.
- **Check.** None mechanical. Judgement, held by the writer.

### R19 — The number he publishes is 01133892192

<<<<<<< HEAD
- **Rule.** `01133892192` is the line on every surface a client or a staff
  member can read: listings, the site, the admin, the brochures, the feeds.
  `01092048333` is dead and must not appear anywhere, in any spelling.
=======
- **Rule.** `01133892192` is the published contact number on every surface a
  client or a staff member can read: listings, the site, the admin, the
  brochures, the feeds. The retired number `01092048333` is dead and must not
  appear anywhere, in any spelling.
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
- **Why the check searches spellings.** A bare-digit grep missed a whole admin
  widget for a night, because the number was stored spaced and dashed. The check
  strips separators before it compares, and it looks for the local form, the
  `+20` form and the `0020` form.
<<<<<<< HEAD
- **Failure.** 2026-12-21/22 · `01092048333` was published on every listing
  through `publish-all-owners-to-propertyfinder.mjs`, in the feed, in the public
  downloads and on the admin screens; 10,651 occurrences repo-wide and 1,000
  instances in `propertyfinder-feed.xml` alone. A client could read a number
  that had not existed for months.
=======
- **Failure.** 2026-12-21/22 · the retired line `01092048333` was published on
  every listing through `publish-all-owners-to-propertyfinder.mjs`, in the feed,
  in the public downloads and on the admin screens; 10,651 occurrences repo-wide
  and 1,000 instances in `propertyfinder-feed.xml` alone. A client could read a
  number that had not existed for months.
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
- **Fix.** `#683` (`ad861e0ef`) — the constant is `01133892192`, the old number
  `01092048333` is out of `DECLARED` in `scripts/guards/r02-contact-literals.mjs`
  so every screen still printing it fails, and the export writes the current
  line.
- **Check.** `scripts/guards/r19-dead-number.mjs` — it strips every separator
  before comparing, so a spaced or dashed spelling cannot hide. Red: `+20 109
  204 8333` in a source file answers `FAIL r19 — src/b.ts:1 the dead line
  01092048333, in a spelled-out form`.
- **It is not wired into `pnpm check:rules` yet, and that is deliberate.** Run on
  main on 2026-12-22 it found **4,465** occurrences: **124 in code and config**
  (scripts, workflows, admin screens, the deploy workflow's `WA_ADMIN_NUMBER`)
  and the rest in generated data snapshots (`data/*.json`,
  `propertyfinder-feed.xml`). A guard wired red on main stops every other pull
  request, so the cleanup comes first and the wiring is the last commit of it.
  Until then this rule is red and this line says so rather than pretending the
  check is holding.

### R20 — The brand is Sierra Estates

- **Rule.** The name is Sierra Estates. Not Emerald Estates, not Sierra Blu, not
  Sierra Blue. In code, copy, filenames, decks and metadata.
- **Failure.** 2026-12-22 · variants of the name appeared in copy written by an
  agent that had read them in an older draft.
- **Check.** `scripts/guards/r20-brand-name.mjs`. Red: write `Emerald Estates`
  into a source file and it answers `FAIL r20 — <path>:<line> the brand is
  written as "Emerald Estates"`.
- **Not wired yet, for the same reason as R19.** Its first run on main found two
  kinds of hit: real copy (the client property view renders `SIERRA BLU REALTY`)
  and things that must stay as they are — the registered legal entity name in
  `lib/config.ts`, the colour name `Sierra Blue Navy`, and tests that assert the
  legal name. The fix is to correct the copy and mark the rest with `brand-ok:`
  and a reason, then wire the guard. Until then this rule is red and this line
  says so.

### R21 — No personal name in a video, a deck cover or a title card

- **Rule.** A video, a deck cover, a poster or a title card carries the company,
  never a person's name. His recording is his, and his name does not go on it
  unless he says so.
- **Failure.** 2026-12-22 · a recruitment film's title card carried a name that
  had to be cut out of the first two seconds of the recording.
- **Fix.** The cut and the re-encode, and this rule.
- **Check.** Not written yet, and named here rather than faked. The mechanical
  part is narrow and real: an asset filename, a subtitle track or a title-card
  config that contains a personal name. Until that guard exists this rule is
  held by reading the card before it ships.

### R22 — His words are the words

- **Rule.** Copy he wrote is used as he wrote it. Never rewritten, never
  improved, never extended with a line he did not ask for. If he sends a
  recording, produce the recording; do not author a script around it.
- **Failure.** 2026-12-22 · a recording he sent came back as a proposed script
  with four beats and a draft for approval. He had asked for his recording,
  produced as it is.
- **Check.** None mechanical. Judgement, held by the writer.

### R24 — An explanation of a sheet, a table or a dashboard is a screenshot

- **Rule.** When he asks what a number means or why a page looks the way it
  does, the answer is a picture of the thing, not a paragraph about it. Prose
  can carry the caveat; it cannot carry the explanation.
- **Failure.** 2026-12-22 · an explanation of a table arrived as prose while the
  table itself was one URL away.
- **Check.** None mechanical. Judgement, held by the writer.

### R25 — Never "waiting on you"

- **Rule.** Never say "waiting on you" or "we are waiting". Name the exact thing
  needed, in one line, and the decision it unblocks. A person who is told they
  are the blocker without being told what for cannot act.
- **Failure.** 2026-12-22 · "waiting on you" was said to him more than once
  without the one line that would have let him answer.
- **Check.** Greppable in the reports we write, not in the code. Not guarded.

### R26 — Programming decisions are made here; anything of taste comes back to him

- **Rule.** A programming decision — structure, a fix, deleting dead code, a
  refactor — is made and executed without coming back to him. Anything Egyptian,
  anything of taste, and anything written in his voice comes back to him first.
- **Failure.** 2026-12-22 · the line was in a conversation rather than in this
  file, so both mistakes happened: he was asked to decide programming questions
  he had already delegated, and copy was changed without him.
- **Check.** None mechanical. Judgement, held by the writer.

### R27 — Never change data in bulk to fix a display problem

- **Rule.** When a screen shows something wrong, close the source that writes it
  first, then decide the existing rows separately, with real counts and a
  revertible commit. A bulk rewrite to make a page look right destroys the
  evidence of what the page was showing.
- **Failure.** 2026-12-22 · a data hold was proposed to fix what was a rendering
  problem; the number on the page was right and the page was wrong.
- **Check.** None mechanical. Judgement, held by the writer.

### R28 — The admin is Arabic and English together, always

- **Rule.** Every admin screen shows both languages at once. Not a toggle, not a
  switch that hides one behind the other. Arabic leads, English is beside it.
  The toggle may stay as a preference for which leads; it may not be the only
  way to read the other language.
- **Failure.** 2026-12-22 · the tasks page was built with a language toggle, so
  a reader who does not read Arabic saw an Arabic screen with one button
  standing between them and the work.
- **Check.** Not written yet, and named here rather than faked. It is checkable
  in the rendered page: for each admin route, the served HTML must contain a
  label in Arabic script and a label in Latin script for the same control, with
  no toggle required. Until that test exists this rule is held by the reviewer.

### R29 — Never a static image under a live badge

- **Rule.** A badge that says live, real-time, synced or updated is only ever
  attached to state read from the thing itself. If the state cannot be read, the
  surface says unknown. A picture with a live badge is a claim nobody checked.
- **Failure.** 2026-12-22 · a static screenshot sat under a live badge on an
  admin surface, so a stale picture read as current.
- **Check.** Not written yet, and named here rather than faked. Checkable in the
  rendered page: a live badge must sit on an element whose content comes from a
  read, and a static image inside a live container is a failure. Until that test
  exists this rule is held by the reviewer.

### R30 — A deploy is not green until the served artifact proves it

- **Rule.** A deploy's success is evidence of what the deploy did, never of what
  the site serves. A change ships with a marker — a string it adds to the bytes
  the browser receives — and the deploy fails when that marker is absent from the
  served page or the stylesheets that page links. A check that could not look
  says so out loud; it never reads as a pass.
- **Failure.** 2026-12-22 · #655 and #656 · both merged, both deployed green,
  and neither CSS rule was present in any served stylesheet while older CSS from
  the same file was served. The deploy proved a commit was live and nothing
  about the page. The Next build cache, keyed on the lockfile and
  `next.config.ts`, could not be invalidated by a CSS change and kept serving
  the old bytes.
- **Fix.** `scripts/check-deploy-markers.mjs` runs after the Worker deploy: it
  fetches each path in `.github/deploy-markers.txt`, follows the stylesheets
  that page links, and fails with `::error::` when a marker is absent. When the
  zone answers a WAF challenge instead of the page, it reads the same Worker
  from its workers.dev host and says which vantage point proved the bytes; if
  neither can see them, it fails. The build cache is gone from the deploy job.
- **Check.** `node scripts/check-deploy-markers.mjs`, run by
  `deploy-cloudflare.yml` after the deploy. Proven red on 2026-12-22 against
  production with a planted absent marker: `MISSING  /ar
  se-marker-that-does-not-exist-20261222`, exit 1. With no markers listed it
  prints a `::notice::` skip rather than passing silently.
- **Still open.** The marker set is per change and hand-maintained: a change
  that adds no line is not asserted, and the notice is the only signal of that.
  Closing it means deriving the marker from the change rather than trusting the
  author to add one.
- **The served commit (added 2026-12-22, 15:15).** The deploy that finished at
  15:15 reported `gate=success deploy=success` and shipped `0ff8b31f` while
  main's head was `d2bdb18`: a commit older than the one it set out to ship,
  reported as a pass. The read-back that existed asked Cloudflare for the
  version's tag and, whenever it could not read that tag, printed a warning and
  exited 0 - the same cannot-fail shape the rule was written about, one layer
  down. So the proof is now the served bytes: `app/api/version` answers with the
  sha the artifact was built from (`NEXT_PUBLIC_BUILD_SHA`, inlined by the build
  in `deploy-cloudflare.yml`), and `scripts/verify-served-commit.mjs` compares
  it - equal passes; a served commit OLDER than the requested one fails; a
  served commit NEWER is a later deploy that landed while this one ran, so it is
  superseded-while-running and not a failure; a commit that cannot be read fails,
  because "cannot prove" is not a pass.
- **Check (served commit).** `scripts/guards/r30-deploy-proves-served-commit.mjs`.
  Red on the historical shape: put the warn-then-`exit 0` branch back in the
  verification step and it answers `FAIL r30-deploy-proves-served-commit -
  .github/workflows/deploy-cloudflare.yml:671 a verification step warns and then
  exits 0, so it passes on the path where it could not verify`. The comparison
  itself was exercised four ways against a local server: equal (pass), older
  (exit 1), newer (pass, superseded), `unknown` (exit 1).

### R31 — The migrations the Worker bundles are the migrations in the repository

- **Rule.** Every file in `supabase/migrations` has a byte-identical copy in
  `apps/sierra-estates-realty/supabase/migrations`, and every copy has a source at
  the root. The Worker cannot read a repo-root path, so the copy is what ships.
- **Failure.** 2026-12-22 · the two trees · one migration existed at the root and
  not in the app copy, so the deploy never saw it: main went red and every deploy
  stopped for two hours. The app directory was also gitignored, so `git add` on the
  mirror printed nothing and the commit looked complete (fixed in #737).
- **Fix.** the copy was restored byte for byte, and the ignore that made the
  omission invisible was removed for the migrations folder only.
- **Check.** `scripts/guards/r31-migrations-mirror.mjs` in `pnpm check:rules`. Red:
  deleting one app copy fails with `missing: supabase/migrations/<file> exists and
  the app copy does not, so the deploy never sees this migration`. It also fails a
  copy with no root source, which would be a migration nobody can trace.

### R32 — A price must be possible for the row it sits on
- **Rule.** A listing's price is refused at the write when it cannot be true for its own mode: a sale below the sale floor is a monthly rent written into a sale row, a rent above the rent ceiling is a sale price written into a rent row, and a rent below the rent floor is a number that was read wrong. (The rent floor closed a hole found on 2026-12-26: three rents were live on the site at 8, 8 and 6 EGP a month for 175, 160 and 155 sqm, and the rule only looked upward on a rent row.)
- **Failure.** 2026-12-22 · `public.listings` · 2,434 rows carried a monthly rent band on a listing whose mode is sale, and the scoring engine could not score price on 228 of 380 units because of it. Every door wrote whatever number the message held; nothing refused the row, and the contradiction surfaced on a page a customer reads.
- **Fix.** `packages/db/lib/price-sanity.ts`, called from every listings write in `packages/db/lib/records.ts` (insert, insert many, upsert, upsert many). The bands are 500,000 EGP sale floor, 400,000 EGP rent ceiling and 1,000 EGP rent floor, the first two the same numbers the Arabic parser already uses and the third the number the publish gate has carried since migration 126, so the read stage, the write stage and the gate cannot disagree. No production data was changed: this refuses new contradictions and leaves the 2,434 existing rows for a data decision.
- **Check.** `scripts/guards/r32-price-sanity.mjs` in `pnpm check:rules`. Red: removing `assertPriceSane` from `insertRecord` fails with `insertRecord writes to listings without calling assertPriceSane`. The refusal itself is proven in `__tests__/price-sanity.test.ts`: a sale row at 40,000 is refused, a sale at 4,500,000 passes, a rent at 5,000,000 is refused, a rent at 8 and a rent one pound under the floor are refused, a rent at the floor passes, and a row whose mode cannot be read is left alone.
- **Not done, and named.** The 5,000,000 placeholder is not refused: it is also a plausible villa price, so a rule against it would reject real listings. That is a data decision, not a shape. The rent floor is not in `packages/arabic-nlp/index.js` yet: the parser can still hand a low rent to a writer that now refuses it, which is a refusal and not a wrong row, but the two stages should converge on one module.
- **Five bands, five values.** While adding this, the guard found the repo already carrying `RENT_PRICE_CEILING_EGP` 400,000, `RENT_RESALE_THRESHOLD_EGP` 1,000,000, `PRICE_PER_SQM_CEILING_EGP` 500,000, `PRICE_GATE_CEILING_EGP` 500,000 and `SALE_PRICE_FLOOR_EGP` 2,000,000 in four files, plus the parser's own pair. They are declared in r01's exception list so they cannot hide, and converging them is open.

### R33 - A paging loop's exit test is the raw page size
- **Rule.** End-of-data is a short page from the source, never a page a filter thinned. A loop that pages a source decides it has reached the end from the number of rows the source returned, not from the number that survived a filter applied to them.
- **Failure.** 2026-12-22 - `app/api/inventory/route.ts` - the public listing read paged 1,000 rows at a time up to a 5,000-row budget and dropped each page's price-gated rows before appending it, then asked `data.length < PAGE` whether that was the last page. One gated row in the newest page ended the read after 1,000 of 5,000 rows, so the owner's public selection was ranked over a fifth of its budget while the code said otherwise. Measured on the live project: 14,604 publishable rows, 168 price-gated.
- **Fix.** `4a62020c6` - page on the raw page size, and report the pool the selection was drawn from (`selection.rowsRead`, `photographedPool`, `hiddenWithoutPhoto`) so the number is checkable from the response instead of from the source. Measured after: `rowsRead` 4,883 of 5,000.
- **Check.** `scripts/guards/r33-page-exit-on-filtered-size.mjs`. Red: `FAIL r33 - app/api/inventory/route.ts:262 data decides the end of a paged read, but its value is a filtered array`.
- **Why R5 did not catch it.** R5 asks whether a limited read is filtered for a population predicate. This was the other half of the same shape: a filter changing a loop's exit. Both rules exist because one did not cover the other.

### R34 - A cron that answers success has written its run

- **Rule.** A cron route that answers success and names a run has written that run row before it answers. A green answer with no run behind it is indistinguishable from work that never happened, and it is worse than a red one: nothing retries it.
- **Failure.** 2026-12-22 - `app/api/cron/research-sweep/route.ts` exited 0 with no `run_id`. Nothing in the response was false and nothing was recorded either, so the sweep read as healthy while the ledger had no row for it.
- **Check.** `scripts/guards/r34-cron-records-its-run.mjs`. Red: strip the run writer from the route and it answers `FAIL r34-cron-records-its-run - app/api/cron/research-sweep/route.ts:1 answers success naming a run it never wrote`.
- **Declared exception.** `client-followup` takes its run id from `buildDailyPlan`, so its run is written by the thing that does the work, not by the route. The guard names it rather than being widened.
- **What this does not cover.** Seven cron routes answer success without claiming a run at all. Each needs a decision about where its outcome lives, and they are recorded in `docs/RULES-GAPS.md` rather than asserted here.

### R35 - A phone written to a contact column is a number

- **Rule.** A value written to a phone column on a contact table must be a phone: no letters, and at least eight digits once separators are stripped. The check is at the write, on every write path, not at the dialler.
- **Failure.** 2026-12-22 - a broker-sheet sentence became a phone number in 7,042 lead rows. Nothing refused it, because the value was a string and the column was a string.
- **Fix.** `packages/db/lib/phone-sanity.ts` (`phoneProblem`), called from `packages/db/lib/records.ts`: `insertRecord`, `updateRecord`, `upsertRecord` and `updateRecordsWhere` throw, and `insertRecords` / `upsertRecords` refuse the row, count it and name it, so one bad row in an import does not become an outage.
- **Check.** `scripts/guards/r35-phone-is-a-number.mjs` and `__tests__/phone-sanity.test.ts`. Red: remove the call from `insertRecord` and it answers `FAIL r35-phone-is-a-number - packages/db/lib/records.ts:338 \`insertRecord\` writes rows without asking whether a phone can be a phone`. The guard found two write paths the fix had missed (`updateRecord`, `updateRecordsWhere`) on its first run.
- **What it does not cover.** It does not prove a phone belongs to the person it is attached to, and it does not rewrite a number's format. Both are separate questions.

### R36 - A run that opens a row closes it

- **Rule.** A file that opens a run row closes it on every exit: success, failure, and the path where the invocation runs out of budget. A run left open reads as running forever, so the next schedule sees work in flight that will never finish.
- **Failure.** 2026-12-22 - `finishRun` ran out of budget and wrote nothing, leaving a run row that never closed. The dispatcher's deadline expired while the run still looked alive.
- **Check.** `scripts/guards/r36-run-closes.mjs`. Red: drop the close calls from `app/api/cron/dispatch/[job]/route.ts` and it answers `FAIL r36-run-closes - app/api/cron/dispatch/[job]/route.ts:1 opens a run row and never closes it`.

### R37 — An applied migration is history; never edit it, not even a comment

- **Rule.** A migration file recorded in the live ledger is a record of what ran.
  It is never edited afterwards: not a comment, not a number, not whitespace. A
  correction is a new migration. The only exception is a reviewed entry in
  `supabase/migrations/.ledger-drift-accepted`, which states what was edited and
  what the live database shows for the objects that file creates.
- **Failure.** 2026-12-22 — `20261120_052_listing_waiting_list.sql` was applied
  2026-12-21 (checksum `5ee5292ec0d7693d`). #705 replaced the dead phone number
  inside one of its comments (commit `bcbb676c`, one line, no DDL).
  `Deploy Supabase (schema + migrations)` then refused every push that touched
  `supabase/**` — "re-running an edited, already-applied file is not safe" — so
  103 and 104 were never applied. 103 was reported as done while the Property
  Finder admin kept counting 91 sellers as buyer leads. Fixed in #733: 052 joined
  `.ledger-drift-accepted` with the live-shape evidence, and the chain applied
  103 and 104 at 12:02 on 2026-12-22.
- **Check.** `scripts/apply-supabase-migrations.mjs` recomputes every recorded
  file's checksum and fails the deploy on a mismatch unless the file is named in
  `.ledger-drift-accepted`; `__tests__/supabase-migration-chain.test.ts` pins
  that allowlist, so adding an entry is a deliberate change and not a way to make
  a red run green.

### R38 - A dedupe window is at most a quarter of the interval between the runs it guards

- **Rule.** A job's dedupe or cooldown window may cover at most a quarter of the interval between its own runs: a daily job carries at most six hours, a three-hourly job at most forty-five minutes. A window is there to stop two schedulers doing the same work twice; a window long enough to reach the next scheduled run stops the job instead, and does it by recording an honest-looking `skipped` run.
- **Failure.** 2026-12-22 - a once-a-day ingest slot skipped itself on a 12-hour dedupe guard and nobody noticed for hours. The `skipped` row was truthful about what the code did and silent about what it cost.
- **Decision.** 2026-12-22 - the cap is a quarter, not "shorter than the interval". A 20-hour window on a 24-hour job does not skip the job outright; it leaves a four-hour blind spot in which the next run silently skips, which is the same failure. Applied the same day: six jobs at 20 hours and `memory-consolidation` at 12 hours came down to 6; `sync-leads` from 8 to 6; the three 3-hourly jobs from 2 hours to 45 minutes; `sync-master-sheet`, which carried a 20-hour window with no declared cadence at all, to 0, because a deliberate manual dispatch must run.
- **Check.** `scripts/guards/r38-dedupe-window-under-cadence.mjs`, read against `expectedEveryMinutes` in `lib/server/automation-jobs.ts` - the same field the staleness guard reads, so a job cannot be scheduled in one place and bounded in another. Red: `maintenance` at `dedupeHours: 8` answers `FAIL r38-dedupe-window-under-cadence - lib/server/automation-jobs.ts:87 \`maintenance\` dedupes for 8h (480 min) against a 1440 min cadence, above the 360 min quarter cap - a window that long can swallow the job's own next run`. Eight hours passed the earlier version of this guard, which is why the cap was tightened and the plant re-run.
- **What it does not cover.** A job with no declared cadence cannot be bounded by this guard; `sync-master-sheet` is why the rule now says so in the same breath as the check.

### R39 - A counter that only ever reads zero is not a status

- **Rule.** A field in a zeroed counter block must be written somewhere other than the zero it starts at. A counter that nothing increments reports a status no code path can produce, and a reader has no way to tell that from a clean run.
- **Failure.** 2026-12-22 - `skippedDuplicate` in `packages/inventory-pipeline/src/orchestrator.ts` was declared, zeroed in `emptyCounters()`, summed into `report.totals.skipped` and read by the admin summary, and never written. The pipeline does not skip duplicates at all: it refreshes them in place. Every report said "0 duplicates skipped" because nothing could have said anything else.
- **Fix.** The field is gone; the `pf_skipped_dupe` column keeps writing `0` with the reason in a comment, so no row's shape or value changes.
- **Check.** `scripts/guards/r39-no-phantom-counter.mjs`. Red: put `skippedDuplicate: 0,` back in `emptyCounters()` and it answers `FAIL r39-no-phantom-counter - packages/inventory-pipeline/src/orchestrator.ts:247 \`skippedDuplicate\` is initialised to 0 and never written anywhere - a status no code path can produce`.
- **Why it is narrow.** Widened to every `field: 0` in the tree it flagged 36 fields, nearly all legitimately written through a spread or a map. A guard with 35 exceptions is a guard nobody reads, so this one only reads blocks whose every value is `0`.

### R41 - Gemini refuses requests from Egypt, so a Worker here uses Workers AI

- **Rule.** A model call from this deployment does not go to Gemini. The free path is the account's Cloudflare `AI` binding (keyless, not geo-blocked, ~10k neurons/day). Anything that reaches for Gemini from a Worker in this account will get a 400 and should not be diagnosed as a bad key or a bad model.
- **Fact.** 2026-12-22, read live from the provider health row: `HTTP 400 ... "User location is not supported for the API use." status: FAILED_PRECONDITION`. The request originates in Egypt, and the Gemini API does not serve it from there. The second enabled provider, Pollinations, answered `HTTP 401 ... A valid API key is required`, so the catalog had no working provider at all while the queue executor was claiming rows.
- **Fix.** The queue executor tries `runWorkersAi` (lib/server/cloudflare-ai.ts, the `AI` binding) first and treats the provider catalog as the fallback. That is the order for any Worker-side model call here: binding first, catalog second.
- **Check.** None mechanical. A provider row's `health.lastError` carries the 400 verbatim, which is where this was read; `/api/admin/llm-router` shows it per provider.
- **What it does not cover.** A machine outside Egypt can use Gemini normally. This is a constraint of where the Worker runs, not of the key or the model.

### R42 - A matcher must be proven on a real positive, and a negation is never inferred from a leading word

- **Rule, first half.** A pattern that claims to recognise a phrase must be run against the exact strings the product writes, in every language it claims to handle. A regex that silently never matches its own case is the same defect as a guard that cannot fail, one layer down.
- **Rule, second half.** A negation is never inferred from a leading word. "لا، محتاج قرار" means the opposite of "nothing is left", and a rule that closes that row as done is the lie the rule exists to prevent.
- **Failure.** 2026-12-22, `lib/server/queue-executor.ts`: `NOTHING_LEFT` ended every alternative with `\b`. In JavaScript `\b` is a boundary between `\w` and non-`\w`, and `\w` is ASCII only — after an Arabic letter it never matches. So `/لا شيء\b/` refused to recognise the very phrase it was added for, and every Arabic "nothing is left" closed as needs-a-person instead. The English alternative worked, which is why it looked fine. The same pattern also carried a bare `لا` alternative that would have closed "لا، محتاج قرار" as done.
- **Fix.** `(?!\p{L})` instead of `\b`, which is the same idea for any script, and the bare `لا` removed: only `nothing`, `none`, `n/a`, `لا شيء`, `ولا حاجة`, `مفيش` count.
- **Check.** The first half has one: the gate test runs `parseAnswer` against the literal Arabic and English strings the prompt writes. The second half has none, and this entry says so rather than implying otherwise — a rule about what a phrase *means* cannot be mechanised by a regex over its first word.

### R43 - A normalizer that erases a script gives every row in that script no identity

- **Rule.** A function that normalizes a name for identity must keep every letter of every script the business writes in. If it does not, a row whose name is written in that script normalizes to the empty string, the fingerprint gate refuses it, and the row cannot be written at all. The TypeScript and SQL copies of such a function are one rule written twice: a guard compares them on a fixture set, because a drift between them buckets a unit two ways and hides the duplicate that exists.
- **Failure.** 2026-12-22, `packages/inventory-pipeline/src/normalize.ts` and `public.norm_inventory_text` both folded with `[^a-z0-9]`. Arabic letters are not `a-z`, so `وايت ريزدنس`, `جولدن سكوير` and `النرجس الجديدة` all normalized to `""`. The research sweep's ingest run answered `offered: 2, written: 0, unfingerprintable: 2`, with the reason parenthesis empty — compound, area and price were all present; only the language was missing. It was never a sweep defect: any row whose compound is written in Arabic had no identity.
- **Fix.** `[^\p{L}\p{N}]+` with the `u` flag in TypeScript, and `[^\p{L}\p{N}]+` in `public.norm_inventory_text` (migration 116), then a recompute of `dedupe_bucket` that only touches rows whose stored value differs. Measured before applying, over all 29,436 rows: 42 rows change bucket, **0** newly share a bucket with a row they did not share one with before, 20 Arabic-compound rows become fingerprintable for the first time. Zero new merges is the number that makes it safe.
- **Check.** `scripts/guards/r43-normalizer-parity.mjs` reads the character class out of both implementations, applies both to a fixture set that includes three Arabic compounds, and fails when the classes differ, when the outputs differ, or when any fixture normalizes to the empty string. Red on the old class, green on the new one.

### R44 - A delete or an archive leaves a row behind, or it did not happen

- **Rule.** Every delete, archive and unarchive writes a row to an append-only
  log the application cannot rewrite: which table, which row, what the row
  contained, who did it. Every table a lead delete can reach carries the
  trigger, because a cascade only fires triggers that exist on the child. A
  mutation with no row in that log is a defect, not a cleanup, and the answer to
  "who deleted this" must never again be "the snapshot says it is gone".
- **Failure.** 2026-12-23, 04:56 EET. Comparing the daily snapshots of 22 Dec
  and 23 Dec: 1,958 listings gone. 121 were a cleanup that can name itself, 76
  carry another lane's shape, and 1,761 rows created 2026-09-27, already
  archived, were physically deleted inside the window. `status_history` holds
  zero archived transitions for any of them and `audit_logs` holds no delete
  events, so the database cannot say who deleted 1,761 rows, or when. The
  snapshot pair proves absence and nothing more. The same night, deleting 52
  leads took 9 viewings and 3,300 followups with them, also unlogged.
- **Fix.** `supabase/migrations/20261223_125_mutation_log.sql`:
  `public.mutation_log`, `public.log_mutation()` (SECURITY DEFINER, so the
  caller needs no write right on the log) and delete, archive and truncate
  triggers on leads, listings and every FK child of leads. The log refuses
  UPDATE, DELETE and TRUNCATE by trigger, and anon and authenticated hold no
  write grant on it. `public.mutation_log_coverage()` answers from the catalog
  whether each protected table's triggers exist and are enabled.
- **Check.** `scripts/guards/r44-mutation-log-covers-delete.mjs` reads
  `supabase/schema.sql`, finds every table that references `public.leads(id)`,
  and fails when any of them is missing from the migration's covered list. It
  also fails when the log table, the append-only triggers, the revoke or the
  SECURITY DEFINER writer is absent, and when a covered name is not a table (a
  typo silently skips, which reads as coverage). Proven red on 2026-12-23, five
  ways: the migration removed; a new `references public.leads(id)` child added to
  schema.sql; `viewings` dropped from the covered list (fails at
  schema.sql:801); the REVOKE removed; a covered name that is not a table.
  `scripts/mutation-log-probe.mjs`, run by
  `.github/workflows/mutation-log-guard.yml`, asks the live database and fails
  when a protected table is missing a trigger or has one disabled, which is the
  state a written-but-unapplied migration leaves behind.
- **Still open.** The log records a delete; it does not undo one. Reversal is the
  archive rule's job and this rule does not change it. Nor does it prevent a
  delete performed by a role that can disable triggers: the coverage check
  catches that on its next run, after the fact, rather than stopping it.

### R45 - A test's message argument belongs to its runner

- **Rule.** The same test file can run under Jest or Vitest depending on which
  directory it lives in. `expect(value, 'message')` is house style under Vitest
  and fatal under Jest: it throws `Expect takes at most one argument` before the
  assertion runs, so the test fails on the message rather than on the thing it
  guards. Root suites (`__tests__/` at the repository root) run under Vitest.
  App suites (`apps/*/__tests__/`) run under Jest. When you want a message,
  throw an `Error` instead.
- **Failure.** 2026-12-24, 05:19 UTC, pull request #902. Three assertions added
  to `apps/sierra-estates-realty/__tests__/phase13-security-sweep.test.ts` with
  a message argument. Jest failed all three with `Expect takes at most one
  argument` and none of the three assertions ran, so the guard read as broken
  while the code it guards was fine. The identical form is the house style in
  the root suites (`__tests__/public-downloads-privacy.test.ts` has used
  `expect(files, 'public/downloads still carries tracked spreadsheets: ...')`
  since 2026-11-01) and passes there, which is exactly why the mistake was easy
  to make: the line is correct in one directory and fatal in the other.
- **Fix.** The message became `if (scan.scanned === 0) throw new Error('...')`
  and the assertion stayed plain: `expect(scan.scanned).toBeGreaterThan(0)`.
- **Check.** The two runners hold this, not a guard. A guard could scan
  app-side test files for `expect(` carrying a second string argument; it does
  not exist, and until it does this rule rests on the two runners and on the
  person reading this line. The failure is loud (the suite goes red naming the
  line), never silent, which is why a guard is not urgent.

### R46 - A green names what it changed, and a red names why

- **Rule.** A run's verdict comes from evidence of the effect, not from the fact
  that something answered. Three shapes, all static: a cron route whose `success`
  is computed must also carry an `error` field, because a computed success can be
  false and the dispatcher reads `error` first; a worker that could not finish its
  item must not return a run-level success (`ran: true` with a status that means
  "nothing was closed"); and a deploy probe must name the commit it tested, or
  its green is about whatever happened to be serving.

  Twelve files carry this shape on the day the rule was written: the queue
  executor, the pump, the smoke probe in both its copies, and eight cron routes
  that answer `success: true` and name nothing. That is not twelve mistakes. It
  is what this codebase does by default - a route answers, and nothing asks it
  what it answered - and a rule that called that an accident would miss what the
  run-time half below is for. The baseline is the debt; the run-time half is
  what changes the default.

  There is a fourth shape of the same failure, and this rule does not check it:
  a green merge is not a deployment. On 2026-12-24 three merges landed in
  minutes, the deploy queue kept only the newest pending run, and main sat ahead
  of production with every light green - a run that never began cannot fail.
  That is not a wrong line in a file, it is a gap between two systems that
  changes with time, so no static check can see it. It has its own rule and its
  own instrument (R47: main's head compared against the commit production says
  it serves). Saying so here is the point: a rule that covers three shapes and
  implies four is worse than one that names what it cannot see.
- **Failure.** 2026-12-24, three at once. The queue executor's attempt ceiling
  closed a row as `needs_a_person`, `work_queue_close()` refused the reason (its
  own list still held migration 122's reasons), the executor caught that and
  returned `ran: true, status: 'none'` - a green run that had closed nothing. The
  row stayed claimed, the lease expired, the pump requeued it, and the same wall
  was hit every fifteen minutes: attempts 22 to 24 in an hour with the board
  showing working=1 and nothing moving. The work-queue pump answered 200 with
  `success: false` and no error field, so the ledger recorded "Job reported an
  unsuccessful result (HTTP 200)" eight times and the step that failed lived in a
  response nobody kept. production-smoke passed a deploy it had not tested: it
  probes the live site and never asks which commit is served.
- **Fix.** The close is fixed by migration 139 (the function's half of the reason
  list); the pump now writes its `errors[]` into `error`; the probe still has to
  learn to name the commit, which is the one of the three not yet done.
- **Check.** `scripts/guards/r46-a-green-names-its-evidence.mjs`. The three known
  violations are named in its baseline, with the sentence that says what each is,
  so a new one fails the build and the inherited ones do not redden main. A
  static check cannot see a run-time green, so the rule has a second half:
  `automation_runs.status` takes `no_evidence` (migration 141), and both writers
  use it - the dispatcher when a job's registry entry declares no work counter,
  and `/api/cron/job-outcome` when a handed-off workflow reports success for such
  a job. The state is counted apart from success in `/api/admin/workflow-health`,
  listed beside the failures with its owner, and opens the same DLQ row a failure
  opens. `__tests__/no-evidence-is-not-success.test.ts` names the two jobs that
  declare no counter today, and fails if a third appears or if one is fixed
  without updating the list.
- **The twelve, and when they are paid.** The baseline names twelve violations
  in twelve files, each with the sentence that says what the file is and what
  its green should name. They are paid inside the R46 run-time work - each route
  learns to count what it moved - and the guard carries the date as `PAID_BY`
  (2027-01-15): from that day the same entries are failures, and the guard says
  how many are left. A baseline with no end date is how a rule quietly becomes
  decoration, so this one has one. The number is only allowed to go down, and
  the guard prints a `paid` line for any entry that no longer violates, so the
  list cannot keep claiming debt the tree does not have.

### R47 - A merge that is not deployed has to say so

- **Rule.** Production is what the site serves, not what main contains. A commit
  on main that production is not serving, for longer than a deploy takes, is a
  failure that names the undeployed commit, how long it has waited, and which of
  the two situations it is in: a deploy is queued and slow, or nothing is queued
  and the merge is not going to ship on its own. Those need different actions,
  so the alarm says which one it observed instead of saying "stale".
- **Failure.** 2026-12-24. Three merges landed within minutes.
  deploy-cloudflare.yml keeps one production queue and never cancels a deploy
  that has started (`cancel-in-progress: false`, the fix for a run cancelled
  mid-flight on 2026-12-22), and GitHub keeps only one PENDING run per group -
  so the third merge replaced the second before it ever started. Main sat ahead
  of production with every light green: a run that never began cannot fail, and
  a merge that was never deployed still reads as merged. Nothing was red because
  there was nothing to be red.
- **Fix.** Nothing in a file was wrong, which is the point: the queue is correct
  and the end state converges. What was missing was a signal. Two halves were
  added. `r06-green-skip.mjs` now asserts the static half - no
  `cancel-in-progress: true` anywhere, every `concurrency:` block stating
  `cancel-in-progress: false`, and the served-commit read-back step present,
  running `verify-served-commit.mjs --expected`, and carrying no `if:` and no
  `continue-on-error`. The temporal half is `deploy-staleness`.
- **Check.** `apps/sierra-estates-realty/app/api/cron/deploy-staleness/route.ts`
  and the pure reading in `lib/server/deploy-staleness.ts`, on the `*/15`
  Cloudflare slot behind the queue jobs. It reads the commit `/api/version` says
  production serves and compares it with main's head; past `STALE_AFTER_MINUTES`
  (20, a number in the code, comfortably longer than a deploy) it also asks
  GitHub whether a deploy for main is queued or running, so the sentence can say
  which case it is. It runs as a dispatched job, so the ledger row is written on
  every run including the pass, and its counter is `lagMinutes` - a silent
  checker cannot be a green one. `__tests__/deploy-staleness.test.ts` proves the
  reading in each state, including the one where the queue cannot be read: that
  reports "could not be read" rather than the reassuring half.

### R48 - A pull request that conflicts with main runs no check

- **Rule.** A pull request whose `mergeable_state` is `dirty` has no checks and never will on that branch. GitHub builds no merge ref for a conflicted pull request, so no `pull_request` workflow starts on it, and both required checks read "missing" for as long as it stays open. Nobody waits on it. Its diff is re-applied on a branch cut from current `main`, a pull request that supersedes it is opened, and the old one is closed with a comment that says why and names its replacement. A pull request that is green and conflicted at the same time is the same case: green says its checks passed on an old base, and it still cannot merge.
- **Failure.** 2026-12-26 - #794 was 602 commits behind `main` and dirty. An empty commit, a push to the same branch and a close-and-reopen were each tried to wake its checks, and each did nothing, because there was nothing to wake. #791 was green and conflicted at once and read as ready to merge. Both started as sound work that waited long enough to conflict with something.
- **Check.** `scripts/check-protection.mjs`, the live half of R13, run by `.github/workflows/protection-check.yml`. It reads each open pull request's `mergeable_state` and answers `FAIL R48 is broken:` and, under it, `pull request #794 "<title>" (<sha>) conflicts with main (mergeable_state is dirty), so GitHub builds no merge ref for it and no pull_request workflow runs on it`. It is decided by the mergeable state and not by the run count: #794's head carried one check run (`Supabase Preview`, skipped), so R13's "no run attached" had nothing to say about it. A state GitHub is still computing after two more reads, or one that could not be read, is a finding as well: a pass on an unknown is a pass on nothing. Red: a pull request left open while it conflicts with `main`. On 2026-12-26, read against the live repository, it named four of ten open pull requests.
- **What it does not do.** It does not re-land the branch. The diff belongs to the lane that owns it, and which side of a conflict is right is that lane's decision.

### R49 - The workflows that check, merge, sync and prove are never switched off without a freeze note

- **Rule.** `ci.yml`, `lane-guard.yml`, `auto-merge.yml`, `inventory-sync.yml`, `inventory-snapshot.yml`, `production-smoke.yml`, `deploy-cloudflare.yml`, `brain.yml`, `job-liveness.yml` and `protection-check.yml` stay enabled. One of them is switched off only with a freeze note in the coordination issue (#483) that names the workflow, the reason and the day it comes back on. A workflow outside this list may be retired on purpose: a `(temporary)` one when its job is done, and `deploy-vercel.yml`, which went with the Vercel platform on 2026-11-19.
- **Failure.** 2026-12-26 - `auto-merge.yml` was `disabled_manually` for 22 minutes, from 03:16 to 03:38 UTC. Green pull requests waited on nothing and each read as "waiting for the merge", so the queue looked busy and was empty. Switched back on, the first merge followed 75 seconds later, and six pull requests (#1244, #1245, #1247, #1248, #1249, #1250) were on main within 23 minutes. Nothing in the tree was red, because a disabled workflow runs no job that could fail.
- **Check.** The same live half, `scripts/check-protection.mjs`. The list is `CORE_WORKFLOWS` at the top of that file. A workflow on it whose state is not `active` answers `FAIL R49 is broken: workflow "Auto-merge on green" (auto-merge.yml) is disabled_manually: whatever waits on it has stopped, and only a freeze note may say so`. A workflow on the list that no longer exists in the repository is a finding too, so the list cannot go stale without anyone noticing.
- **Why a list and not "every workflow".** The repository retires its temporary workflows by switching them off, and seven workflows outside this list were switched off when the rule was written. A check that failed on those would be red on purpose every week and would be ignored within a month, which is the failure R13's skip rule exists to avoid.

<<<<<<< HEAD
<<<<<<< HEAD
### Rules that are held by an existing check, not by a guard
- **No owner phone on a public surface** — `__tests__/data-paths.test.ts` and `lib/server/owner-privacy.ts`.
- **The canonical backend policy** — `pnpm check:backend` (`scripts/check-backend-policy.mjs`).
- **Public env safety** — `pnpm check:public-env` (`scripts/check-public-env-safety.mjs`).
- **No compiled twins, no legacy runtime** — `pnpm check:twins`, `pnpm check:legacy-runtime`.
- **Unit codes deterministic** — `apps/sierra-estates-realty/lib/server/unit-codes.ts` and `__tests__/stable-listing-codes.test.ts`.

### The guards were re-proved red on 2026-12-21

Every guard below was broken on purpose after the rebase onto main, run, and
restored. A guard that stays green on a real break is a comment with a CI job
attached, so the break and the red output are recorded here.

| Guard | What was broken | Red |
|---|---|---|
| r01 | `const DEMO_ROWS = [...]` added to a server lib | yes |
| r02 | `row.ownerPhone ?? '01099988877'` in a product lib | yes |
| r03 | a `catch` around `insertRecord` answering `{ ok: true }` | yes |
| r04 | `id: String(row.id ?? Math.random())` while reading a row | yes |
| r05 | `listRecords({ limit: 500 })` then `.filter(... Date.now() ...)` | yes |
| r33 | `data = await fetchPage(from)` (a filtered page) then `if (data.length < PAGE) break` | yes |
| r06 | the `stale-sha` skip's `proceed=false` removed | yes |
| r07 | `fs.readFileSync` on the request path with no `existsSync` probe | yes |
| r08 | `<p>1,234 verified units</p>` in a site component | yes |
| r09 | an undeclared `https://<ref>.supabase.co` in a doc | yes |
| r10 | `process.env.BRAND_NEW_API_TOKEN` read by code | yes |
| r11 | a second writer writing `status: 'skipped'` to `automation_runs` | yes |
| r12 | a stylesheet the site tree loads and the Arabic tree does not | yes |
| r13 | a `paths-ignore` filter under `pull_request` in ci.yml, and separately the token removed from the protection workflow | yes |
| r14 | the stdout redirect removed from `brain-brief.yml`'s production step, and separately `BRAIN_FIXTURE_PHONES` removed from its fixture step | yes |
| r16 | the `no_source_url` gate removed; separately the paid-key exclusion removed from `freeBudgetGate`; separately the phone check removed | yes |

Two of them did not fail on the first break, and both were the guard's fault,
not the break's: r04 only looked backwards from the `Math.random()` for a row
read, so an id minted above the row in the same object literal stayed green; r11
only matched `status: 'skipped'` with single quotes, so the same write spelled
with double quotes stayed green. Both guards were widened, and both then failed
on the break above.

## 4. Secrets and variables

The complete list is `.github/env-contract.json` (146 secrets, 17 variables,
generated from the workflow files and the code on 2026-12-20). This section says
what each group is and which names it contains; the JSON says where each is set.

- **Backend** — secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`. Public: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Variable: `SUPABASE_PROJECT_REF`.
- **Auth and session** — `SESSION_SECRET`, `SBR_SECRET_KEY`, `ADMIN_API_KEY`, `ADMIN_PASSWORD`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_PASSCODE`, `ADMIN_SECRET`, `ADMIN_SESSION_SECRET`, `NEXTAUTH_SECRET`, `INTERNAL_API_SECRET`, `RAG_SECRET`, `SIERRA_SECRET_KEY`, `APP_CHECK_SECRET`.
- **Scheduled work** — `CRON_SECRET`, `LOCAL_HEARTBEAT_KEY`, `POLL_TOKEN`, `TASKS_API_TOKEN`, `RUNNER_API_KEY`, `ORCHESTRATOR_TOKEN`, `FLEET_GITHUB_TOKEN`.
- **Hosting** — `CLOUDFLARE_API_TOKEN`, `GITHUB_TOKEN`; variables `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ENV`, `INVENTORY_KV_NAMESPACE_ID`, `ALLOW_CREATE_NEW_WORKER`.
- **AI providers** — `GOOGLE_AI_API_KEY`, `GOOGLE_GENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_API_KEY`, `GEMINI_API_KEYS`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `DIFY_API_KEY`, `TAVILY_API_KEY`, `HF_TOKEN`, `HUGGINGFACE_API_KEY`, `ARIZE_API_KEY`, `ARIZE_SPACE_ID`, `OM_API_KEY`, `OPENMEMORY_API_KEY`, `CLINE_API_KEY`.
- **Messaging** — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_GENERAL_CHAT_ID`, `TELEGRAM_HR_CHAT_ID`, `WHATSAPP_API_TOKEN`, `WHATSAPP_TOKEN`, `WHATSAPP_META_TOKEN`, `WHATSAPP_AGENT_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_GATEWAY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_KEY`, `WHATSAPP_ADMIN_NUMBER`, `WHATSAPP_TEAM_NUMBERS`, `OPENWA_API_KEY`, `OPENWA_ADMIN_API_KEY`, `OPENWA_OPERATOR_KEY`, `EVOLUTION_API_KEY`, `TWILIO_AUTH_TOKEN`, `ULTRAMSG_TOKEN`, `RESEND_API_KEY`, `SENDGRID_API_KEY`, `GMAIL_USER`, `GMAIL_PASS`.
- **Property Finder** — `PROPERTY_FINDER_API_KEY`, `PROPERTY_FINDER_API_SECRET`, `PROPERTY_FINDER_CLIENT_SECRET`, `PROPERTY_FINDER_JWT_TOKEN`, `PROPERTY_FINDER_SANDBOX_API_KEY`, `PROPERTY_FINDER_SANDBOX_API_SECRET`, `PROPERTY_FINDER_SANDBOX_JWT_TOKEN`, `PF_API_TOKEN`, `PF_JWT_TOKEN`, `PF_WEBHOOK_SECRET`.
- **Sheets and docs** — `GOOGLE_SERVICE_ACCOUNT_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SERVICE_ACCOUNT_CREDENTIALS`, `GOOGLE_APPLICATION_CREDENTIALS`, `SHEETS_WEBAPP_SECRET`, `SHEET_PUBLIC_TOKEN`, `WF_SHEET_WRITE_SECRET`, `SIERRA_SHEET_WRITE_SECRET`, `MASTER_SHEET_ID`, `INVENTORY_SHEET_ID`, `GOOGLE_SHEET_ID`, `DOCUSIGN_ACCESS_TOKEN`, `DOCUSIGN_ACCOUNT_ID`, `AIRTABLE_API_KEY`.
- **Work tracking** — `JIRA_BASE_URL`, `JIRA_USER_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` (the first three are the canonical spellings; `JIRA_HOST` / `JIRA_EMAIL` are retired).
- **Data and cache** — `UPSTASH_REDIS_REST_TOKEN`, `UPSTASH_REDIS_REST_URL`, `N8N_API_KEY`, `N8N_WEBHOOK_KEY`, `N8N_WEBHOOK_SECRET`, `ANTIGRAVITY_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `OPENCLAW_API_KEY`, `OPENCLAW_TOKEN`.
- **Migration-only passwords** — `MIGRATION_ADMIN_PASSWORD`, `MIGRATION_AHMED_PASSWORD`, `MIGRATION_AI_PASSWORD`, `MIGRATION_FARIDA_PASSWORD`, `MIGRATION_KARIM_PASSWORD`, `MIGRATION_LAYLA_PASSWORD`, `MIGRATION_NOUR_PASSWORD`, `MIGRATION_OMAR_PASSWORD`. These are for the one-off data move and should be deleted when it is done.

**What CI can and cannot prove.** `pnpm check:rules` fails when a name the code
reads is not declared, when a workflow reads a secret or variable the contract
does not name, or when the contract names something nothing reads. It cannot see
the secret store: GitHub does not let a workflow list repository secrets, so CI
proves the names agree, not that a value exists. `node
scripts/check-secrets-presence.mjs --repo <owner/repo>` is the operator check
that lists which names are missing from the store. Neither ever prints a value.

## 5. What this file replaced

Merged here, and the old home now points at this file:

- `AGENTS.md` "Ground truth" — the no-fabrication, phone-normalisation, unit-code,
  honest-side-effect and secrets rules are R1, R2, R4, R10 here.
- `AGENTS.md` "How to work here" and "Write new facts to unified memory" — the
  working rules and the memory rule, section 1 here.
- `docs/CONTRIBUTING.md` branching, validation and "fail loudly" conventions —
  section 1 here; the file keeps the commands and points here for the rules.
- `.github/SECRETS_SETUP.md` required values — section 4 here; the file keeps the
  provisioning walkthrough and points here for the list.
- `README.md` data paths — the invariants are section 2 here; the per-route table
  stays in `README.md` because it is route inventory, not a rule.

Found stated twice, and which version was kept:

- "No fabricated data" appeared in `AGENTS.md`, `README.md` and three docs. Kept
  the `AGENTS.md` wording, because it is the shortest and it was already the
  file agents read first; the others now point here.
- "Secrets stay server-side" appeared in `AGENTS.md`, `.github/SECRETS_SETUP.md`
  and `docs/CONTRIBUTING.md`. Kept `AGENTS.md`'s sentence and made it R10, which
  adds the part none of them said: one spelling per setting.
- "Branch and PR, no deploy" appeared in `docs/CONTRIBUTING.md` and in the
  `.github/pull_request_template.md`. Kept the `CONTRIBUTING` version, because it
  names the branch prefixes, and added the preview and history rules that were
  nowhere.
- The data-path list appeared in `README.md` and, partially and differently, in
  `docs/DATA_DICTIONARY.md`. Kept `README.md`, which was written from the code
  most recently and is checked by `__tests__/data-paths.test.ts`.


## Numbering
=======
=======
### R52 - A gate that refuses prints the numbers it compared, on the failing path

- **Rule.** A check that refuses to publish says three things in the message a person will read: the count it compared, the floor it compared against, and what the count is made of. A breakdown that prints only on the success path is not a breakdown: the run that needed it never reaches it.
- **Failure.** 2026-12-29 to 2026-12-31, nightly. `scripts/inventory/snapshot-to-kv.mts:512` threw `only 75 units have a photo (< 100) - refusing to publish a storefront that thin` and the line carrying `droppedByRule`, `hiddenWithoutPhoto` and `undatedServed` sat at line 519, after the throw. The job failed every night with one sentence, and the sentence could not tell a catalogue that had collapsed from a photo test that had stopped recognising our own media host. The live site kept serving the 28 Dec snapshot (181 units) until 31 Dec 04:15. Resolved the same day: the pool really was 86, because the 03:21 master-sheet sync was erasing unit photos; `2bab29747` (#1810) fixed the sync and the catalogue recovered to 139, then 218. The floor was right, and PR #1809, which would have made it a warning, was dropped after measurement.
- **Fix.** The breakdown line now prints before the floor gate, and the refusal itself carries the number of units without a photo and `droppedByRule`. Same run, same counts, and the failing output names what emptied the catalogue.
- **Check.** `scripts/guards/r52-refusal-shows-its-numbers.mjs`. Red on the code as it stood before this rule: `scripts/inventory/snapshot-to-kv.mts:512 the refusal names the count and the floor but not what the count is made of (droppedByRule)` and `:519 the breakdown line prints only after the gate has already thrown`. Green after the fix.
- **What it does not do.** It does not say why the photographed pool fell. That is the next rule's question, and the answer is not in this file yet.

### R53 - A photo test names the hosts the site serves from; it is not a list of hosts it is not

- **Rule.** "Is this a photo of the unit?" is answered by what the site serves from, not only by a deny list of stock libraries and dead hosts. Every host the media map rewrites a URL to must be a host the photo test accepts, and that comparison is a check, not a reading.
- **Failure.** 2026-12-28 12:00Z to 2026-12-31. The site's photography moved to `media.sierra-estates.net` (R2): all 2,491 entries of `lib/media/media-migration-map.json` now point there. The photo test is a deny list (`NOT_A_UNIT_PHOTO_HOSTS` in `lib/media/remote-media.ts`, plus a second stock list in `hasPendingPhoto`, `lib/inventory/normalize.ts:229`), so the host that every migrated image now uses was never named anywhere that accepts a photo. Nobody could answer "does the test recognise our own host" from one file, and the count that gates the publish fell from 181 on 28 Dec to 75 by 29 Dec. The fall was not the test's doing: the 03:21 master-sheet sync was erasing unit photos and the pool was genuinely 86 (`2bab29747`, #1810, restored it). A change to this very rule did ride in inside a sync patch the same day; it is recorded as a decision in `docs/RECOVERY_BASELINE.md` §4b, not as a drift.
- **Fix.** None needed in code today: the test accepts the R2 host (https, real hostname, not on a deny list). What was missing was the comparison, and that is the check below.
- **Check.** `scripts/guards/r53-photo-hosts-agree.mjs` reads the media map and both deny lists and fails when a host the site serves from is also denied, and when a second host list appears in the file that composes the photo test. Red on a deliberate break: adding `media.sierra-estates.net` to `NOT_A_UNIT_PHOTO_HOSTS` gives `every migrated image counts as "no real photo"`.
- **What it does not do.** It does not count rows. A host that passes can still be a dead file, and a dead file is `isDeadMediaUrl`'s job.

### R54 - A column a rule reads is in the query that feeds it

- **Rule.** A filter's contract includes its columns. When a rule reads a column, the select list that feeds the rule names it, and a guard holds the two together, because an unselected column in PostgREST is not an error: it is an absent field, and a rule written to fail open will fail open on every row.
- **Failure.** 2026-12-30. `scripts/inventory/snapshot-to-kv.mts` never selected `published_at` or `reconfirmed_at`, so the mapper set `listedAt` to null on every unit and `isListingExpired` treated every unit as undated. The catalogue kept every unit the detail read refuses: `/api/listings/count` said 181, the sitemap listed those 181, and requesting them one at a time gave 36 that answered 200 and 145 that answered 404. Fixed in `77dcdaa` (#1748), which also added `undatedServed` to the run metadata so the rows the rule cannot date stop hiding inside "not expired".
- **Fix.** `77dcdaa` (#1748): both dates are selected, the freshness call receives both shapes plus `createdAt`, and undated rows are counted instead of absorbed.
- **Check.** `scripts/guards/r54-column-contract.mjs` reads `const COLUMNS` and fails when either date is missing, and when the freshness rule stops being called there without this guard being updated with it. Red on a deliberate break: removing `reconfirmed_at` from the list gives `an unselected column is null, and a null date fails open`.

### R55 - The catalogue count and the pages that exist are one set

- **Rule.** The number a catalogue reports and the unit pages that answer 200 are the same set, measured against each other, not inferred from one another. A count is a claim about the site; only a request to the site settles it.
- **Failure.** 2026-12-30. `/api/listings/count` said 181 and the sitemap listed the same 181, so the two agreed with each other and both were wrong: 145 of the 181 answered 404. Nothing compared the catalogue to the pages until the smoke run started failing.
- **Fix.** `945dee0` (#1750) added `scripts/ops/catalogue-integrity.mjs` and `.github/workflows/catalogue-integrity.yml`.
- **Check.** That script and workflow, which request the unit URLs the catalogue claims and fail on a divergence. Written on 2026-12-31 and not yet watched failing on a real divergence; the first run that catches one is its proof.

### R56 - Session material is never tracked

- **Rule.** A pairing QR, a WhatsApp auth directory and a runtime log are credentials and machine output. They are ignored before they exist, and the tracked tree is what the check reads, because an ignored path that is already tracked stays tracked.
- **Failure.** 2026-12-31. Two WhatsApp Web pairing screenshots were tracked in a public repository: `apps/agents/whatsapp-multi-session/logs/line-1/1797781959657/1797781969835.jpg` and `.../line-4/1797806744324/1797806948131.jpg`. Removed in `81509fc` (#1784). Four more pairing codes were tracked as site assets: `apps/agents/whatsapp-bot/qr.png`, `apps/sierra-estates-realty/public/whatsapp_qr.png`, `public/whatsapp_qr_active.png` and `public/admin/sierra-whatsapp-qr.png`; decoded, the last one carried a WhatsApp device-linking payload (`wa.me/settings/linked_devices#2@...`) and the live domain served it. Removed in `3f769c0` (#1786), which also stopped the panel rendering a stored code as if it were a live one. Anyone holding one of these holds a session for that phone.
- **Fix.** `81509fc` and `3f769c0`.
- **Check.** `scripts/guards/r56-no-session-material.mjs`, which reads `git ls-files` and fails on a QR image, a `whatsapp-auth/` directory, an image or log under `logs/`, or any `*.log`. Red on a deliberate break: a force-added `logs/line-9/qr_1.png` gives `a pairing code is a live credential for a phone, not a screenshot`.

### R57 - The helper that pushes stages named paths, and its block list is the ignore list

- **Rule.** A script whose whole job is to commit and push stages paths it names, refuses to commit when a blocked path is staged, and carries the same session-material patterns as `.gitignore`. A blind `git add -A` in a helper is a decision that everything in the working tree belongs in the repository.
- **Failure.** 2026-12-31, `git-push-all.bat`. It ran `git add -A`, committed with one fixed message and pushed to `main`, so whatever was in the tree went up: that is how the two pairing screenshots in R56 and a `logs/` directory reached a public repository. The file now prunes a list and refuses, and the file is a `.bat` that nothing compiles and no test read.
- **Fix.** The prune step (`git reset -q --` over logs, QR images, `whatsapp-auth`, env files and keys), the `findstr` check over the staged paths, and `exit /b 1` when a blocked path survives.
- **Check.** `scripts/guards/r57-push-helper-blocklist.mjs` reads the `.bat` and fails on a missing prune step, a missing pattern, or a missing refusal. Red on a deliberate break: deleting the `whatsapp-auth` pattern gives `missing "git reset -q --": the prune step that unstages session material before the commit`.
- **What it does not do.** It does not run the batch file, and it cannot see what an operator has on disk. It holds the file's shape, not the tree it runs in.

### R58 - A working directory is not a web root

- **Rule.** The machine that produces session material keeps it on that machine. Nothing it writes is mirrored into a directory a web server serves, and a file under `public/` is there because a person put it there for the site, not because a script needed somewhere to write.
- **Failure.** 2026-11 to 2026-12-31. `infra/whatsapp-scraper/src/owners-harvester.js` mirrored a fresh WhatsApp pairing code into `apps/sierra-estates-realty/public`, which the live domain serves: the operator's working file became a public page carrying a device-linking payload. The four committed QR assets in R56 are the same material reaching the tree by the other route. Fixed in `3f769c0` (#1786): the code stays in `OUTPUT_DIR` on the box that runs the scraper, with the reason written beside the constant.
- **Fix.** `3f769c0` (#1786).
- **Check.** None, and a blanket one would be wrong: the scripts that write into `public/` today include the Excel inventory, three CSV exports and the brochure builds, so "no writes under public/" is red on purpose. What would hold it is a check on the harvester's own output - that a file it writes outside `OUTPUT_DIR` fails - and `apps/sierra-estates-realty/__tests__/whatsapp-qr-panel.test.ts` covers only how the panel renders a payload, not what a script writes to disk.

### R59 - A workflow pins the action versions the repository's own test allows

- **Rule.** Before a workflow is written, the test that governs action versions is read: `__tests__/actions-and-workflows.test.ts`. Node 20 is retired, and `actions/checkout@v4`, `actions/setup-node@v4`, `pnpm/action-setup@v4` and `actions/dependency-review-action@v4` are forbidden there. The repository already knew; the agent writing the workflow did not ask.
- **Failure.** 2026-12-30, two new workflows (`.github/workflows/catalogue-integrity.yml`, `.github/workflows/origin-503-watch.yml`) were written with `actions/checkout@v4` and `actions/setup-node@v4` while `__tests__/actions-and-workflows.test.ts:35-38` forbids both. Fixed in `7d222a3` and `6707974`, both titled `ci: use Node 24-compatible action versions in the new workflow`.
- **Fix.** `7d222a3` and `6707974`.
- **Check.** `__tests__/actions-and-workflows.test.ts`, which walks every workflow under `.github/workflows/` and fails on a forbidden pin. It runs in `pnpm test:root`, which `ci.yml` runs. It did fail on the two commits' parents; the fix is what turned it green.

### R60 - One pull request carries one change

- **Rule.** A branch answers one question and one lane owns it. A pull request that carries three unrelated ideas cannot be reviewed, cannot be reverted alone, and cannot be checked by a guard that expects one intention. When a branch has grown into several changes, it is split before review, not after it conflicts.
- **Failure.** 2026-12-30, `#1749`, branch `feat/sierra-unified-r2-guardian`: 214 files, +12,421 and -19,000 lines, 5 commits, and three separate ideas (WF-1 workflow, unified architecture, R2 plus a GitHub guardian) in one branch. It was still open and conflicted against `main` on 31 Dec, so nothing in it can merge and nothing in it can be reviewed in parts.
- **Fix.** None yet: the branch still exists as one pull request. Splitting it is the owner of that lane's call.
- **Check.** Partial. `.github/workflows/lane-guard.yml` enforces one lane and one owner per pull request, so it fails when two lanes are mixed. Nothing counts the changes inside a lane: 214 files in one lane passes every check the repository has.

### R61 - A migration number comes from the ledger, and a renumber moves the ledger row with it

- **Rule.** A migration number is taken from `supabase/MIGRATION_NUMBERS.md`, never from the highest filename a branch can see, because a branch cannot see an open pull request's file. A number changed by hand during a merge changes the ledger row in the same commit, or the next run of the ledger check is red.
- **Failure.** 2026-12-30. Two branches wrote migration 161: `20261230_161_phone_canonical_gate.sql` landed with `8448189` (#1766), and the agent-jobs migration was written while that pull request was still open. The collision was resolved by hand in a merge and the second file landed as `20261230_162_agent_jobs.sql` in `cf05856` (#1775). Both rows are in the ledger now; the hand renumber is why the ledger, not the filename, is the number's home.
- **Fix.** `8448189` and `cf05856`.
- **Check.** `scripts/queue/migration-numbers.mjs`, run by `.github/workflows/ci.yml:102`. It fails when a file has no ledger row, when a row names no file, when two files claim one number without `historical`, and when the app mirror and the root disagree. It is also the script that prints the next free number, which is the only number anyone should pick.

### R62 - A credential is created for one job, and its scope is written beside it

- **Rule.** Every token is issued for one job, with the narrowest scope that job needs, and the job it is for is written down where the token is kept. A broader token that happens to work is not a substitute, because nobody can later tell what it is safe to revoke.
- **Failure.** 2026-12-31. The vault holds five GitHub credentials for this repository - `GitHub Sierra-Estates token`, `GitHub token afawzy886619888866-cloud/Sierra-Estates`, `Sierra Estates GitHub cleanup token`, `Sierra Estates GitHub full-access token`, and one fine-grained token scoped to this repository's contents, pull requests and workflows. Only the last one states its scope in its name. Nothing in the repository records which job each of the others is for, so revoking one is a guess and keeping one is a wider door than any job here needs.
- **Fix.** None in code. The narrow token is the one this work used; the others are the owner's to narrow or revoke.
- **Check.** None, and none is possible from the tree: a token's scopes live in GitHub's settings, not in a file. `scripts/check-secrets-presence.mjs` proves a name exists in the store, never what the value may do.

### R63 - A review state records who approved it

- **Rule.** A row in a review state carries the person who reviewed it and the moment they did. A queue that holds rows with no approver cannot tell "nobody has looked" from "somebody looked and kept it", and a count of that queue is not a backlog, it is an unowned pile.
- **Failure.** 2026-12-31, reported against the live database and read here in the schema: `publish_status` carries `REVIEW_REQUIRED` (`supabase/migrations/20260929_013_master_inventory_activation.sql:23`), `025` demoted every unverified row into it, and `verified_by` (`supabase/migrations/011_inventory_os_v2.sql:63`) is null on every row - `20261007_026_units_sync_provenance_repair.sql:12` already recorded it as `100% NULL`. Reported counts: 18,802 rows in `REVIEW_REQUIRED`, 108 units among them, 101 of those with no phone number.
- **Fix.** None yet.
- **Check.** None in the repository. The file that would hold it is `supabase/tests/`, next to the RLS tests: an assertion that no row leaves `REVIEW_REQUIRED` without `verified_by`, and that the count of rows in it with no phone is reported rather than discovered. Not written here, because a SQL file nothing runs is a document.

### R64 - A sync writes only the fields it owns

- **Rule.** A sync writes the columns it is the source of and leaves every other column alone, including when its own input is empty. An empty cell in a sheet is not a value to copy over a photo, a phone number or a price.
- **Failure.** 2026-12-30. `scripts/inventory/sync-master-sheet.mjs` wrote an empty cell over a unit's photo, so a sync from a sheet that had not caught up deleted photographs the site was serving. Fixed in `351f369` (#1737), "a sync no longer wipes a photo with an empty cell".
- **Fix.** `351f369`, with `scripts/inventory/sync-master-sheet.test.mjs` beside it.
- **Check.** That test file. It is the check this rule stands on, and it fails if the empty-cell path writes again.

### R65 - A queue is counted per action, and a flag carries its own reason

- **Rule.** A pending-action queue counts actions, not listings: one listing with two problems is two answers owed, and a screen that shows 24 rows for 25 actions is a screen that will lose one. Every flag records the reason it was raised, per row, and a group of similar-looking flags is not one cause.
- **Failure.** 2026-12-31, reported from the Property Finder queue: 24 listings carried 25 pending actions (size mismatches, price mismatches, rejected images, one price flagged too low), and the rejected images turned out to be four different faults - a burnt-in camera date stamp, people in the frame, animals, and a marketing caption burnt into the sky. Treating them as one cause was wrong and would have "fixed" three of the four.
- **Fix.** None yet; the queue is being worked in its own lane.
- **Check.** None. `apps/sierra-estates-realty/app/api/admin/pf-approval/route.ts` returns the queue, and nothing asserts that the count of actions equals the count of answers owed, or that a rejection carries its reason.

### R66 - A refused save says so, and a locked field is named

- **Rule.** A write the portal will not make is reported as a refusal, with the field it refused. An update that is accepted by the form and discarded by the portal is the worst of the three states: the person believes it saved.
- **Failure.** 2026-12-31, one Property Finder listing. The portal reports an issue under Core details, the category and offering fields are locked, and `Update` returns success while discarding the edit. There is no error to read and no field named.
- **Fix.** None. The listing is unsaveable through the API until the portal names the field, and the workaround is a person in the portal.
- **Check.** None.

### R67 - A stored order survives an upload

- **Rule.** The order of a listing's photos is a stored position, not the order a folder listing happened to return. A re-upload adds to the order; it does not renumber it, and a drag that is accepted is a drag that is persisted.
- **Failure.** 2026-12-31, one Property Finder listing. After the photos were re-uploaded the order shifted, and dragging to reorder did not take, so the cover photo a client sees is whichever file the upload wrote first.
- **Fix.** None yet.
- **Check.** None.

### R68 - A metered balance is a reading with a date, and a relist is not an edit

- **Rule.** A balance that a vendor meters - credits, allowances, minutes - is quoted with the date it was read and the operation that spends it. An edit to a live listing and a relist of a taken-down one are different operations with different costs, and a document that states the balance without either is stale the moment it is written.
- **Failure.** 2026-12-30 00:04, Property Finder. 70 credits expired and the balance is now zero, while `docs/MASTER-BOOK.md:587` still states "The 2,444 Property Finder credits" as a live figure, and `docs/MASTER-BOOK.md:685` says the state of the balance is outside what could be reached. Relisting a taken-down listing spends credits; editing a live one is free, so the same "update" request costs nothing or costs the last credit depending on which one it is.
- **Fix.** None. The number in `MASTER-BOOK.md` is the owner's to replace with a dated reading, or to mark unknown.
- **Check.** None. Nothing reads a vendor balance, so nothing can fail when it is quoted stale.

### R69 - A claim about a system is read from that system before it is said

- **Rule.** A statement about what a system did or why it did it is a claim like any other: it is read from the system that holds the answer before it reaches a person. A correlation with a recent change is a hypothesis, not a diagnosis, and it is said as one or not at all.
- **Failure.** Two, both ours, both on 2026-12-31. (1) An R2 error was reported to Ahmed without checking it, and had to be corrected flatly in the conversation. (2) A batch of 404s was connected to that night's deploy before the deploy's own commit list was read, and had to be corrected; the 404s were expired listings that the catalogue kept because the snapshot never selected the dates the freshness rule reads (R54).
- **Fix.** None in code. Both were corrections in the conversation.
- **Check.** None, and none claimed: no test fails on a wrong sentence. The nearest thing that exists is R17's guard, which fails on a figure that was never read from a source, and R46's, which fails when a green run does not name what it changed. Neither covers a cause offered without reading it.

<<<<<<< HEAD
>>>>>>> 5d1566aea795fd22005d55583e3e0d0c156d906c
=======
### R71 - A missing field is unknown, and unknown never resolves to the permissive answer

- **Rule.** When a rule reads a field and the field is absent, the answer is "unknown", and unknown fails closed on anything that decides what a client sees: it is not published, not shown, not counted, not turned into a transaction. Undefined is not "no objection", it is "we do not know", and a gate that answers "public" because it could not find the field is not a gate.
- **Failure.** Five in one day, 2027-01-01, and they are one habit rather than five bugs. (1) A phone rule took the last eleven digits of anything and called it a phone number. (2) The attempts counter read a missing count as zero attempts left. (3) Offer type fell through to `sale` for every value that was not exactly `rent`, so a Mivida rental at 96,000 EGP rendered as a sale with purchase finance on it. (4) The client switch: the mapper behind the inventory snapshot never set `publishToClient`, so `isClientPublished` read `undefined` on every row, answered "absence is public", and 79 units a person had switched off were advertised with price, compound and photo - the snapshot's own report said `client_switch: 0`. (5) The writer-versus-surface case (R70): a surface was repaired while the job that writes the artifact it serves kept producing the old answer.
- **Fix.** The client switch is fixed at the writer (`public-page-map.ts` now carries the field the gate reads), and the rebuild is part of the change, not a follow-up. The other four were fixed when they were found.
- **Check.** None that fails on the general shape; the specific instances are held by their own tests. The direction to reach for when adding the next one: ask what the rule answers when the field is missing, and make that answer the closed one.

<<<<<<< HEAD
>>>>>>> 176b4246fce8220113992bd8c17e9678a7663b77
=======
### R72 - A listing prints when it went live, on the card as well as the page

- **Rule.** A listing a visitor can see carries the date it went live (`published_at`) and, when a person has confirmed it since, the date it was last checked (`reconfirmed_at`). The card and the unit page both print them, and both print them through `listingDateLabels` in `lib/inventory/freshness.ts`: one wording, one format, one locale per language. Price, area and beds without an age is how a buyer learns to distrust the whole page.
- **Failure.** The owner asked for this on 2026-12-24 ("تاريخ على كل إعلان"). On 2026-12-25 the unit page printed "Listed 11 Dec 2026" / "أُضيفت ١١ ديسمبر ٢٠٢٦" and the card on /properties printed nothing. Measured in a browser on 2027-01-02: the card had no date in either language, and the data was already on the props the page receives (`listedAt`, `reconfirmedAt`), so it was a rendering gap, not a data gap. A buyer cannot tell a unit put up last week from one put up in September until they open it, which is exactly the stale-ad impression the 30-day rule exists to remove.
- **Fix.** `PropertiesView.tsx` calls `listingDateLabels({ publishedAt: unit.listedAt, reconfirmedAt: unit.reconfirmedAt }, lang)` and prints the result below the specs, above the code and the Details link. The checked date appears only when a person actually confirmed the unit; no data, no query, no new field.
- **Check.** `scripts/guards/r72-listing-date-on-card.mjs`: the card imports the helper, passes both dates, renders the line, and formats no date of its own, and the helper still exports the wording.

>>>>>>> cc9fae5e292366aca846f090a1d2477d87482b7d
### Numbering
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307

R23 does not exist, and R33 was used twice: for migration history (now R37) and for the paging loop. The migration-history rule moved because the paging rule is the one that shipped in a merged pull request; R23 is left as a documented hole, because renumbering the file to close it would break every reference and buy nothing.

### Rules that are held by an existing check, not by a guard
- **No owner phone on a public surface** — `__tests__/data-paths.test.ts` and `lib/server/owner-privacy.ts`.
- **The canonical backend policy** — `pnpm check:backend` (`scripts/check-backend-policy.mjs`).
- **Public env safety** — `pnpm check:public-env` (`scripts/check-public-env-safety.mjs`).
- **No compiled twins, no legacy runtime** — `pnpm check:twins`, `pnpm check:legacy-runtime`.
- **Unit codes deterministic** — `apps/sierra-estates-realty/lib/server/unit-codes.ts` and `__tests__/stable-listing-codes.test.ts`.

### The guards were re-proved red on 2026-12-21

Every guard below was broken on purpose after the rebase onto main, run, and
restored. A guard that stays green on a real break is a comment with a CI job
attached, so the break and the red output are recorded here.

| Guard | What was broken | Red |
|---|---|---|
| r01 | `const DEMO_ROWS = [...]` added to a server lib | yes |
| r02 | `row.ownerPhone ?? '01099988877'` in a product lib | yes |
| r03 | a `catch` around `insertRecord` answering `{ ok: true }` | yes |
| r04 | `id: String(row.id ?? Math.random())` while reading a row | yes |
| r05 | `listRecords({ limit: 500 })` then `.filter(... Date.now() ...)` | yes |
| r33 | `data = await fetchPage(from)` (a filtered page) then `if (data.length < PAGE) break` | yes |
| r06 | the `stale-sha` skip's `proceed=false` removed | yes |
| r07 | `fs.readFileSync` on the request path with no `existsSync` probe | yes |
| r08 | `<p>1,234 verified units</p>` in a site component | yes |
| r09 | an undeclared `https://<ref>.supabase.co` in a doc | yes |
| r10 | `process.env.BRAND_NEW_API_TOKEN` read by code | yes |
| r11 | a second writer writing `status: 'skipped'` to `automation_runs` | yes |
| r12 | a stylesheet the site tree loads and the Arabic tree does not | yes |
| r13 | a `paths-ignore` filter under `pull_request` in ci.yml, and separately the token removed from the protection workflow | yes |
| r14 | the stdout redirect removed from `brain-brief.yml`'s production step, and separately `BRAIN_FIXTURE_PHONES` removed from its fixture step | yes |
| r16 | the `no_source_url` gate removed; separately the paid-key exclusion removed from `freeBudgetGate`; separately the phone check removed | yes |

Two of them did not fail on the first break, and both were the guard's fault,
not the break's: r04 only looked backwards from the `Math.random()` for a row
read, so an id minted above the row in the same object literal stayed green; r11
only matched `status: 'skipped'` with single quotes, so the same write spelled
with double quotes stayed green. Both guards were widened, and both then failed
on the break above.

## 4. Secrets and variables

The complete list is `.github/env-contract.json` (146 secrets, 17 variables,
generated from the workflow files and the code on 2026-12-20). This section says
what each group is and which names it contains; the JSON says where each is set.

- **Backend** — secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`. Public: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Variable: `SUPABASE_PROJECT_REF`.
- **Auth and session** — `SESSION_SECRET`, `SBR_SECRET_KEY`, `ADMIN_API_KEY`, `ADMIN_PASSWORD`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_PASSCODE`, `ADMIN_SECRET`, `ADMIN_SESSION_SECRET`, `NEXTAUTH_SECRET`, `INTERNAL_API_SECRET`, `RAG_SECRET`, `SIERRA_SECRET_KEY`, `APP_CHECK_SECRET`.
- **Scheduled work** — `CRON_SECRET`, `LOCAL_HEARTBEAT_KEY`, `POLL_TOKEN`, `TASKS_API_TOKEN`, `RUNNER_API_KEY`, `ORCHESTRATOR_TOKEN`, `FLEET_GITHUB_TOKEN`.
- **Hosting** — `CLOUDFLARE_API_TOKEN`, `GITHUB_TOKEN`; variables `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ENV`, `INVENTORY_KV_NAMESPACE_ID`, `ALLOW_CREATE_NEW_WORKER`.
- **AI providers** — `GOOGLE_AI_API_KEY`, `GOOGLE_GENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_API_KEY`, `GEMINI_API_KEYS`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `DIFY_API_KEY`, `TAVILY_API_KEY`, `HF_TOKEN`, `HUGGINGFACE_API_KEY`, `ARIZE_API_KEY`, `ARIZE_SPACE_ID`, `OM_API_KEY`, `OPENMEMORY_API_KEY`, `CLINE_API_KEY`.
- **Messaging** — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_GENERAL_CHAT_ID`, `TELEGRAM_HR_CHAT_ID`, `WHATSAPP_API_TOKEN`, `WHATSAPP_TOKEN`, `WHATSAPP_META_TOKEN`, `WHATSAPP_AGENT_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_GATEWAY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_KEY`, `WHATSAPP_ADMIN_NUMBER`, `WHATSAPP_TEAM_NUMBERS`, `OPENWA_API_KEY`, `OPENWA_ADMIN_API_KEY`, `OPENWA_OPERATOR_KEY`, `EVOLUTION_API_KEY`, `TWILIO_AUTH_TOKEN`, `ULTRAMSG_TOKEN`, `RESEND_API_KEY`, `SENDGRID_API_KEY`, `GMAIL_USER`, `GMAIL_PASS`.
- **Property Finder** — `PROPERTY_FINDER_API_KEY`, `PROPERTY_FINDER_API_SECRET`, `PROPERTY_FINDER_CLIENT_SECRET`, `PROPERTY_FINDER_JWT_TOKEN`, `PROPERTY_FINDER_SANDBOX_API_KEY`, `PROPERTY_FINDER_SANDBOX_API_SECRET`, `PROPERTY_FINDER_SANDBOX_JWT_TOKEN`, `PF_API_TOKEN`, `PF_JWT_TOKEN`, `PF_WEBHOOK_SECRET`.
- **Sheets and docs** — `GOOGLE_SERVICE_ACCOUNT_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SERVICE_ACCOUNT_CREDENTIALS`, `GOOGLE_APPLICATION_CREDENTIALS`, `SHEETS_WEBAPP_SECRET`, `SHEET_PUBLIC_TOKEN`, `WF_SHEET_WRITE_SECRET`, `SIERRA_SHEET_WRITE_SECRET`, `MASTER_SHEET_ID`, `INVENTORY_SHEET_ID`, `GOOGLE_SHEET_ID`, `DOCUSIGN_ACCESS_TOKEN`, `DOCUSIGN_ACCOUNT_ID`, `AIRTABLE_API_KEY`.
- **Work tracking** — `JIRA_BASE_URL`, `JIRA_USER_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` (the first three are the canonical spellings; `JIRA_HOST` / `JIRA_EMAIL` are retired).
- **Data and cache** — `UPSTASH_REDIS_REST_TOKEN`, `UPSTASH_REDIS_REST_URL`, `N8N_API_KEY`, `N8N_WEBHOOK_KEY`, `N8N_WEBHOOK_SECRET`, `ANTIGRAVITY_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `OPENCLAW_API_KEY`, `OPENCLAW_TOKEN`.
- **Migration-only passwords** — `MIGRATION_ADMIN_PASSWORD`, `MIGRATION_AHMED_PASSWORD`, `MIGRATION_AI_PASSWORD`, `MIGRATION_FARIDA_PASSWORD`, `MIGRATION_KARIM_PASSWORD`, `MIGRATION_LAYLA_PASSWORD`, `MIGRATION_NOUR_PASSWORD`, `MIGRATION_OMAR_PASSWORD`. These are for the one-off data move and should be deleted when it is done.

**What CI can and cannot prove.** `pnpm check:rules` fails when a name the code
reads is not declared, when a workflow reads a secret or variable the contract
does not name, or when the contract names something nothing reads. It cannot see
the secret store: GitHub does not let a workflow list repository secrets, so CI
proves the names agree, not that a value exists. `node
scripts/check-secrets-presence.mjs --repo <owner/repo>` is the operator check
that lists which names are missing from the store. Neither ever prints a value.

## 5. What this file replaced

Merged here, and the old home now points at this file:

- `AGENTS.md` "Ground truth" — the no-fabrication, phone-normalisation, unit-code,
  honest-side-effect and secrets rules are R1, R2, R4, R10 here.
- `AGENTS.md` "How to work here" and "Write new facts to unified memory" — the
  working rules and the memory rule, section 1 here.
- `docs/CONTRIBUTING.md` branching, validation and "fail loudly" conventions —
  section 1 here; the file keeps the commands and points here for the rules.
- `.github/SECRETS_SETUP.md` required values — section 4 here; the file keeps the
  provisioning walkthrough and points here for the list.
- `README.md` data paths — the invariants are section 2 here; the per-route table
  stays in `README.md` because it is route inventory, not a rule.

Found stated twice, and which version was kept:

- "No fabricated data" appeared in `AGENTS.md`, `README.md` and three docs. Kept
  the `AGENTS.md` wording, because it is the shortest and it was already the
  file agents read first; the others now point here.
- "Secrets stay server-side" appeared in `AGENTS.md`, `.github/SECRETS_SETUP.md`
  and `docs/CONTRIBUTING.md`. Kept `AGENTS.md`'s sentence and made it R10, which
  adds the part none of them said: one spelling per setting.
- "Branch and PR, no deploy" appeared in `docs/CONTRIBUTING.md` and in the
  `.github/pull_request_template.md`. Kept the `CONTRIBUTING` version, because it
  names the branch prefixes, and added the preview and history rules that were
  nowhere.
- The data-path list appeared in `README.md` and, partially and differently, in
  `docs/DATA_DICTIONARY.md`. Kept `README.md`, which was written from the code
  most recently and is checked by `__tests__/data-paths.test.ts`.
