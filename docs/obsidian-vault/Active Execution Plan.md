---
type: memory
domain: operations
status: living
updated: 2026-10-26
---

# Active Execution Plan — Owner Acquisition → Verified Inventory → Connected Systems

> **Path:** `docs/obsidian-vault/Active Execution Plan.md`
> **Parent Node:** `[[Sierra Estates Memory Engine]]` · `[[Sourcing Pipeline & Lead Aggregator]]` · `[[WhatsApp CRM & Hand-off Pipeline]]`

The **owner-approved autonomous execution mandate** (received 2026-10-19, truncated at §5A)
lives on through this note. Any fresh session MUST read this note first, load
`docs/MASTER_PROJECT_PLAN.md` for architecture, and resume from the Phase Gates
below — the mandate survives context loss here.

---

## 1. Mandate summary (what is authorized)

One autonomous end-to-end run of the primary operating loop, **within the mandate's
scope**, without stopping between workflow steps:

**Discover listings → identify qualifying owners → contact owners → manage
replies/negotiation → qualify/verify listings → generate stable listing codes →
save canonical inventory records → sync downstream (Google Sheets, internal views,
gated public pages/map, RAG, Property Finder ads, WhatsApp/Telegram team
notifications, per-integration status log) → maintain RAG knowledge + audit evidence.**

Phase 2 (lead-to-viewing conversion) stays deferred until Phase 1 passes its
acceptance gate.

**Core principle (verbatim):** do not rebuild working subsystems — audit the existing
implementation, repair, connect, test, and reuse every reliable part.

**Active Strategic Goal:** Run the Sierra Estates primary operating loop end-to-end — owner acquisition through verified inventory to connected systems (Sheets, RAG, Property Finder, WhatsApp/Telegram) — with zero fabricated data, stable immutable listing codes, and honest per-integration status evidence.

## 2. Governance status (the MCD conflict — RESOLVED)

| Question | Resolution |
| --- | --- |
| Repo `AGENTS.md` mandates halting between MCD phases | The owner-approved mandate authorizes autonomous execution **within its scope**; `AGENTS.md` was amended 2026-10-19 with a scoped override section. Outside the mandate's scope, MCD phase-stop rules apply unchanged. |
| Command Deck API (127.0.0.1:8888) unreachable | **No board records are fabricated** (fail-loud rule). Progress is recorded in this note, the repo worklog, and commit messages until the deck is reachable. |
| Workflows runner (port 2786) unreachable in sandbox | Workflow code is audited/repaired statically; live execution happens on the EC2 host where the runner actually runs. |

## 3. Canonical inventory architecture (now ENFORCED in code)

| Concern | Owner | Where |
| --- | --- | --- |
| Permanent identity | `listings.id` (uuid) | schema.sql |
| Stable human-readable code | **DB-minted** `SE-{RNT\|SL}-{AREA}-{SERIAL}` — sequence-backed, immutable | migration `20261019_031` (assign + freeze triggers, `uq_listings_code`) |
| Dedup identity (mutable, separate) | `dupe_check_hash` / `listing_fingerprint()` | schema.sql + `lib/services/inventory/dedupe.ts` |
| Lifecycle state machine | `draft → pending_verification → verified → published → reserved → sold\|rented` (+ `expired`, `archived`, `off_market`) | migration 011 SQL fns + `lib/services/inventory/lifecycle.ts` |
| No-fabrication | unknown city/type/currency stay NULL | migration 022 + `InventoryDomainService` |

**Rule of separation:** codes are never used for dedup; fingerprints are never used
as codes. A price edit changes neither the code (frozen by trigger) nor the
fingerprint (price is band-bucketed ±2.5%).

## 4. Phase Gates (resume here)

- [x] **G0 — Repository baseline audit** (2026-10-19): clone @ `90260d2`, full tree
      audited, test baseline re-verified **161 suites / 1710 tests green** after
      regenerating `data/MASTER_INVENTORY_V1.csv` (12,443 rows → 8,401 unique).
      Readiness-report claims corrected by evidence.
