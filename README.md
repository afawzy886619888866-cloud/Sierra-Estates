# Sierra Estates

Sierra Estates is a real-estate platform for New Cairo and the Fifth Settlement in Egypt. It is one system with three faces:

- a public website where people browse resale and rental units, compare prices, look at compounds on a map, and send a request for what they want;
- an internal console where the team keeps the inventory, works the leads, follows up with owners and brokers, and tracks deals and commissions;
- a set of automations that collect listings from owners and brokers over WhatsApp, Telegram and the website, clean them up, and publish them to the website and to Property Finder.

Live: <https://sierra-estates.net>. Console: <https://admin.sierra-estates.net>. Supabase (Postgres) is the system of record. Google Sheets, Property Finder and the public pages are mirrors of it, never the other way round.

This file is the brief. Read it once and you know where you are: what the pieces are, how a change reaches production, and where each kind of data goes. **The rules that keep us out of trouble are in [RULES.md](RULES.md)** — that file is their only home, and this one points at it rather than restating it. Every claim below was read out of the code at the commit that added this file. Where the code and the intention disagree, the line says so.

## What the product does

A unit is described once: compound, type, offer (sale or rent), bedrooms, area, price, finishing, photos, and the owner or broker behind it. Everything else is a view of that record.

- The public site serves only publishable units, and never a phone number. A visitor who asks about a unit is routed to the agency's own contact.
- The console serves every unit, including the ones waiting for review, and is where staff correct a record, work a lead through ten pipeline stages, and approve a Property Finder push.
- The automations do the collection: a broker posts a unit in a WhatsApp group, an owner replies to an outreach message, a workbook row arrives from the team, Property Finder sends a lead, a visitor fills the request form. Each of those lands in a known table through a known route, and the data-paths section below is the list.

## How the pieces fit

```mermaid
flowchart TD
    subgraph People
        V["Visitor"]
        S["Staff"]
        O["Owner or broker"]
    end

    subgraph Edge["Cloudflare (production)"]
        W["sierra-estates Worker<br/>Next.js app + admin + API<br/>apps/sierra-estates-realty"]
    end

    subgraph Data["Supabase (system of record)"]
        DB[("Postgres, Auth, Storage<br/>listings, leads, client_requests,<br/>owner_outreach_log, whatsapp_queue")]
    end

    subgraph Host["Operator PC (PM2, not the edge)"]
        R["Workflow runner<br/>workflows/runner.js :2786"]
        G["OpenWA gateway<br/>apps/agents/whatsapp-multi-session :2785"]
        B["Admin bridge<br/>workflows/sierra-admin-bridge.mjs :2790"]
        P["Python services<br/>sierra_webhook.py :8000"]
    end

    subgraph Actions["GitHub Actions (scheduled)"]
        F["agent-fleet.yml<br/>owners:inventory 07:00 Cairo"]
        A["automations.yml, inventory-sync.yml,<br/>whatsapp-outreach.yml, tasks-reminders.yml"]
    end

    V --> W
    S --> W
    O <--> G
    G --> W
    W --> DB
    R --> DB
    R --> G
    R --> P
    B --> R
    F --> DB
    A --> DB
    W --> Sheets["Google Sheets mirror"]
    R --> PF["Property Finder"]
    W --> TG["Telegram"]
    P --> PF
```

Two things about that picture matter more than the rest.

The website and the console are one Worker. `apps/sierra-estates-realty` is a single Next.js app, built by `@opennextjs/cloudflare` into one Cloudflare Worker named `sierra-estates`. `next.config.ts` rewrites by hostname: `sierra-estates.net` is the public site, `www` 301s to the apex, and `admin.sierra-estates.net` is rewritten to `/admin` and sits behind Cloudflare Access.

Everything that talks to a real person on WhatsApp runs on the operator PC, not on the edge. The gateway holds the sessions, the runner decides what to run and when, and the Worker only records what happened. That is deliberate: a message to an owner is a side effect with a human on the other end, so it runs where it can be watched and stopped.

## The surfaces

