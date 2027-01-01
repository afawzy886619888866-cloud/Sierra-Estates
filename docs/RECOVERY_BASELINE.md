# RECOVERY BASELINE — the verified state, 30 December 2026

> **What this file is.** The single page a person reads before touching this repo:
> what actually runs, what is broken, what is already fixed, and which claims in
> older documents are false. It replaces `docs/architecture/SIERRA_ESTATES_HANDOFF.md`
> as the handoff brief — that file is dated April 2026, describes Firebase and a
> `c:\OpenClaw\my-app` checkout, and describes a stack this repository has not run
> for months. Read it as history, never as state.
>
> **How the facts below were established.** Every line marked *(verified)* was
> checked on 30 December 2026 against the live system or against `main` at
> `ce4ab3ab`. Every line marked *(unverified)* is a lead, not a fact, and says what
> would settle it. Nothing here is inferred from a document that describes itself.

---

## 1. What this repository actually deploys

| Piece | What it is | Where it is defined |
| --- | --- | --- |
| Web app | Next.js (App Router), deployed to **Cloudflare Workers** through `open-next` | `apps/sierra-estates-realty/next.config.ts`, `open-next.config.ts`, `wrangler.jsonc`, `.github/workflows/deploy-cloudflare.yml` |
| Database, auth, storage | **Supabase**, project ref `tyubilswpgmyjiaiyogh` | `.github/env-contract.json` (`canonicalSupabaseRef`), `.env.example` |
| Catalogue cache | **Workers KV**: `inventory/snapshot.json.gz`, `inventory/atlas.json`, `inventory/sheet.json` | `scripts/inventory/snapshot-to-kv.mts`, `.github/workflows/inventory-snapshot.yml` |
| Snapshot clock | Cloudflare Cron Trigger at **03:40 UTC** dispatches the snapshot workflow; no GitHub cron on purpose | `wrangler.jsonc`, header of `inventory-snapshot.yml` |
| Background workflows | Node scripts under `workflows/`, driven by `workflows/runner.js` on an EC2 host, Cairo time | `workflows/runner.js`, `ecosystem.config.cjs` |
| Public site | `https://sierra-estates.net` | live |

**A merge to `main` deploys production.** `deploy-cloudflare.yml` runs on push to
`main` and a push that touches `supabase/**` also applies migrations. There is no
staging gate between a merge and a live change. Every change in this programme
therefore travels as a pull request and stops there until Ahmed says merge.

---

## 2. The verified state

### 2.1 The catalogue advertises far more units than the site serves *(verified)*

- `GET /api/listings/count` answers **181**, source `snapshot:inventory/snapshot.json`,
  `generated_at` **2026-12-28T13:46:01Z** (checked 30 Dec 2026, 08:57 UTC).
- The sitemap lists exactly those **181** `/property/<code>` URLs.
- A random sample of **30** of those 181 URLs, requested one at a time:
  **5 answered 200, 25 answered 404**. The ratio implies roughly 30 servable
  units behind a catalogue of 181 — the "about 30 of 181" the recovery brief
  states. The exact count is measured in §4, task 2.
- **Cause (read from the code, not inferred).** `scripts/inventory/snapshot-to-kv.mts`
  reads listings with an explicit `COLUMNS` list that **does not include
  `published_at` or `reconfirmed_at`**. `lib/inventory/public-page-map.ts` maps
  `listedAt: listing.published_at ?? null`, so every snapshot unit carries
  `listedAt: null`; the builder's freshness test (`isListingExpired`) therefore
  fails open for every row, and the 30-day rule never removes anything from the
  catalogue. The detail read (`lib/server/public-listing-detail.ts`) selects both
  columns and applies the same rule, so it answers 404 for every unit whose ad is
  older than 30 days. Two readers of one rule, disagreeing because one of them was
  never given the dates.

### 2.2 The canonical unit URL is `/property/[id]` *(verified)*

There is **no `/u/[unit_code]` route** in this app. `app/(site)/property/[id]` is the
page; `readPublicListing` accepts a uuid, `code`, `sbr_code` or `ref_id` and also
tolerates the `+`-in-code case. Any document, PR or plan that treats
`/u/<unit_code>` as the canonical unit URL is describing something that does not
exist here.