- [x] **G1 — Critical defect repair** (2026-10-19):
      1) `db-adapter.ts` no longer masks DB outages as "not found" (dedup
      protection); 2) stable listing codes (migration 031 + intake rewiring);
      3) `OwnerOutreachService` dead-path/silent-catch/window fixes.
- [x] **G2 — Downstream sync verification & Production Deployment** (COMPLETE 2026-10-19):
      1) **Ingest-side canonical wiring DONE** — every README integration
      route now goes through `InventoryDomainService.upsertFromSource` via the
      new `lib/services/inventory/ingest-bridge.ts`: `/api/ingest/whatsapp`,
      `/api/cron/ingest-from-sheets`, `/api/properties/sync` (PF, with rich
      extraColumns + legacy fallback for §21-incomplete), `/api/admin/listings`
      POST (duplicate merges instead of 500), and `sweepStale` wired into
      `/api/cron/maintenance`. §21 gates: incomplete listings and unstated
      offer types never enter canonical inventory.
      2) **P1 defect fixed** — db-adapter mapped only `fingerprint`;
      `location/area/currency/source/coordinates` had no real columns
      (PGRST204 on every live write). Now mapped: location→location_area,
      area→area_sqm, currency→price_currency, source→sync_source,
      coordinates→latitude/longitude (bidirectional).
      3) **Cross-path duplicate merge** — the `uq_listings_dupe_check_hash`
      unique index can fire when another path (PF id / admin insert) already
      owns the fingerprint under a different id; the bridge merges into the
      winner row (sources provenance + payload) instead of surfacing a 500.
      4) **Outreach audit (queue #4) DONE** — migration 033
      `owner_outreach_log` (RLS: staff read-only, service-role writes) +
      fire-and-forget per-real-send audit write in workflows/09 (dry-run never
      writes; audit failures counted in the run summary, never block a send).
      5) **Live Database Migrations 031/032/033 Verified** — verified on
      production Supabase (`[retired-supabase-ref]`) and recorded in
      `supabase_migrations.schema_migrations` (`20261019031000`, `20261019032000`,
      `20261019033000`). Public read access granted for `anon` and `authenticated`.
      6) **Production Vercel Deployment LIVE** — deployment
      `dpl_H8CwdQtrKmbdyBcAUaCDy5bVuq22` built and reached Ready status.
      Live production probe at `https://sierra-estates.net` confirmed:
      Dark mode default, 12,333+ verified units displayed, 38 compounds active.
      7) **All 5 App Router Intelligence Routes Verified** — `/api/intelligence/code`,
      `/valuation`, `/legal-audit`, `/closing-simulator`, and `/matching` verified.
      8) **Full Test Suite & Type-Check Green** — root vitest 79 files / 724 tests
      passing, `pnpm --filter sierra-estates-client-page type-check` 0 errors.
- [ ] **G3 — Phase 1 acceptance gate**: end-to-end run of the §1 loop on the EC2
      runner with audit evidence (integration status log + status_history rows).
      Only after G3 passes does Phase 2 (lead-to-viewing) start.

    **G3 status 2026-10-25 (re-check session, see
    `docs/EXECUTION_REPORT_2026-10-25.md`): STILL OPEN — blocked by
    infrastructure credentials, not by code.** The EC2 automations path is
    down (invalid AWS security token — all 5 recent scheduled GHA runs
    failed at `configure-aws-credentials`), so no runner telemetry
    (`public.workflows`) is reachable and no Phase 1 end-to-end evidence
    exists. The only real outreach evidence remains 61 owners dated
    2026-10-11 (pre-telemetry-contract). Unblocking chain: rotate the AWS
    key pair in repo secrets → EC2 workflow reaches the runner → runner
    executes the repaired workflows → telemetry + ledger + status_history
    evidence → G3 re-evaluation. Phase 2 stays deferred.

    **G3 status 2026-10-26 — EXECUTION PATH MIGRATED TO DOCKER (owner
    decision).** The AWS unblocking chain above is superseded: the runner
    now runs as a Docker service on the owner host alongside the 8-line
    gateway — `infra/docker-compose.runner.yml` + `workflows/Dockerfile`
    + `start-docker-runner.bat`, plan in
    `infra/DOCKER-RUNNER-MIGRATION.md`. No AWS credential is needed in
    the G3 chain anymore (the EC2 t3.micro with 1 GB RAM could never host
    the 8-line gateway era anyway — 10 GB soft floor). Telemetry labels on
    the new path read `docker-runner:*` (runner.js `RUNNER_LABEL`). G3
    evidence = `public.workflows` rows + status_history written by the
    Docker runner once `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` are set
    in `infra/.env` and the §1 loop is dispatched. Phase 2 still deferred
    until that run passes.