**The public site.** `apps/sierra-estates-realty/app/(en)/(site)/` with `components/site/`. Home, `/properties`, `/property/<id>`, `/compounds`, `/master-map`, `/request`, `/easy-listing`, `/roi`, `/price-index`, `/careers`, Arabic under `/ar/...`. It reads through public API routes (`/api/listings`, `/api/inventory`, `/api/compounds`, `/api/geo`, `/api/pages`) and never holds a database credential. Nothing in this tree mentions an owner or broker phone column; `__tests__/data-paths.test.ts` fails if that changes.

**The admin console.** `app/admin/` (screens) and `app/api/admin/` (126 routes). A plain sign-in lands on `/admin/today`: the clients assigned to that employee and the units that match each one. From there: inventory (`/admin/properties`, `/admin/units_grid`, `/admin/units_studio`, `/admin/easy_listing`, `/admin/pf-approval`), leads and the pipeline (`/admin/leads`, `/admin/pipeline`, `/admin/client-requests`, `/admin/pf-leads`), outreach (`/admin/owners_outreach`, `/admin/owner-intakes`, `/admin/whatsapp`), tasks, reports, staff and settings. `/admin/system-map` is the page-by-page map, written from the code, and it marks the screens that are read-only or have nothing writing to them.

**The agents.** Three different things carry that word, and they are not the same thing:
- `apps/agents/` holds the bots: `whatsapp-multi-session` (the OpenWA gateway, one browser session per line), `whatsapp-scraper`, `sierra-estates-bot`, `vertex-omni-agent`.
- `packages/agents-core/` and `agents/index.ts` hold the runtime registry and the agent packages: base agent, closer, contract engine, arbitrage scanner, the `.md` personas.
- `.github/agents/roster.yml` is a written roster of seven owners (engines, memory, inventory, crm, admin-console, client-pages, outreach), each with the paths it covers, the tables it custodies, the screens it answers for and the endpoints it may read. It is not the enforced map: that is `agents/fleet.json` with its seven agents, checked on every pull request by `agents/check-lane.mjs`. `ops/owners/` runs the roster; one job is scheduled (`owners:inventory`, read-only, 07:00 Africa/Cairo), the rest are rostered and bounded but not scheduled. `ops/brain/daily-brief.mjs` is the morning brief over the same data.

**The workflows.** `workflows/` holds 26 numbered folders, with 02 and 03 each used twice, plus `runner.js`. The runner reads each workflow's status and cron expression from `public.workflows`, which is the same row the admin Workflow Studio edits, so a schedule change is a database write and not a redeploy. It spawns the due ones, records the exit code and duration back to the row, and exposes a small authenticated control API on 127.0.0.1:2786. Exit code 2 means "unconfigured" and is not counted as a failure. The workflows themselves are plain Node scripts: intake, parsing, photo harvesting, owner outreach, broker sync, the Property Finder ad push, the guardians.

**The integrations.** Supabase (Postgres, Auth, Storage, pgvector), Cloudflare (Worker, Access, DNS), Google Sheets (the mirror the team reads), Property Finder (listings out, leads in), WhatsApp through the OpenWA gateway plus Twilio and the Meta Cloud API, Telegram (staff alerts and the intake bot), Google AI / Gemini, DeepSeek, OpenAI, OpenRouter, Jira, Airtable, Upstash Redis (rate limiting), Resend and SMTP (email). Each is configured by environment variables, named in the credentials section, and each fails closed: a missing key reports an error, it does not fake a success.

## When a new number comes in

A new phone number arrives on one of six doors. What happens next is the same shape on every one of them, and the order matters.