### 2.3 `Media_Status` does not exist *(verified)*

A case-insensitive search of the whole tree for `media_status`, `media status`,
`media-status` and `Media_Status` returns **no column, no type, no UI filter and no
SQL**. There is nothing to remove, and nothing may be gated on it.

What does exist, and is often confused with it: `scripts/inventory/collect-owner-units-to-drive.mjs`
classifies each unit's photos as `NO_PHOTOS`, `LOCAL_PHOTOS`, `UNIQUE_UNIT_PHOTOS`,
`SHARED_PF_SET` or `VERIFIED_AUTHENTIC_OWNER_MEDIA`. That classification decides
**whether a photo is uploaded to the owners' Drive folder**. It has no bearing on
whether a unit is published, and it is computed at run time — it is not stored on
the row.

Consequence for open work: a gate written as "only contact owners whose
`drive_media_status` is `VERIFIED_AUTHENTIC_OWNER_MEDIA`" reads a field that no
writer in this repo produces. It fails closed on every row and the lane looks
healthy while sending nothing. See §3, #1744.

### 2.4 There are no live R2 URLs *(verified)*

`wrangler.jsonc` declares the binding `PROPERTY_MEDIA` → bucket `property-media`,
but `apps/sierra-estates-realty/lib/media/uploaded.json` — the source→object map
that decides whether a photo is served from the bucket — has **0 entries**. Every
photo on the site still resolves to its original host (Property Finder's CDN or a
Supabase project that answers 402). `lib/media/media-source.ts` records that R2 is
not enabled on the account (error 10042). The switch exists; nothing has been moved
through it. "Serve it from R2" is a plan, not a state.

### 2.5 Owner outreach has not been dispatched since 18 December *(verified in the database)*

Measured 30 December 2026 with read-only SQL against the production project:

- **The `workflows` row for `owner-outreach` is `status: active`, `enabled: false`,
  `runs: 8317`, `success_rate: 100`, `last_run_label: docker-runner:ok`,
  `last_run_at: 2026-12-18T17:15:25Z`.** The status gate the recovery brief named
  is passing. The row has not run in twelve days.
- **No workflow row has been written since 18 December**: the maximum
  `last_run_at` across all 38 rows is `2026-12-18T17:15:35Z`. Thirty rows are
  `active` + `enabled: false`, seven are `active` + `enabled: true`, one is
  `paused`.
- **The fleet is not dead; this lane is not dispatched.** `automation_runs` is
  live today (30 December: 59 `success`, 271 `skipped`, 24 `failed`; 29 December:
  85 `success`, 378 `skipped`), and contains **zero** rows for any job matching
  `%outreach%` in the last fourteen days.
- **The send side stopped before the 20 December change.** `whatsapp_queue`
  (22,139 rows) has no row after 21 December, and every row in the last fourteen
  days has `sent_at` null: 21 Dec 4 `pending`, 20 Dec 50 `failed` + 27 `pending`,
  19 Dec 53 `pending`, 18 Dec 430 `pending` + 6 `expired`, 17 Dec 155 `pending`,
  16 Dec 105 `pending`. `owner_outreach_log` holds 1,277 rows and **none** in the
  last fourteen days; `owner_outreach_claims` likewise none.
- So the timeline is: last activity 18–21 December, queue's last row 21 December,
  and the 20 December commits that moved the window and the cron landed on a lane
  that had already stopped. "Silent since 20 December" is really "silent since 18
  December, with the queue's last row on 21 December".
- **What would restart it** is turning the lane on (`enabled`) and having a
  scheduler that dispatches it. That is a configuration change that begins
  sending WhatsApp messages to owners after a twelve-day gap, so it is a decision
  for Ahmed, not a repair this programme takes on its own.

### 2.5a The WhatsApp gateway reports zero ready lines *(verified, meaning uncertain)*

`GET /api/health/deep` (30 Dec 2026, 08:57 UTC) reports
`whatsappGateway: {status: healthy, configured: true, lines: 0, sessions: 2,
circuitBreaker: closed}`. Two sessions are configured and none is counted as a
ready line. Owner outreach joins a slot only when at least one line is `ready`
(`workflows/09-owner-outreach/outreach.js`, gateway pre-flight) and exits **0**
when none is — silently. *(unverified)* whether `lines: 0` is the same predicate as
"zero ready lines" in the script; settling it needs the gateway's own
`/api/health` on the runner host, not this summary.