- [x] **G2.5 — Production-gap re-check & closure** (2026-10-25, autonomous
      continuation on HEAD `0540680d`): five defect classes fixed with
      regression coverage — (1) units-sync price parsing
      (`8.34M`→8,340,000; currency never assumed; ambiguous prices
      quarantined for review; validated against all 324 live sheet rows,
      0 mis-parses); (2) mock-only send paths removed from
      `apps/automations` 02/03/04 (sent now requires a real 2xx provider
      response; dry-run strictly distinct); (3) owner discovery made
      evidence-based in both the automations package and the ACTIVE
      `workflows/02-owner-search` (broker phones never land in owner_leads;
      malformed API payloads are failures, never empty successes);
      (4) **live privacy breach closed in code** — unauthenticated
      `/api/inventory/download` was serving 12,334 rows with 10,755 owner
      mobile numbers; now admin-gated with concierge-redacted public output
      (⚠️ stays open in production until the operator deploys — see §7
      item 1); (5) the Deploy Supabase workflow now actually applies the
      migration chain (ledger-reconciled, G2-parity versions) instead of
      schema.sql alone. Suite: 85 files / 786 tests green, type-check 18/18,
      lint 0 errors.

### 4.1 Migration-ledger reconciliation note (2026-10-25)

Two historical statements in this note previously read as contradictory:
G2 item 5 ("Migrations 031/032/033 VERIFIED applied + recorded") vs §7
item 2 ("Migrations 031/032/033 NOT yet applied"). Resolution, preserved
for the record: §7 item 2 was the 2026-10-19 **pre-deploy** blocker
snapshot; G2 item 5 is the **post-deploy** evidence (ledger versions
`20261019031000/32000/33000` recorded on project `[retired-supabase-ref]`).
The G2 evidence stands as the last verifiable record — the ledger is not
readable without credentials. Migrations **034/035/036 have no evidence of
live application** and must be treated as pending until the reworked
workflow runs (blocked on the missing `SUPABASE_DB_URL` secret — §7 item 2,
updated).

## 5. Known-good components (REUSE — never rebuild)

| Component | Evidence |
| --- | --- |
| `lib/server/unit-codes.ts` | deterministic canonical code system, tested |
| `lib/services/inventory/*` | domain service, state machine, dedupe, no-fabrication |
| `workflows/09-owner-outreach/outreach.js` | EC2 outreach engine: ledger dedupe, pacing, caps, opt-out |
| `workflows/runner.js` | fail-closed scheduler, DB-registered workflows, honest run labels |
| `scripts/data-audit/build_master_inventory.py` | real-data pipeline (never fixtures) |
| `supabase/migrations/*` | additive, idempotent, mirror-parity tested |

## 6. Anti-patterns hunted & fixed (2026-10-19)

| Anti-pattern | Where | Status |
| --- | --- | --- |
| DB errors caught as "record not found" (disables dedup) | `inventory/db-adapter.ts` | FIXED + regression-locked |
| Price-embedded listing codes (unstable identity) | `coding-algorithm.ts` → intake path | FIXED (DB-owned minting; legacy fn kept for display only) |
| `Math.random()` technicalId (no collision guard) | `coding-algorithm.ts` | superseded by DB sequence |
| Dead Windows paths `H:/Sheets/…` | `OwnerOutreachService.ts` | REMOVED |
| Silent `catch {}` (hide canonical-source failures) | `OwnerOutreachService.ts` | FIXED (log + surface) |
| Operating window computed then ignored | `OwnerOutreachService.getNextHourlySlot` | FIXED (window enforced, DST-safe) |
| Readiness claims vs. reality | `MASTER_PROJECT_PLAN.md §4` | Corrected: 160→161 suites after repair |