1. **The door.** A WhatsApp group message or DM reaches the gateway, which posts it to `POST /api/ingest/whatsapp` with the shared secret. A group export uploaded by staff goes to `POST /api/ingest/whatsapp-group-chat`. A Telegram message goes to `POST /api/webhooks/telegram`. A website form goes to `POST /api/inquiries` or `POST /api/easy-listing`. An owner replying to an outreach message goes to `POST /api/webhooks/whatsapp`, which hands it to `OwnerListingIntakeService`.
2. **Classification, before any write.** `ChatListingRouter.isClientRequest` decides whether the message is a request rather than a listing. A request goes to the client-request path (below) and stops here. A listing goes on.
3. **The number.** The phone is normalised by `normalizeEgyptianPhone` to one E.164 string (`+201133892192`). The same function is used on every path, which is what lets a lead from the website and an owner message on WhatsApp match each other later.
4. **The canonical unit.** `buildCanonicalPayloadFromParsed` maps the parsed message to the canonical shape, and `upsertCanonicalListing('whatsapp_scrape', payload)` writes it through the one entry point every ingest path shares. Identity is the fingerprint (`dupe_check_hash`), so the same physical unit seen twice merges into one row whichever path saw it first. The unit code is minted once and never re-minted on re-ingest.
5. **The evidence.** The raw message is kept in `broker_listings` as staging. If a mandatory field is missing the unit does not enter canonical inventory, and the staging row is what a human finishes later. Nothing is invented to fill a gap.
6. **Memory.** `soulRemember` records the observation against the fingerprint, with no phone number in it, so other agents can recall the signal without holding client data.
7. **The mirrors.** Google Sheets, Telegram alerts and the Property Finder push read from Supabase afterwards. A mirror failure is reported and never rolls back the canonical write.
8. **The reply.** If the message needs an answer, it is queued in `whatsapp_queue`, approved, drained, and sent by the gateway. `opt_out` is checked first, every time.
9. **Reading it back.** The public site reads publishable rows through `/api/listings`; the console reads everything through `/api/admin/*`. Both are in the data-paths table below.

The owner-reply path is stricter than the rest because a reply is often just a photo or a "yes". `OwnerListingIntakeService` writes the event to `owner_inbound_events` before anything else (if that ledger is unavailable, no side effects run), then correlates the reply to an open intake by explicit code, then by quoted message, then by a single unambiguous open intake. Two candidates become `AMBIGUOUS_REPLY` and go to a staff queue. A photo with no match becomes `UNASSIGNED_MEDIA`. It never guesses.

The other reading of "a new number": adding a new WhatsApp line to the station. That is `whatsapp_numbers` in the database plus `OPENWA_SESSION_IDS` on the gateway and the runner (see `docs/WHATSAPP_STATION_LINE_RULES.md`), and it is an operator change on the PC, not a deploy.

## Data paths

One line per kind of data. The columns are the route, not the intention: source, the code that receives it, the table it lands in, the field that decides where it goes, and what reads it back out. `__tests__/data-paths.test.ts` checks the inbound half of this table against the code, and fails if a receiver starts writing somewhere this table does not say.

| Data | Source | Receiver | Lands in | Deciding field | Read by |
|---|---|---|---|---|---|
| Unit | Workbook row (Google Sheets) | `.github/workflows/inventory-sync.yml` runs `scripts/inventory/sync-master-sheet.mjs`; `/api/cron/sync-master-sheet` only asks that workflow to run | `listings` through the ingest bridge, raw row in `broker_listings` | `dupe_check_hash` (fingerprint), then `code` / `unit_code` / `se_code` for the match | `/api/listings`, `/admin/properties` |
| Unit | Property Finder sync | `apps/sierra-estates-realty/app/(en)/api/properties/sync/route.ts` | `listings` | `dupe_check_hash`, with the PF id kept as the source ref | `/api/listings`, `/admin/pf-approval` |
| Unit | WhatsApp group harvest or DM | `apps/sierra-estates-realty/app/(en)/api/ingest/whatsapp/route.ts` | `listings` through the bridge, raw message in `broker_listings` | `dupe_check_hash`; incomplete rows stay in `broker_listings` | `/api/listings`, `/admin/raw-feed` |
| Unit | Direct intake (owner or agent form) | `apps/sierra-estates-realty/app/(en)/api/easy-listing/route.ts` | `listings` at status `Pending Review`, or `map_sheet_entries` for a broker | `routing_destination`, decided by the uploader role | `/admin/easy_listing`, `/admin/units_grid` |
| Unit | Broker message | `apps/sierra-estates-realty/lib/services/WhatsAppGroupChatScraper.ts` (upload), and the broker branch of the easy-listing route | `listings` (canonical), `map_sheet_entries` (map sheet) | role, then `dupe_check_hash` | `/api/listings`, `/admin/properties` |
| Lead | Website request or inquiry form | `apps/sierra-estates-realty/app/(en)/api/inquiries/route.ts` | `inquiries`, mirrored to `leads` | `phone` (E.164) plus `source` / `channel` | `/admin/leads`, `/admin/inquiries` |
| Client request | The same form, through the request pipeline | `apps/sierra-estates-realty/lib/services/ClientRequestPipeline.ts` | `client_requests` | request code, then `phone` | `/admin/client-requests` |
| Client match | Matching run over a client request | `apps/sierra-estates-realty/lib/services/ClientMatchVerification.ts` | `client_matches` | client request id plus unit id, scored | `/admin/client-requests`, `/matches` |
| Owner outreach | A queued message to an owner | `workflows/09-owner-outreach/outreach.js` | `owner_outreach_log`, and a stamp on `listings` | `owner_outreach_claims` (one claim per owner per window) | `/admin/owner-outreach` |
| Owner reply | Owner answers on WhatsApp | `apps/sierra-estates-realty/lib/services/OwnerListingIntakeService.ts` | `owner_inbound_events`, then `listings` once | correlation: explicit code, then quoted message, then a single open intake | `/admin/owner-intakes` |
| Outbound message | Anything waiting to be sent | `apps/sierra-estates-realty/lib/server/whatsapp-queue.ts` | `whatsapp_queue` | line (`OPENWA_SESSION_IDS`) plus approval status | `/admin/whatsapp/outbox` |
| Opt-out | "Stop" from an owner or client | `apps/sierra-estates-realty/lib/whatsapp/opt-out.ts` | `opt_out`, and a hold on `whatsapp_queue` | `phone` | `/admin/opt-out` |
| Photo | Harvest or an owner's photo message | `workflows/03-media-harvester/index.js` | Storage bucket `unit-photos`, URLs on `listings.images`, count in `photo_count` | unit id in the object path | `/api/listings/[id]`, `/admin/units_studio` |