### 2.6 The intermittent 503s are Cloudflare Workers CPU kills *(verified)*

- Cloudflare's own analytics, **13:00–16:00 UTC on 29 December**: **472 kills out
  of 2,944 invocations**, status `exceededResources`, on the **Workers Free** plan.
- The killed cohort averaged **21.9 ms CPU** and **330 ms wall**, with
  **`startupCpuTimeUs` 0** — they die before the isolate finishes starting. The
  failure is in the Worker's own budget, not in a downstream call.
- **Supabase is ruled out by measurement**: both PostgREST gateways answered in
  ~200 ms and the health read returned healthy at 710 ms in the same window. Its
  latency does vary (one `/api/health` sample at 1385 ms, `/api/health/deep`
  between 126 and 495 ms across three samples a second apart), but variance is not
  what is killing requests.
- The kills are load-dependent, which is why they look intermittent from a single
  probe series: 28 requests over ~50 s on 30 December saw none, and the same unit
  page answered 200 twenty times in a row while the served set still moved between
  runs of the catalogue probe (§2.1).
- **What is not proven is which budget is hit.** Successful requests average **81 ms
  of counted CPU** against a documented **10 ms** cap on the Free plan, so the
  number Cloudflare bills and the number its docs describe are not the same
  quantity, and nobody has reconciled them.

### 2.6a Egress is 186% of the plan and the grace period ends 26 January 2027 *(verified)*

From the organisation's usage page on 30 December 2026:

| meter | used | included | note |
| --- | --- | --- | --- |
| Egress | **9.293 GB** | 5 GB | **186%** — the meter that puts the org over quota |
| Cached egress | 2.719 GB | 5 GB | billed separately from uncached egress |
| Database size | 420.98 MB | 0.5 GB | 88% |
| Storage size | 0.62 GB avg | 1 GB | 62% |

The page states that egress "contains any outgoing traffic including Database,
Storage, Realtime, Auth, API, Edge Functions, Pooler and Log Drains". The
per-type breakdown exists only in the chart tooltip and could not be read from the
DOM, so **the Database-versus-Storage split is still unmeasured** — that is the
number task 4 needs, and it is one hover away for whoever opens the page next.

The org is over quota now. The dashboard says projects continue until the grace
period ends on **26 January 2027**, after which requests return **402** — the same
402 the media hotlinks already answer, and the same failure mode
`workflows/lib/egress-circuit-breaker.js` was written for.

### 2.6c The egress is PostgREST, and the obvious "fix" is not a small change *(verified + one measured day)*

One day with the chart tooltip open (29 December 2026) splits the cycle's egress:
**PostgREST 287.369 MB (100.0%)**, Storage 72.394 KB (0.0%), Auth 4.269 KB (0.0%),
Realtime 8.688 KB (0.0%). On a normal day the meter is PostgREST; the Storage share
comes from the one-off R2 move (1.08 GB on 28 December) plus cached reads.

`select('*')` appears 25 times. Heaviest first: `lib/server/training.ts` (8),
`scripts/activate-agents.js` (3), `lib/services/ListingAvailabilitySyncService.ts`
(2), `lib/inventory/photo-requests.ts` (2), `app/api/admin/leads/route.ts` (2), then
one each in `workflows/lib/stage-approved-rent-unit.js`,
`workflows/24-propertyfinder-ad-push/push.js`,
`workflows/17-atlas-sync-guardian/atlas.js`, `packages/whatsapp-shared/src/supabase-service.js`,
`packages/memory-engine/src/stores/supabase-store.ts`, `packages/db/lib/records.ts`,
`apps/sierra-estates-realty/scripts/seed-admin.mjs`, and a dozen more app routes.

**The tempting change — make `/api/inventory/v2` read KV — is not a small one, and
this is why.** That route pages the whole publish-gated table with a keyset cursor
(30,676 units) and applies the display filters per page; KV holds the *photographed
surface* (181 units). Serving v2 from the snapshot would change what the endpoint
means, and inflating a gzipped snapshot inside the Worker on every request spends
exactly the CPU that is currently killing requests (§2.6). The honest options for
this route are smaller and additive: drop unused columns from its `COLUMNS` list,
raise its 300 s edge TTL, and stop paging the full table for a UI that only shows
the photographed surface.