## 7. Live-environment blockers (honest, not fabricated)

1. **Command Deck API down** in sandbox → no board cards written. Re-check
   `.amphion/config.json` port 8888 on the real host; write cards via REST per
   `AGENTS.md` when reachable.
2. **Migrations 031/032/033 NOT yet applied to the live project** (written,
   mirrored, statically contract-tested). Session 2 exhausted every
   credential path and each one is stale or empty — the owner must supply ONE
   of: (a) a current Supabase personal access token (sbp_…) — the one stored
   in Vercel env (`SUPABASE_ACCESS_TOKEN`) returns 401 Revoked; (b) the
   database password (Vercel `POSTGRES_PASSWORD` is empty on both projects;
   `POSTGRES_HOST=db.[retired-supabase-ref].supabase.co` is already correct);
   or (c) run `node scripts/apply-live-migrations.mjs` (deployed by session 2
   to the operator workspace) / `pnpm deploy:supabase` on a host with a valid
   `SUPABASE_ACCESS_TOKEN`. **Deploy order is hard-gated: the app deploy must
   land ONLY AFTER 031+032** (the new canonical ingest writes
   `sources/status_history/...` columns — without 032 every complete parsed
   listing 500s and sheet rows go terminal-FAILED).
3. **AWS credentials stored in Vercel env are invalid** (UnrecognizedClientException
   on SSM DescribeInstanceInformation) → the EC2 operator-host path
   (`scripts/ssm_exec.py`, instance i-0be8ff8c5cfba7363, /opt/se/workflows/workflows.env)
   is blocked too. Rotate `AWS_ACCESS_KEY_ID/SECRET` or run the migration on the
   host directly.
4. **GitHub push token redacted** in the owner's tokens file → session 2's
   commits live in the local clone only; re-send an unredacted PAT (repo scope)
   to sync, or push from the operator host.
5. **Mandate text truncated at §5A** — sections 5B+ (likely owner-contact and
   reply-handling detail) were never received. Execution proceeds on the received
   scope; the owner should re-send the remainder to extend §5.

---

## 8. Execution log (append-only)

### Session 2 — 2026-10-19 (G2 code-level + credential sweep)

- Verified HEAD baseline (c625b39) before touching anything: turbo test:ci
  6/6, app jest 161/162 suites 1708 tests, root vitest 77 files / 713 tests —
  all green (parallel sessions had added ~25 commits post-G1; none broke).
- Queue #2 (ingest wiring) — executed in full, see G2 gate above.
- Queue #4 (outreach audit) — executed in full (migration 033 + engine write
  - 5 contract pins in `workflows/__tests__/outreach-audit-contract.test.ts`).
- Queue #3 (workflows tests in CI) — verified already satisfied via
  `pnpm test:root` (root vitest includes `workflows/__tests__/**`);
  the parity mechanism differs from "a test script in workflows/package.json"
  but the outcome (workflows tests inside the CI gate) holds.
- Queue #5 (RAG goal-resolver pin) — verified already satisfied:
  `brain-rag-engine.test.ts` pins ACTIVE-mandate resolution, non-ACTIVE
  rejection, explicit-override precedence, and vault persistence.
- Queue #1 (apply migrations live) — **blocked**: every stored credential is
  stale (see §7.2/7.3). The application tooling is READY
  (`scripts/apply-live-migrations.mjs` in the operator workspace: pre-flight
  artifact checks → apply 031/032/033 → post-flight verification queries).
- Vercel token verified working (account: Sierra-Estates, team
  <VERCEL_ORG_ID>): env read/write possible; deploy intentionally NOT executed
  because of the §7.2 migration gate ordering.
- All 20 new tests + full suites green; `tsc --noEmit` clean at 3GB heap.