The tables in that list are the business tables this brief covers. The rest of the schema is out of the guard's scope, and the reason is in the test file: the roster's per-owner table lists do not yet cover them, so a guard over all of them would be a suppression list rather than a test.

### Paths that are broken or half-built

These are read out of the code and stated as they are, not as they should be.

- **`units` is not a table.** Unit rows live in `listings`. `public.real_available_units` is a view over them. The roster lists `units` as a concept, and says so in its own note.
- **`admin_run_requests` has no `CREATE TABLE`** anywhere in the migration chain, though `/api/admin/whatsapp-station` reads it. Its shape is unverified.
- **Photos land in two buckets.** The media harvester writes `unit-photos`; the USB phone harvester and the WhatsApp import script write `property-media`; `StorageService` uses `PROPERTY_MEDIA_BUCKET`. Which bucket a photo is in depends on which path harvested it.
- **`broker_listings` has no owner** in the roster. It is staging that four intake paths write and nothing custodies.
- **Five intake receivers sit outside every owner's path**: the sheets ingest route, the Property Finder sync route, the WhatsApp ingest route, the inquiries route, and the media harvester. The code that receives the data is the least-owned code in the repo, which is exactly where a wrong write would hurt.
- **`/api/listings/owner-intakes` can still miss an old intake.** The queue reads the newest 25 `listings` rows and filters them for intake channels in JS, so an intake older than those 25 rows never appears. The route now orders newest-first at the database, gives harvested rows content-derived ids, and returns `sources.database` / `sources.harvest` so a source that could not be read is never mistaken for an empty one. A server-side filter on `source_channel` is what would close the window.
- **`listings` has two writers for the same act.** The easy-listing route inserts a `Pending Review` row directly; every other intake goes through `upsertCanonicalListing`. They agree on the table and disagree on the route in.
- **Property Finder has two doors.** Listings arrive through the sync route; leads arrive through `POST /api/webhooks/property-finder`, which writes `leads`. They do not share a queue or a retry.

## Deployment

A change reaches production in one of two ways, and they are not the same pipeline.

### The website and the console (the Worker)