**Unverified**: the "admin inventory unpaginated" item. No admin inventory list
route in the app calls `range()`/`limit()` in the files inspected, and the admin
inventory surface appears to be the Inventory OS grid reading through
`/api/inventory/v2`. Locating the unpaginated read is the first step of task 4, not
an assumption to build on.

### 2.6b The storage inventory can be built from object paths *(verified)*

`storage.objects` in the production project, 30 December 2026:

| bucket | objects | bytes |
| --- | --- | --- |
| `property-media` | **2,466** | **1,185,138,006** (1.185 GB) |
| `sales-kits` | 3 | 40,181,489 |
| `inventory-snapshots` | 1 | 6,957,253 |

Inside `property-media`, three prefixes: `migrated/` 2,099 objects (1.16 GB),
`properties/` 258 (14.7 MB), `whatsapp-units/` 109 (10.4 MB). Object names carry
the listing id as a path segment —
`migrated/media/images/listing/01JMFXD63MAQEF8MW0QNXD96N8/<uuid>.png` — so
object → listing is a path parse and listing → unit code is a single join to
`listings.id`. A manifest mapping every object to a unit is therefore buildable
from the database alone, without touching the objects themselves.

**Consequence, and it is a rule for this programme: there is no code fix for this.**
A timeout or backoff aimed at a budget nobody has measured would make the next
incident harder to read, not shorter. The change that ends these kills is the
**$5/month Workers Paid** plan, which raises the CPU budget — that is Ahmed's
decision and it is not taken here. The guard in §4 task 7 exists to show the kill
rate move after that decision, not to guess at it in advance.

### 2.6d A unit page that never fills is the same kill, seen from the browser *(verified 1 Jan 2027)*

The site regression watch caught `sierra-estates.net/property/f893e21e-…` rendering
its shell and staying on **"Loading listing…"** for at least thirty seconds at
06:07 on 1 January 2027, on version `cd3b17dd`, where the same page had rendered
after a normal wait minutes earlier.

**It does not reproduce, and that is part of the finding.** Measured 06:16–06:22 on
the same version: ten unit pages loaded in a browser (the flagged one three times,
plus NC-S-2455, SE-SL-NEW-4E6BA3, SE-SL-NEW-273B88, NC-S-2222, MAD-S-2171,
REH-S-2404, REH-S-2124, REH-S-2230) all rendered their listing, time to content on
the flagged unit **1,257 ms**, and a full sweep of the detail API for **all 140**
catalogue ids returned **140 × 200**. It is neither a per-unit defect nor a
per-deploy one.

**What produces that screen, read from the code.** `PropertyDetail` renders
"Loading listing…" only while `!p && loadingLive`, and that flag is cleared in a
`.finally`. So the screen requires the fetch to `/api/listings/<id>` **never to
settle** — not resolve, not reject. A slow read cannot do that, and a 503 cannot
either: a 503 rejects and the page shows "Listing temporarily unavailable".

**An isolate killed inside its CPU budget does exactly that.** The connection is
terminated without a response, so the browser waits forever instead of receiving
an error. That is the same cause as the empty, headerless **503s in 0.06–0.16 s**
already recorded in §2.5: two ids returned 503 twice each at 06:16 and 200 with
full payloads minutes later, with no body and no `cache-control`. **The hang and
the 503s are therefore one fault with two visible faces, not two faults**, and the
change that ends both is the same one named in §2.6 — the **$5/month Workers Paid**
plan. That decision is Ahmed's.

**What to expect when he takes it.** The thing to watch is not only the 503 rate:
a unit page that never fills is the same kill without the courtesy of an error. If
the plan change is right, both stop together, and a page that still hangs after it
means a different cause.

**Instrumentation — noted, not built** (main agent instruction, 1 January 2027
06:22). When the watch sees the stuck state it must record the request's own
state: pending or failed, how long, and whether a response ever arrived. A
screenshot of "Loading listing…" is not a diagnosis; it cannot tell a hung
connection from a slow read, and two agents have now produced one each.

---

## 3. The three open pull requests, triaged

Triaged against the state above, so that recovery work does not resurrect an
assumption this page just retired.

