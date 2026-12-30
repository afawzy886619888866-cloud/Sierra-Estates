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

### 2.5 The WhatsApp gateway reports zero ready lines *(verified, meaning uncertain)*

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

**Consequence, and it is a rule for this programme: there is no code fix for this.**
A timeout or backoff aimed at a budget nobody has measured would make the next
incident harder to read, not shorter. The change that ends these kills is the
**$5/month Workers Paid** plan, which raises the CPU budget — that is Ahmed's
decision and it is not taken here. The guard in §4 task 7 exists to show the kill
rate move after that decision, not to guess at it in advance.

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
| 4 | Postgres/API egress split | `select('*')` on 25+ paths, admin inventory unpaginated, catalogue reads that bypass KV | a measured before/after of egress per surface, and no public catalogue read reaching Supabase when KV holds the data |
| 5 | Owner outreach silent since 20 Dec | §2.5; three gates exit 0 with only a console line | a stopped lane writes a failure row; a dry run and a canary batch prove the send path; a 10-day backlog cannot double-send |
| 6 | Storage photo inventory | not yet measured | every object mapped to a unit, coverage reported, dead `Media_Status` references removed (there are none — §2.3) |
| 7 | Regression guards | absent | a snapshot assertion after 03:40 UTC, a 503 threshold alert, a daily egress burn-rate check, and a dead-man's switch on zero successful owner dispatches in 24 h |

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