1. **A branch.** Work on a branch, never on `main`. `pnpm lint`, `pnpm type-check`, `pnpm --filter sierra-estates-client-page test:ci` and `pnpm test:root` are what CI runs, so run them before you push.
2. **A pull request.** Every PR runs `.github/workflows/ci.yml` in full: conflict-marker scan, `pnpm install --frozen-lockfile`, build and type-check the workspace packages, type-check the app and the automations worker, `check:backend`, `check:public-env`, `check:legacy-runtime`, lint, the app's unit tests, the root vitest suite, a CSS-modules purity check, the Next build (with a bounded retry only for the known `next/font` fetch flake), and the OpenNext transform so an adapter regression surfaces here and not at deploy time.
3. **A preview, if you want to look at it.** `.github/workflows/preview-cloudflare.yml` builds the same artifact and uploads a Worker *version*, which gives a URL bound to the commit. It never moves traffic. It runs on dispatch only: it also ran on pushes to four named feature branches (`feat/atlas-map-page`, `feat/inventory-pipeline`, `feat/atlas-dual-theme`, `feat/admin-tasks-crm`), all four of which have since been deleted, so those triggers were removed on 2026-12-24; dispatch it by hand for any branch.
4. **Merge to `main`.** This is the gate. A merge that touches code starts CI again on `main`. A merge that touches only `docs/**` or `*.md` does not: `ci.yml` ignores those paths, so a documentation-only change never reaches production.
5. **The deploy gate.** `deploy-cloudflare.yml` runs when a CI run on `main` completes. Its `gate` job decides, and the decision is about `main`'s head, not about the commit that triggered the run:
   - it reads `main`'s head SHA from the API;
   - it waits up to 25 minutes for `ci.yml` on that exact SHA to finish (the gate job's own timeout is 30 minutes, which is the room that wait needs);
   - if that CI is not green, it stops with `skip_reason=ci-not-green` and nothing ships;
   - if that SHA already has a successful `Cloudflare Production` deployment, it stops with `skip_reason=already-deployed`.
6. **The deploy.** With `proceed=true`, the `deploy` job checks out the head SHA, resolves the Supabase configuration and refuses to build against a placeholder (it probes a real table with both keys), enforces the single-Worker lock (`sierra-estates` only, and no creating a new Worker unless `ALLOW_CREATE_NEW_WORKER=true`), installs, builds, and runs `wrangler deploy --keep-vars`. Runtime secrets are preserved unless someone dispatches the workflow with `sync_runtime_secrets`.
7. **The smoke test.** The same job fetches five endpoints and asserts real HTML on the apex, a 301/308 on `www`, 200 on `/api/health` and `/api/openclaw-terminal`, and 200/302/307 on the admin host. If the Cloudflare WAF challenges the runner, it verifies the Worker through the API and `workers.dev` instead, and says so.
8. **The outcome job.** The run only reads green if something actually deployed, or if the skip was a duplicate. A gate that blocks, or a deploy job that never ran, fails the run loudly. This exists because a skipped deploy used to leave the whole run green.

Two things about this pipeline have been wrong this week, and this is the place that records how it is meant to behave:

- On 2026-12-18 and 2026-12-19, a gate that skipped left the run green while nothing shipped. The `outcome` job was added so a run cannot look successful when it deployed nothing.
- On 2026-12-20, the gate was reading the wrong run: it required the CI run that *triggered* it to still be the head, and with merges landing every few minutes that was never true, so four deploys in a row skipped while a merged feature sat undeployed. The gate now reads `main`'s head and asks whether *that* is green. The timeout was raised to match the wait loop.

### The database

`deploy-supabase.yml` applies the chain itself. A push to `main` that touches `supabase/**` applies the migrations to the live project, and a manual dispatch with `dry_run=true` is the validate-only path; a dispatch with `dry_run=false` is the re-run. It needs `SUPABASE_ACCESS_TOKEN`: the Management API is the only path that can run DDL, because the Worker has no direct database URL, and a missing token fails the job instead of passing quietly. Green means applied, and `public.schema_migrations` is the ledger to read, not the run's tick. Migrations are append-only: an existing file is never edited, a correction is a new file.

### The operator PC

Nothing in this repo deploys to the PC. The four PM2 daemons in `ecosystem.config.cjs` (workflow runner, OpenWA gateway, admin bridge, FastAPI) are restarted by hand on the machine, and the Windows launchers at the root are what the machine's start-up tasks call.

## Running it on your own machine

Node 24 (`.nvmrc`) and pnpm, from the root:

```bash
pnpm install
cp .env.example .env    # fill in what your work needs; .env is git-ignored
pnpm dev                # the site and the console, one Next dev server
```

`pnpm dev` is `next dev --webpack` inside `apps/sierra-estates-realty`, so the public site is at `/` and the console at `/admin` on the same server. The data comes from Supabase, so the values in `.env` are what make a page show anything.

What CI runs, and therefore what to run before you push:

```bash
pnpm lint
pnpm type-check
pnpm --filter sierra-estates-client-page test:ci
pnpm test:root
```

`pnpm check:rules` runs the check behind every rule in `RULES.md`. `pnpm build` is the full Next build. `pnpm hooks:install` points git at `.githooks`, the pre-push hook. `pnpm test:rls` runs the row-level-security tests and needs a database.

## What a careless change breaks

Three things, and each one is enforced rather than asked for.

**The migration ledger.** `supabase/migrations/` is one numbered sequence that everyone shares: `YYYYMMDD_NNN_slug.sql`. The number is the next free one in the whole folder on `main`, not the next of the day and not the one in your notes. A number that is free on `main` but already taken by an open branch is taken, so look at the open pull requests before you pick one. CI fails a duplicate in the step named "Migration numbers - one number, one file, from the ledger" (`node scripts/queue/migration-numbers.mjs`). Nine numbers are already used twice on `main` - 026, 059, 063, 071, 075, 076, 077, 079 and 099 - and two files with one number sort against each other in an arbitrary order, so do not add a tenth. `supabase/MIGRATION_NUMBERS.md` marks those nine as historical and is the ledger the check reads. A migration that has merged is never edited or renumbered: a correction is a new file.

**The lines a pull request body carries.** These three, as prose at the top of the body:

```text
Areas: app, migrations
Lane: fleet
Owner: admin-console
```

`Areas:` comes first because `AGENTS.md` asks for it there: it is what the next person reads to see the collision before the merge. `.github/workflows/lane-guard.yml` reads `Lane:` and `Owner:` on every pull request and goes red without them. `Lane` is one of `fleet`, `copilot`, `anti-gravity`, `dependencies`; a `fleet` pull request also names `Owner:` with one of the seven agent ids in `agents/fleet.json` (the lane guard's list), and may not touch a path that agent does not own unless a `Cross-lane:` line names the other agent and says why. The guard reads the body's prose only, so an example inside a fenced block declares nothing, and it runs the base branch's copy of the rule, so editing the checker in your own branch does not help.

**The guards that run.** `ci.yml` is the list above. Around it: `lane-guard.yml` (the lane and owner lines), `protection-check.yml` nightly (`main` still requires the CI check, and every open pull request has a run on its head), `codeql.yml` and `dependency-review.yml` (the security scans), and `__tests__/data-paths.test.ts`, which fails when a receiver starts writing somewhere the data-paths table above does not name.

## How we work

The rules that actually prevent damage, in the order they bite:

1. **Nothing is ever deleted.** Not a file, a route, a migration, a table, a column, a row, a screen, a prompt or a script. Something unwanted is emptied of behaviour, labelled retired, or moved into `docs/archive/`. `supabase/migrations` is append-only. If you believe something should be deleted, say so and stop.
2. **Nothing writes to production without his yes, relayed by main.** Production means the live Supabase project, the deployed Worker, the OpenWA lines, the Property Finder account, and any sheet or mailbox a client or owner can see. Preparing and staging is always allowed; committing and sending is not. The yes is per action: approval of a plan is not approval of the writes inside it, and yesterday's yes is not today's.
3. **Branch, never `main`.** A change arrives as a pull request. `main` deploys itself when CI is green, so a push to `main` is a production write.
4. **Supabase is the source of truth.** Sheets, feeds and Property Finder are mirrors. A failed write reports failure; nothing fakes success or mints a local id.
5. **Nothing is invented.** An unreachable source returns an empty set. A missing field stays null. A page with too little data says so.
6. **One owner per path.** `agents/fleet.json` says which of the seven fleet agents owns which paths, and `.github/workflows/lane-guard.yml` runs `agents/check-lane.mjs` on every pull request to enforce it. `.github/agents/roster.yml` is a written roster of seven owners, not a running process. Another owner may read any path and may not commit to one it does not own.
7. **The smallest correct diff.** Fix the cause, not the symptom. No unrelated refactors in the same change.

`AGENTS.md` is the same rules written for whoever, or whatever, is editing: read it before your first commit. `CLAUDE.md` and `GEMINI.md` defer to it.

## Credentials

Names only. No value is in this repository, in a commit, or in a message, and none should ever be.

**Where they live.** GitHub Actions secrets and repository variables (Settings, Secrets and variables, Actions) for everything a workflow runs; Cloudflare Worker secrets for what the deployed Worker reads at runtime, written by `wrangler secret put` or by the deploy when it is dispatched with `sync_runtime_secrets`; a local `.env` for your machine, copied from `.env.example`, which is git-ignored. The owner holds the values.

**GitHub Actions secrets the workflows read:**

`ADMIN_API_KEY`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_EMAILS`, `ADMIN_PASSWORD`, `ALLOW_CREATE_NEW_WORKER`, `ANTHROPIC_API_KEY`, `CLINE_API_KEY`, `CLOUDFLARE_API_TOKEN`, `COOKIE_DOMAIN`, `CRON_SECRET`, `DEEPSEEK_API_KEY`, `DEEPSEEK_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_API_URL`, `GEMINI_API_KEY`, `GOOGLE_AI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SERVICE_ACCOUNT_KEY`, `GOOGLE_SHEET_ID`, `INVENTORY_SHEET_ID`, `JIRA_API_TOKEN`, `JIRA_BASE_URL`, `JIRA_USER_EMAIL`, `LOCAL_HEARTBEAT_KEY`, `MASTER_SHEET_ID`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `OPENAI_API_KEY`, `OPENWA_ADMIN_API_KEY`, `OPENWA_OPERATOR_KEY`, `OPENWA_SESSION_ID`, `OPENWA_SESSION_IDS`, `PF_WEBHOOK_SECRET`, `PROPERTY_FINDER_API_KEY`, `PROPERTY_FINDER_API_SECRET`, `RAG_BASE_URL`, `RAG_SECRET`, `SBR_SECRET_KEY`, `SESSION_SECRET`, `SHEETS_WEBAPP_URL`, `SHEET_CSV_URL`, `SIERRA_INSTANCES`, `SIERRA_SECRET_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_ANON_KEY`, `SUPABASE_DB_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_GENERAL_CHAT_ID`, `TELEGRAM_HR_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `UPSTASH_REDIS_REST_TOKEN`, `UPSTASH_REDIS_REST_URL`, `WF_SHEET_WRITE_SECRET`, `WF_SHEET_WRITE_URL`, `WHATSAPP_API_TOKEN`, `WHATSAPP_API_URL`, `WHATSAPP_GATEWAY_TOKEN`, `WHATSAPP_GATEWAY_URL`, `WHATSAPP_PHONE_NUMBER_ID`.

**Repository variables the workflows read:** `ADMIN_HOST`, `CLOUDFLARE_ACCOUNT_ID`, `COOKIE_DOMAIN`, `INVENTORY_KV_NAMESPACE_ID`, `NEXT_PUBLIC_ADMIN_LOGIN_HINT`, `NEXT_PUBLIC_ADMIN_URL`, `NEXT_PUBLIC_CLIENT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `OPENWA_SESSION_ID`, `OPENWA_SESSION_IDS`, `SUPABASE_PROJECT_REF`, `UNITS_SHEET_GID`, `UNITS_SHEET_ID`, `WF_SHEET_WRITE_URL`, `WHATSAPP_API_URL`, `WHATSAPP_GATEWAY_URL`, `WHATSAPP_LIVE_OUTREACH`.

**The rest of the names** (AI providers, mail, Jira, Airtable, Twilio, the WhatsApp providers, the sheet ids, the feature flags) are in `.env.example`, which is the canonical list: 197 names, grouped by the service that reads them. If a name is not there, the code that needs it is wrong, not the file.

**Getting one.** Ask the owner. A new key is minted in the provider's console by him, set in the two places that need it (Actions for the pipeline, the Worker for runtime), and never pasted into a branch, a PR description, an issue or a chat.

## Where the rest is written down

- `docs/REPO-MAP.md`: folder by folder, with what is safe to move and what is not.
- `docs/architecture/ARCHITECTURE.md`: the runtime boundaries, in more depth than the diagram above.
- `docs/COMPANY.md`: the business in one file, in Arabic, with a source named under every section.
- `docs/GIT_WORKFLOW.md` and `docs/DEPLOYMENT.md`: the branch and release detail.
- `workflows/README.md`: the automations, one by one.
- `.github/agents/OWNERS.md` and `roster.yml`: who owns what, in prose and in machine-readable form.
- `docs/archive/`: everything superseded, kept and dated. Nothing here was deleted.
- `/admin/system-map`: the console's own page-by-page map, for the people who use it.

## The root of this repository

A person joining should be able to read the root and know what every entry is.
That is the list below: documents first, then the launchers a person
double-clicks, then the configuration a tool reads from the root by name. A file
that is none of those lives in a folder.

| Path | What it is |
|---|---|
| `README.md` | This brief. |
| `AGENTS.md` | How to work here, what the backend and host are, and the standards. |
| `RULES.md` | The rules, one home, each with the failure that earned it and the check that holds it. |
| `PROJECT.md` | The whole project in one direction file: the business, where the truth lives, how a unit reaches a published page, what is live and what is dead, and the rules that are not negotiable. Start here if you are new. |
| `BRAIN.md` | The map of the project: what exists, what is live, what is broken, who owns what. Read it before an edit. |
| `OWNERS.md` | Who has claimed which area right now. |
| `LICENSE` | The licence. |
| `CLAUDE.md`, `GEMINI.md` | One-line pointers to `AGENTS.md`, kept because those agents look for those names. |
| `*.bat`, `*.ps1`, `*.vbs` (22 files) | Windows launchers for the operator PC: setup, the OpenWA lines, the runner, the RAG station, the watchdog, the git push helper. Double-clickable, referenced by the machine's start-up tasks by name. They stay at the root. |
| `sierra_webhook.py`, `sierra_master.py` | The Python services: the FastAPI engine PM2 runs, and the master process. Entry points, so they stay. |
| `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` | The workspace: scripts, packages, the lock CI installs with. |
| `.env.example` | Every environment variable name, grouped by service. |
| `ecosystem.config.cjs` | The PM2 process list for the operator PC. |
| `docker-compose.yml`, `docker-compose.n8n.yml`, `docker-compose.n8n.prod.yml` | The Docker stacks, run from the root. |
| `ENABLE-ENGINE.flag` | The switch the local heartbeat and the engine read. |
| `tsconfig*.json`, `turbo.json`, `vitest.config.mts`, `eslint.config.mjs`, `tailwind.config.ts`, `cspell.json`, `pyrightconfig.json`, `requirements.txt`, `components.json` | Tool configuration. Each is read from the root by the tool that owns it. |
| `config/template.json`, `config/skills-lock.json` | The web-static scaffold template and the skill provenance lock, moved out of the root on 2026-12-21. Nothing reads them by path. |

Two files at the root are neither: `schema.sql` is an older schema export that
nothing reads (`supabase/schema.sql` is the authoritative one), and it is listed
here so nobody mistakes it for the schema. Whether it is deleted is Ahmed's
call, not a tidy's.

| Folder | What is in it |
|---|---|
| `apps/sierra-estates-realty` | The website and the console. The only app deployed to the edge. |
| `apps/api`, `engines/` | The Python services and engines. |
| `apps/agents/`, `packages/agents-core/` | The bots and the agent packages. |
| `packages/` | Shared libraries: database access, UI, memory, inventory pipeline, Property Finder client, WhatsApp. |
| `workflows/` | The numbered automations, the runner and the admin bridge. |
| `supabase/` | Migrations, the canonical schema, the row-level-security tests. |
| `scripts/` | Operator and maintenance scripts. Many are referenced by `package.json`. |
| `infra/` | Docker, Cloudflare, AWS, Kubernetes and n8n definitions. |
| `ops/` | The owner fleet and the daily brief. |
| `docs/` | Architecture, runbooks, dated reports, and the archive. |
| `deploy/` | The old static site. Not the production path. |
| `services/openwa/` | WhatsApp gateway service files. |
| `.github/` | CI, deploy and scheduled workflows, the owner roster, CODEOWNERS, the security policy. |

The Windows launchers (`*.bat`, `*.ps1`, `*.vbs`) sit at the root because the operator PC's start-up tasks call them by name from there. Moving them would break that start-up silently, so they stay until the owner repoints those tasks.