### #1745 — `fix(brand): the tagline has no THE, in all eight places that still had it` → **MERGED** (08:56:33Z, `main` = `ce4ab3ab`)

It was open when this triage started and merged while it was being written; the
verdict below stands as the record of why it was safe, and the follow-up it names
is still open.

- `lib/brand.ts:37` is `tagline: 'BEST DECISIONS, AI-DRIVEN'`. The PR aligns the
  eight code occurrences to the constant that already exists. Eight one-line
  edits, no layout, no Arabic, no spacing.
- No conflict with any verified fact above. Nothing in it depends on `Media_Status`,
  on `/u/`, or on R2.
- **One correction to the PR's own claim.** It says a case-insensitive search for
  `the best decisions` "now returns nothing". On `main` today it still returns four
  documentation lines: `PROJECT.md:21`, `PROJECT.md:40`, `BRAIN.md:51`,
  `assets/brand/README.md:4`. The code is complete after merge; the brand documents
  are not. Either they are updated in the same wave or they will contradict the
  site.
- It is in `main` now, so it is in production on the next deploy. The change is
  copy-only: the deploy risk was a build, not a behaviour change.

### #1744 — `feat(whatsapp-guards): egress delta sync breaker, media dry-run, Leila line-2, Workflow #1 safeguards` → **REBASE AFTER PHASE 1, with one required change**

- 37 files, +4205/−252, 7 commits, **4 behind `main`**.
- The egress circuit breaker, the delta sync, the owner-media window and the
  Workflow #1 guards are all wanted work; nothing else in flight does them.
- **Required change before it can merge.** The new owner-media gate reads
  `drive_media_status` (from `raw_data`, the row, or a computed value) and treats
  `VERIFIED_AUTHENTIC_OWNER_MEDIA` as the only passing value. No writer in this
  repo produces that field (§2.3), and the master-sheet sync has no Media Status
  column. As written, the gate fails closed on every row: it would make the
  already-silent owner-outreach lane silent *and* claim a reason. Either the field
  is produced by a writer that exists, or the gate must fail **open** and record
  that it had no media verdict.
- Rebase, then re-run its own tests; the branch also touches `workflows/runner.js`
  and `workflows/09-owner-outreach/outreach.js`, which the owner-outreach repair
  (task 5) also touches.

### #1547 — `fix(site): make the invisible text readable, and record the rest with reasons` → **REBASE AFTER PHASE 1**

- 4 files: three CSS value fixes and a 1157-entry contrast allowlist. **199 commits
  behind `main`**.
- The CSS fixes are still needed on today's `main`: `[data-theme="light"] .net-banner
  .nb-left h3` still has no white override, `.inq .seg button.on` still paints
  `var(--pri)` behind `#fff`, `.mobile-footer-action span` still inherits the footer
  white, and `EasyListingPaste.module.css .title` still has no colour. Nothing in
  the PR depends on a retired assumption.
- **Why rebase and not merge.** The allowlist is a snapshot of measured violations
  from 28 December; 199 commits later the DOM it was measured on has moved, so a
  stale allowlist silences real defects while looking rigorous. Rebase, re-run
  `scripts/visual/contrast-audit` against the rebased build, and let the allowlist
  regenerate before merge.

---

## 4. The defect register this programme works from

Each item is stated with the check that would prove it fixed. Tasks 8–11 of the
programme are gated on Ahmed's decisions and are deliberately absent.