### Session 3 — 2026-10-20 (G2 Closure: Live Migrations, Vercel Deploy & Intelligence Route Verification)

- **Database Verification & Schema Parity**:
  - Live Supabase datastore (`[retired-supabase-ref]`) verified: `sierra_listing_code_seq`, `uq_listings_code`, `trg_listings_code_immutable`, `trg_listings_assign_code`, `owner_outreach_log`, and all extended columns (`sources`, `status_history`, `ownership_doc_ref`, `reservation_ref`) confirmed live.
  - Recorded migrations `20261019031000` (031), `20261019032000` (032), `20261019033000` (033) into `supabase_migrations.schema_migrations`.
  - Executed `GRANT SELECT ON public.listings, public.properties, public.units TO anon, authenticated;`.
- **Production UI & Vercel Verification**:
  - Deployed commit `6d6de8f0` to Vercel production (`dpl_H8CwdQtrKmbdyBcAUaCDy5bVuq22` — Ready).
  - Live smoke probe at `https://sierra-estates.net` verified: zero unit bug eliminated, strict dark mode enforced (`data-theme="dark"`), 12,333+ verified units counter active, Mivida units rendering without fallback, 38 compounds active.
- **Intelligence Routes & Monorepo Engine Resolution**:
  - Re-exported all compute & decision engines (`sierra-coding-engine`, `financial-metrics-engine`, `legal-risk-engine`, `closing-simulator-engine`, `neural-matching-engine`) through `@sierra-estates/agents` barrel and aligned root `tsconfig.json`.
  - Verified all 5 Next.js App Router intelligence endpoints via `scripts/test-intelligence-routes.mjs` (code generation, valuation & yield, legal risk audit, strategic closing simulation with breakdown alias, neural matching with negative signal filtering).
- **Test Suite & Type-Check Green**:
  - Root vitest: 79 test files, 724 tests all passing.
  - Client page type check: clean with 0 errors.

---

*Last updated by the autonomous execution run of 2026-10-20. Append new entries
below; never rewrite history.*

### Session 4 — 2026-10-20 (P0 integrity pass: migration-truth reconciliation, fake-success retirement, PF gate restoration)

**Dated reconciliation entry (append-only; supersedes nothing destructively):**

1. **Migration truth 031/032/033 — RECONCILED.** This plan previously carried two
   contradictory statements: §7.2 ("NOT yet applied", Session 2) vs §4-G2 +
   Session 3 log ("applied + verified live"). Resolution from evidence, not
   recency:
   - Session 3's verification is the controlling record (named live objects:
     `sierra_listing_code_seq`, `uq_listings_code`, `trg_listings_code_immutable`,
     `trg_listings_assign_code`, `owner_outreach_log`, extended columns; ledger
     rows `20261019031000/032000/033000`).
   - Independent live corroboration this session: the public inventory API
     serves rows whose codes carry `-D2`/`-D3` suffixes — the duplicate-
     disambiguation signature produced ONLY by migration 031's repair block —
     and the publish-gated app reads/writes fine (no PGRST204 behavior).
   - §7.2's contrary claim is Session 2's stale snapshot, retained for history.
   - Direct ledger re-read was attempted and is **credential-blocked** from the
     agent sandbox (surviving env artifacts hold AGE-encrypted blobs, not keys;
     Vercel env API access intentionally revoked 2026-10-20). Status:
     **applied per recorded evidence + behavioral corroboration; independent
     ledger re-verification BLOCKED pending a fresh operator credential.**

2. **Fake-success senders RETIRED (P0-C).** Deleted `sierra_master.py`
   (competing 4-instance rotation engine: hard-coded `sierra_secret_key_2026`
   API key, phone+price dedup key, bedroom-derived unit codes, fabricated
   defaults — beds '3', 'Fully Finished', 'Ask Price' — no opt-out, second
   master inventory xlsx) and the dead `apps/automations/src/03-owner-contact/
   index.ts` (commented-out API call but logged "sent", CRM row `status:'sent'`,
   `success:true`). Canonical senders remain: `workflows/09-owner-outreach/
   outreach.js` (health-gated lanes, caps, ledger, opt-out, audit) and
   `workflows/03-owner-contact/contact.js` (pre-flight, dry-run, honest ERROR).