| # | Defect | Verified today | Fixed when |
| --- | --- | --- | --- |
| 2 | Catalogue 404 class | §2.1 — 181 advertised, ~30 serve | the builder selects `published_at`/`reconfirmed_at`, the catalogue count equals the number of unit URLs that answer 200, and the next 03:40 UTC run keeps that count |
| 3 | Intermittent origin 503s | **diagnosed** — Workers Free-plan CPU kills, 472/2,944 invocations `exceededResources` on 29 Dec; Supabase ruled out by measurement (§2.6) | the kill rate falls to zero over a continuous probe window after the Workers Paid decision. **No code fix is expected**; a fix aimed at an unmeasured budget is a guess |
| 4 | Postgres/API egress split | **186% of plan** (9.293 GB / 5 GB), DB 421 MB, storage 0.62 GB; per-type split still unread; `select('*')` on 25+ paths; `/api/inventory/v2` reads Supabase while `/api/listings/count` reads KV | a measured before/after of egress per surface, and no public catalogue read reaching Supabase when KV holds the data |
| 5 | Owner outreach silent since 20 Dec | **measured**: row `active` but `enabled: false`, last run 2026-12-18T17:15Z, zero outreach rows in `automation_runs` for 14 days, queue's last row 21 Dec (§2.5) | a stopped lane writes a failure row; a dry run and a canary batch prove the send path; a 10-day backlog cannot double-send |
| 6 | Storage photo inventory | **2,466 objects / 1.185 GB in `property-media`, listing id in every path** (§2.6b); `Media_Status` has zero references, so nothing to remove (§2.3) | every object mapped to a unit, coverage reported, dead `Media_Status` references removed (there are none — §2.3) |
| 7 | Regression guards | absent | a snapshot assertion after 03:40 UTC, a 503 threshold alert, a daily egress burn-rate check, and a dead-man's switch on zero successful owner dispatches in 24 h |

### 4a. Two decisions recorded on 31 December 2026

**The snapshot floor was right, and the instinct to relax it was wrong.** The
nightly `inventory-snapshot` failed from 29 December because only 86 units had a
real photo against a floor of 100. The first proposal was to turn the refusal
into a warning so the catalogue could refresh. Measurement said otherwise: the
photographed inventory really was 86, and the reason was upstream - the 03:21
sync wrote `owner_phone` unconditionally (an empty cell erased a backfilled
number, the gate demoted the unit, the storefront lost it) and read only the
`Owner_Phone` column while `Phone` carried the number on 4,995 of 7,206 rows.
Fixing the sync took the catalogue to 139 units and the floor passed on its own.
A guard that fires on a real regression is doing its job; the fix belonged in the
pipeline, not in the guard. PR #1809 (warning-only floor) was opened, measured
against, and closed unmerged for this reason.

**A photo-rule change arrived inside a sync patch.** The same patch replaced the
sheet photo test's rule - it had rejected every non-active `supabase.co` host,
and now rejects one named dead host - so Supabase Storage URLs on the active
project count as photos where they did not before. The direction is right and the
change is live, but it is a change to the public photo rule that was not the
subject of the patch and was not separately decided. Recorded here so it is a
decision on the record rather than a drift: if the photo rule changes again, it
changes in its own pull request with its own before/after count.

### 4b. The photo requirement is settled, and stays strict

**Decision, 31 December 2026.** The photo rule and the snapshot floor are not to
be relaxed, ever, to make a thin day look fuller. His words: the roughly 8,209
unphotographed units must never be exposed on the public luxury site. A unit with
no photo of its own does not belong on the site, and a shortfall is reported as a
shortfall rather than resolved by lowering the bar.

What changes instead is reach, not the rule: the photographed catalogue (139 units
at the time of writing, growing as the R2 photo pool grows) is what a visitor
should be able to browse in full - paginated at 24 per page or with a Load More -
rather than the 24 that `/properties` happened to render. The API gained `page`,
`offset`, `total`, `pageSize` and `offset` in the response so a pager can say
"page 2 of 6" honestly; the page UI is a separate front-end change.

Written down here so a future thin day does not reopen it: the answer to "only 24
units are visible" is pagination and more photos, never a looser photo rule.

---

## 5. Rules of engagement

1. **A merge to `main` is a production deploy.** Pull requests and preview
   verification only until Ahmed says otherwise. Nothing in this programme merges
   itself.
2. **No live settings change** — no Worker variable, no cron, no KV write, no
   Supabase setting, no gateway session — as part of diagnosis or repair.
3. **Nothing on the portal, the sheet, any account, or any WhatsApp line.**
4. **No spending, no credits.**
5. **An uncertain fact is written down as uncertain**, with the check that would
   settle it. The *(unverified)* marker is not decoration; it is the difference
   between a baseline and a rumour.
6. **A silent success is a defect.** Every lane that decides to do nothing must
   write down that it did nothing and why. The owner-outreach gates in §2.5 are the
   worked example.

---

*Established 30 December 2026 against `main` @ `ce4ab3ab` and the live site. Next
review: when any item in §4 closes, or when Ahmed's four open decisions land.*