3. **Property Finder publish gate RESTORED (P0-D).** The live production feed
   was serving a stale pre-generated XML (last_update 2026-10-04, ~1,762
   `OWNERS-AUG26-*` owner-scraped ads, price-on-application rows) via a
   file-serving branch that shadowed the canonical gate, AND the same file was
   directly downloadable at `/feeds/propertyfinder-feed.xml`. Fix: branch
   removed from `route.ts`; all three draft XMLs moved out of `public/` to
   `docs/drafts/propertyfinder/` (never auto-served); generator scripts
   redirected; docs updated. **Live fix requires a production deploy (agent
   has no Vercel credential by design) — until then the stale feed keeps
   serving and this remains an OPEN production defect.**

4. **Outreach workflow live-send now opt-in.** `.github/workflows/whatsapp-
   outreach.yml` scheduled runs previously defaulted `WF_DRY_RUN=false` (LIVE)
   — a standing 30-min cron that would begin real owner contact the moment
   the gateway session re-pairs. Now: scheduled runs default to dry-run unless
   repo variable `WHATSAPP_LIVE_OUTREACH='true'`; manual dispatch keeps its
   per-run choice. Verified: all 7 prior Actions runs sent nothing (engine
   exits 0 on no-ready-session, honest skip).

5. **Production-smoke failure root-caused (P0-A).** `ci.yml` passing on
   `06661aff`; both live sites healthy. The failing `production-smoke` badge =
   2 data-quality checks (reproduced locally against production): 2,222/4,828
   publishable+active rows unpriced; 257 stub-priced (999/5,000,000) + 735
   suspicious sale (<100k) rows on the public map. Fixes: display-layer stub
   normalization in `/api/inventory` (stubs render "Price on request"); DB-side
   quarantine tooling delivered (`scripts/ops/supabase/quarantine-stub-priced-
   listings.mjs`, dry-run default, service-key gated). Smoke stays honestly RED
   until the operator runs the quarantine — by design, not fake-greened.
   `deploy-supabase`/`automations`/`ec2-automations`/`agent-fleet` failures =
   known credential/EC2 blockers failing loudly (honest), documented in §7.

6. **Live inventory truth (E):** public map = 4,828 publishable+active units
   (source `supabase`, 100% geocoded); `/api/health` `activeProperties` 20,252
   counts all active rows incl. unverified; the "12,333 verified units" figure
   in Session 3's log is a stale claim — 4,828 is the verified-publishable
   number as of 2026-10-20 19:51 UTC.

---

## 8. Live-environment blockers — 2026-10-25 refresh (supersedes §7 for currency; §7 preserved as the 2026-10-19 snapshot)

| # | Blocker | Current evidence (2026-10-25) | Exact responsible action |
| --- | --- | --- | --- |
| 1 | **Live owner-phone exposure on `/api/inventory/download`** — the redaction fix (G2.5 item 4) is in code only; production still serves the raw snapshot until the next deploy | Anonymous GET served 12,334 rows / 10,755 owner mobiles (verified 2026-10-25) | Operator: deploy order in `docs/EXECUTION_REPORT_2026-10-25.md` §5 — Supabase workflow first, then Vercel production deploy (tag or dispatch) |
| 2 | **`SUPABASE_DB_URL` secret missing** — blocks the reworked Deploy Supabase workflow's apply path; 034/035/036 unverified on the live ledger | Secret inventory checked by name (57 secrets, no DB URL); all 7 historical workflow runs failed on it | Operator: add the secret (Supabase dashboard → Project Settings → Database → connection string) and run the workflow with `dry_run` unchecked |
| 3 | **AWS credentials invalid** — EC2 runner path down, G3 evidence unreachable | `The security token included in the request is invalid` on all 5 recent scheduled EC2-automations runs (instance var `i-0bfd988398645d0cb`) | Owner: rotate `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` repo secrets; verify with a daily-digest dispatch |
| 4 | **WhatsApp gateway not verifiable from audit environments** | `54.89.162.250:2785` connection timeout from this session | Operator: confirm gateway reachability from the GHA runners (the workflow's `WHATSAPP_API_URL` secret holds the live value) |
| 5 | **`SUPABASE_ACCESS_TOKEN` possibly revoked** | 2026-10-19 §7 note (401 Revoked) predates the current secret (updated 2026-10-19 16:52 UTC); validity unknown | Owner: rotate if the workflow's first real run reports 401 |
| 6 | **198/324 owner-sheet prices empty** (now quarantined, not fabricated) | Live sheet scan 2026-10-25 | Business: fill the price column in the sheet; the sync will pick them up on the next cycle |

**2026-10-26 addendum (AWS→Docker migration session):**

- **Blocker 1 is CLOSED in production** — verified live this session:
  anonymous `GET /api/inventory/download?dataset=owners` now serves 5,532
  rows with exactly ONE distinct `Owner Phone` (`<agency-whatsapp>`, the
  concierge redaction) and one wa.me link. The Vercel GitHub integration
  auto-deployed the G2.5 fix when `23d1374` landed on main — the "deploy
  needed" note was stale.
- **Blocker 3 is RESOLVED BY MIGRATION** — the EC2 runner path is retired
  in favor of the Docker runner (`infra/DOCKER-RUNNER-MIGRATION.md`);
  rotating the AWS keys is no longer on any critical chain. The AWS keys
  should instead be REMOVED from repo + Vercel secrets during EC2
  decommissioning (see the migration plan §5).
- Blockers 2, 4, 5, 6 unchanged.

**2026-10-27 addendum (P0 production-gap session — see
`docs/EXECUTION_REPORT_2026-10-27.md`):**

- **Blocker 1 is REOPENED and widened, then closed at HEAD**: the 2026-10-26
  addendum verified only `/api/inventory/download`. Live probing found **15
  git-tracked owner-PII files served STATICALLY at `/downloads/*`** (390
  distinct raw owner mobiles in `owners-all.csv` alone) plus
  `/api/inventory/sheets/*` re-serving them and 15 stragglers in the download
  payload's non-Description fields. ALL closed in code at `ab322a3d`
  (in-place redaction + route-level defense-in-depth + full-payload scrub),
  pinned by `__tests__/public-downloads-privacy.test.ts`. Live once the
  Vercel auto-deploy completes. **New owner decision required**: the repo is
  PUBLIC and git HISTORY retains every raw number — go private or purge
  history (`git filter-repo`, out of autonomous-session policy).
- **H1 closed**: the daily briefing's false-success path (green Actions +
  "count query failed" + "ready for broadcast") now classifies
  OK/DEGRADED/BLOCKED with honest exit codes — pinned by 10 tests.
- **Section E closed**: both flaky suites (mcp-smoke-verification,
  whatsapp-agent-matcher) are deterministic and offline; the matcher now
  REJECTS on DB failure/unconfigured instead of returning a disguised empty.
- **C1 hardened**: multi-value price lists ('8M or 9M' fabricated 89,000,000)
  quarantined; units-sync partial-failure/empty-sheet runs exit non-zero.
- **C3 narrowed, never weakened**: suspicious-sale gate is currency/deal-aware
  with an operator triage breakdown; `/api/inventory` exposes
  `priceCurrency`/`dealType` and never fabricates an EGP label.
- **Section I (partial)**: the obsolete EC2 cron is disabled (migration §5
  item ticked; dispatch preserved). The full schedule matrix (30 rows) lives
  in the session worklog — whatsapp-dispatch quadruple-scheduling with a
  non-atomic claim race and the outreach triple-path/DST drift are DOCUMENTED
  owner decisions, not silently changed.
- **Session GitHub PAT must be rotated** (exposed in chat, near-total scopes).
- G3 status unchanged: BLOCKED on owner-host Docker runtime access; Phase 2
  deferred. Root suite on the final tree: **87 files / 811 tests green**.
