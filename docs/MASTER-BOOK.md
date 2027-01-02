# The Sierra Estates master book

**What this is.** One document that explains the whole project to someone who has never seen it: what it is, what every piece does, where the credentials live, how data moves, the rules that exist because something broke, what we are doing next, and how to work here without losing a day.

**How it was written.** Every claim was read out of the repository at `main` (commit `4d1073a3e`, 24 December 2026, 03:56 UTC), out of the live services on the same morning, or out of the vault's entry list. Where a claim could not be checked, the line says **unverified** instead of guessing. Nothing in this file is a secret: it names where a credential lives, never what it is.

**Read this next to** `README.md` (the brief), `RULES.md` (the rules, each with the failure that earned it), `BRAIN.md` (generated map of the live system), and `OWNERS.md` (who has claimed what right now).

> ### Read this before you touch a dashboard
>
> **In the Supabase dashboard, the live project is labelled `sierra-estates-backup`, and the project labelled `Sierra-Estates` is the old, locked one that serves nothing.** The label is wrong and has been since the backup became production in December 2026. Go by the ref, never by the name: **live is `tyubilswpgmyjiaiyogh`**, dead is `[retired-supabase-ref]`. Two people acting on the dashboard's labels is how the wrong database gets edited or deleted.
>
> **This file is the public copy.** It names services and environment variables. A fuller private copy, which also names the vault entry behind each credential, is held by the owner: ask the main agent for it. Neither copy contains a value.

---

## خلاصة بالعربي

**المشروع:** سييرا إستيتس منصة عقارات في القاهرة الجديدة والتجمع الخامس. ليها تلات وشوش: موقع عام للناس تدور على وحدات ريسل وإيجار، وكونسول داخلي للفريق، وأتمتة بتجمع الوحدات من الملاك والبروكرز على واتساب وتلجرام والفورم وتنشرها على الموقع و Property Finder.

**المصدر الوحيد للحقيقة** هو قاعدة بيانات Supabase. الشيت والموقع و Property Finder كلهم مرايا بتقرأ منها، مش العكس.

**فيه مشروعين Supabase، وواحد بس شغّال:** المشروع الحالي هو `tyubilswpgmyjiaiyogh`، وده اللي الموقع بيقرأ منه. المشروع القديم `[retired-supabase-ref]` اتقفل بسبب استهلاك النقل (بيرجّع 402)، وفيه ٢٤ ملف و صورتين الموقع محتاجهم، ومحدش يقدر ينزّلهم دلوقتي. القرار إحنا ماشيين فيه: الميديا تتنقل على Cloudflare R2، وبعدها المشروع القديم يتأرشف.

**خد بالك من الأسماء في الداشبورد:** المشروع الشغّال مكتوب عليه `sierra-estates-backup`، واللي مكتوب عليه `Sierra-Estates` هو القديم المقفول اللي مش بيخدم حاجة. الاسم غلط، والصح هو الـref: الشغّال `tyubilswpgmyjiaiyogh`، والميت `[retired-supabase-ref]`.

**مفيش standby:** الاتنين كانوا الخانتين المجانية، والـbackup بقى هو نفسه البرودكشن. الاستعادة اتجربت ونجحت (٢٠ جدول، ٤٤٬٥٤٨ صف) بس مفيش مكان نرجّع فيه.

**الشيت:** الماستر الحالي اسمه King Master (`1WCoNs95…`)، تاب `Master_Inventory` بـ٣٤ عمود و٨٬٠١٨ صف. اللي بيكتب في الداتابيز هو `inventory-sync.yml` كل يوم ٠٣:٢٠ UTC. الشيت القديم اسمه Old Archive، لسه فيه حاجات بتقرأ منه، ومحدش بيكتب فيه من ٢٣ ديسمبر.

**الواتساب:** الجيت واي شغال على جهازه (PM2، بورت ٢٧٨٥) والرسايل بتستنى موافقة في `whatsapp_queue` قبل ما تخرج. النهاردة الجيت واي مش موصول (الصحة بتقول 530).

**القواعد اللي مش بتتفاوض:** مفيش رقم تليفون على الموقع العام. مفيش رقم مخترع. مفيش حذف في البرودكشن. مفيش push على `main`، كله branch وPR وCI أخضر. كل قاعدة من R1 لـR45 ليها سبب حقيقي والفشل مكتوب جنبها في `RULES.md`.

**الخطة:** الميديا على R2، المشروع القديم يتقفل، الشيت يبقى تقرير مش مصدر، ودورة تحقق دورية للوحدات مع الملاك.

---

## 1. THE IDEA

### What Sierra Estates is

A brokerage platform for **New Cairo and the Fifth Settlement** in Egypt. It is not a listings portal that anyone can post to. It is one brokerage's own inventory, worked as deep as possible in one district: the strategy doc in the repo (`docs/sierra-strategy.md`, summarised in `docs/COMPANY.md`) says the depth in Fifth Settlement is the product, and that spreading out loses it.

It does three things at once:

- **A public website** where a person browses resale and rental units, compares prices per square metre, looks at compounds on a map, and sends a request for what they actually want.
- **An internal console** where the team keeps the inventory, works leads through a pipeline, follows up with owners and brokers, and tracks tasks and commissions.
- **A set of automations** that collect units from owners and brokers over WhatsApp, Telegram and web forms, clean them up, deduplicate them, and publish them to the website and to Property Finder.

### What it sells

- **Resale apartments, roughly 5 to 12 million EGP.** This is the centre of the business.
- **Rentals**, which carry the weak months and turn a tenant into a buyer a year later.
- **Primary sales from developers**, handled when demand arrives rather than stocked.

Explicitly out of scope, from the same strategy doc: the North Coast, the New Administrative Capital, commercial and administrative units, and land. Above roughly 100,000 EGP per square metre the work is served on request, with no inventory and no dedicated team.

### Who the people are

| Who | What they do |
| --- | --- |
| **Ahmed Fawzy**, the owner | Owner of record for the repository (`.github/agents/roster.yml`, `owner_of_record: ahmed-fawzy`). Holds the accounts and the credentials. Every production write needs his yes, relayed by the main agent. |
| **Sales consultant (tele-sales)** | First person a lead speaks to. |
| **Viewings and closing specialist** | From the viewing to the contract. |
| **Sales admin and unit acquisition** | Brings units in from owners and brokers. |
| **Marketing and content** | Content and campaigns. |
| **Operations manager** | Runs the day and the systems. |

The five functions, their day, their numbers and their first three months are in `docs/COMPANY.md` (Arabic) and `docs/hiring-pack.md`. The console's role model is in `docs/roles.md`: `superadmin`, `admin`, `operations_manager`, `inventory_manager`, `marketing_manager`, `sales_manager`, `sales_agent`/`agent`, `auditor`, `partner`.

Two agents also work in the repository: the cloud agent (Instinct) and a local agent (Anti-Gravity) on Ahmed's PC. They do not share a chat window. The repository is where they coordinate, which is why so much of this project is written down in files rather than held in a conversation.

### What the system is for

**One unit, described once.** Compound, type, offer (sale or rent), bedrooms, area, price, finishing, photos, and the owner or broker behind it. Every screen, feed and sheet is a view of that one record. The unit gets an identity at intake (a fingerprint, `dupe_check_hash`) and a code that is minted once and never re-minted, so the same flat seen twice on two channels becomes one row.

**One number, in one shape.** Every phone that enters the system passes `normalizeEgyptianPhone` into one E.164 string. That is what lets a WhatsApp message from an owner and a form filled by a buyer meet in the same record later.

**A phone number is never public.** The public surface shows the agency's own line. Owner and broker numbers stay inside the console. This is enforced by a test, not by habit.

### How big it is today

Measured on 24 December 2026:

| Thing | Number | Where it came from |
| --- | --- | --- |
| Active property records | 29,439 | `/api/health` on the live site, `activeProperties` |
| Rows the public inventory read actually serves | 14,604 publishable, of which 168 were price-gated | R33 in `RULES.md`, measured 22 December |
| Units in the master workbook | 8,018 rows in `Master_Inventory` (header + 8,017) | Live read of the sheet, 2 January 2027 |
| Published units quoted to the owner in the strategy doc | 15,215 units in 62 compounds | `docs/COMPANY.md`, 18 December, owner-stated |
| Commission pool the plan is drawn against | 4 to 15 billion EGP a year in New Cairo; target 60 million EGP a year | `docs/COMPANY.md`, from `docs/sierra-strategy.md` |

The gap between 29,439 records and 14,604 publishable rows is the inventory problem in one line: most of what is in the database is not yet good enough to show. That is what the quarantine, the photo gate and the verification cycle in section 6 exist to close.

---

## 2. THE MAP

Eleven pieces. Each one: what it is, where it lives, who owns it, and what breaks if it stops.

### 2.1 Supabase, the live project

**What it is.** Postgres, Auth, Storage and `pgvector`, in one managed project. It is the system of record: `listings` (the inventory), `leads`, `inquiries`, `client_requests`, `client_matches`, `broker_listings` (staging), `owner_inbound_events`, `owner_listing_intakes`, `whatsapp_queue`, `opt_out`, `work_queue`, `unified_memory`, `automation_runs`, `status_history`, `schema_migrations`, `compounds`, and the `public_properties_view` and `real_available_units` views the public reads use.

**Where it lives.** Project ref **`tyubilswpgmyjiaiyogh`**, which the repo names as the canonical one in `.github/env-contract.json` (`canonicalSupabaseRef`). API host `https://tyubilswpgmyjiaiyogh.supabase.co`, verified alive on 24 December: the REST gateway answers `401 UNAUTHORIZED_MISSING_API_KEY` with header `sb-project-ref: tyubilswpgmyjiaiyogh`, which is what a healthy project says to a request with no key.

**The naming trap, in context.** This project is labelled **`sierra-estates-backup`** in the dashboard, because it was created as the backup of the original and then became production when the original ran out of egress. The trap itself is stated on the first page, because it is the one fact that can make someone edit or delete the wrong database.

**Who owns it.** Ahmed, in his Supabase organisation. Operational access is through vault entries (section 3). DDL runs only through the Management API, because the Worker has no direct database URL.

**What breaks if it stops.** Everything. The public site, the console, every automation, the queue, the brain's measurements. There is no second database to switch to (see 2.2).

**Migrations.** `supabase/migrations/` is one numbered sequence, `YYYYMMDD_NNN_slug.sql`, mirrored into `apps/sierra-estates-realty/supabase/migrations/`. There are **139 entries** in the folder today, the newest being `20261224_134_public_inventory_cursor_index.sql`. Five numbers are already used twice on `main` (026, 059, 063, 071, 075), and a duplicate is a CI failure, not a style note.

### 2.2 Supabase, the old project, and the hole where the standby was

**What it is.** Project ref **`[retired-supabase-ref]`**, the original database. It is still reachable at the gateway (it answers `401` without a key, verified today) but its storage is locked: requests for objects return **HTTP 402, `exceed_egress_quota`**. Its free egress allowance is spent, so it serves nothing useful.

**What it still holds that matters.**

- **24 files** referenced by 45 links in `docs/property-finder/selected-ads-manifest.json` and `docs/sales-kits/README.md`. None of them can be downloaded today.
- **Two images** the live site still points at.
- Nothing else unique. The data was proven duplicated on 24 December: no tab of the old sheet is missing from the new one, 21 cells differ across the whole set, and the new sheet is right in 18 of them.

**Why it is still named everywhere.** 62 files mention the previous sheet id (and the old project ref appears across the same kind of places), including `.env.example`, `ecosystem.config.cjs`, `infra/cloudflare/whatsapp-workflow/wrangler.toml` and several `workflows/` scripts. Moving them is a decision each time, not a search and replace.

**The standby problem.** Supabase allows two free projects. Both slots are in use: the live one and this dead one. A restore drill was run on 22 December and passed (20 of 20 tables, 44,548 rows, 4.8 seconds, owner phones matched by md5 of the sorted number list), but there was nowhere to restore into. The options are Supabase Pro, or pausing the dead project for the length of a drill. That is one decision with a price, and it is still open.

**What breaks if it is deleted today.** The 24 files and 2 images become unrecoverable, and any script that still points at it fails loudly. That is why it is archived, not deleted (section 6).

### 2.3 Cloudflare, the Worker

**What it is.** One Worker named **`sierra-estates`**, built by `@opennextjs/cloudflare` from `apps/sierra-estates-realty`. It serves three hostnames from one deployment:

| Hostname | What it serves |
| --- | --- |
| `sierra-estates.net` | The public site |
| `www.sierra-estates.net` | 301 to the apex |
| `admin.sierra-estates.net` | Rewritten to `/admin`, the console |

**Where it lives.** `apps/sierra-estates-realty/wrangler.jsonc`. Entry point is `custom-worker.ts`, which wraps the generated OpenNext fetch handler and adds a `scheduled` handler. Bindings: Workers AI (`AI`, free, keyless, 10,000 neurons a day), Email (`EMAIL`, keyless sends to verified destinations), KV `INVENTORY_SNAPSHOT` (id `701b41990e8d41d1a1d26bec94f8618f`, holds the daily inventory snapshot so the map does not read the whole table per visit), assets, and `cache.enabled` for the per-Worker cache. Account id in the repo docs is `22804b3ba513993444a33357d7bca953` (**unverified live**: I have no working Cloudflare API credential, see section 3).

**The cron router.** Five Cron Triggers in `wrangler.jsonc`, all UTC:

| Trigger | What it runs |
| --- | --- |
| `*/15 * * * *` | `tasks-reminders`, every 15 minutes |
| `10 10-17 * * *` | `whatsapp-dispatch` + `client-followup`, 12:10-19:10 Cairo |
| `25 */3 * * *` | `lead-timers` + `check-availability-sla` + `llm-catalog-refresh` |
| `5,10,20,35,40 2,3,6,10 * * *` | The router: 02:05 `ingest-tiers`, 02:10 `night`, 03:20 `inventory-sync`, 03:35 `memory-consolidation`, 03:40 `snapshot`, 06:10 `morning`, 10:10 `sync-leads` |
| `15 4 1 * *` | `price-index`, monthly on the 1st |

`lib/server/cron-dispatch.ts` maps a fire time to a job. Nine fire times fit five triggers because the fourth trigger routes by UTC slot; an unmapped slot is an honest no-op, not a silent success. A pair is asserted by `__tests__/cron-dispatch.test.ts`, so a trigger cannot exist without a job behind it. Every job writes its own `automation_runs` row, and a deploy-triggered run and a cron run landing together collapse to one through the dispatcher's dedupe guard.

**Why the router exists.** GitHub's scheduler was delivering about 4% of the 15-minute reminder cron and had never fired the daily snapshot cron, and across 32 of 34 days its crons fired about nine hours late. Anything whose window matters was moved next to the Worker. On 24 December the last two GitHub crons (`inventory-sync.yml`, `memory-consolidation.yml`) moved onto the router as well.

**Who owns it.** Ahmed's Cloudflare account. Deploys run from GitHub Actions, never from a laptop.

**What breaks if it stops.** The site, the console, and every scheduled job. The operator PC and the gateway keep running but nothing reaches the database through the app.

**Also in the Cloudflare account, or meant to be.**

- **`sierra-whatsapp-workflow`** (`infra/cloudflare/whatsapp-workflow/`), a Worker with one cron, `*/30 8-18 * * *`, that drives the WhatsApp queue during Cairo business hours and points at the gateway on `http://127.0.0.1:2785`. **Unverified whether it is deployed**: I cannot list Workers without a working token, and its `SUPABASE_URL` var still names the **old** project ref.
- **`sierra-estates-legacy`** (`deploy/wrangler.jsonc`), the old static site. No workflow deploys it. It is kept for reference.
- **R2: does not exist yet.** No R2 binding appears anywhere in `wrangler.jsonc`, and enabling R2 is the owner's step, not ours (section 6).

### 2.4 GitHub, the repository, the workflows and the guards

**What it is.** The single source of truth for code and for how the two agents coordinate.

**Where it lives.** **`afawzy886619888866-cloud/Sierra-Estates`**, default branch `main`, last push 24 December 03:56 UTC. **The repository is public.** A second repository, `sierra-estates-net/Sierra-Estates-1`, exists and was last pushed on 16 December; what it is for is **unverified**, and it is not the one the work happens in.

**The workflows.** 40 files in `.github/workflows/`. The ones that matter day to day:

| Workflow | What it does |
| --- | --- |
| `ci.yml` | The gate. Conflict-marker scan, frozen install, build and type-check the packages, type-check the app, `check:backend`, `check:public-env`, `check:legacy-runtime`, lint, the app's unit tests, the root Vitest suite, CSS-modules purity, the Next build, and the OpenNext transform. Ignores `docs/**` and `*.md`. |
| `deploy-cloudflare.yml` | Deploys `main` once CI is green **on `main`'s head**, not on the commit that triggered it. Refuses a placeholder Supabase config, enforces the single-Worker lock, runs `wrangler deploy --keep-vars`, then smoke-tests five endpoints. |
| `deploy-supabase.yml` | Validates the migration chain on a push; applying it to production needs a manual dispatch with `dry_run=false` and `SUPABASE_ACCESS_TOKEN`. |
| `lane-guard.yml` | Reads `Lane:` and `Owner:` in the pull request body and fails a PR that is missing them, mismatched, or reaching into another worker's paths. |
| `protection-check.yml` | Nightly: `main` still requires the CI check, and every open PR has a run on its head. |
| `brain.yml` | Rebuilds `BRAIN.md` from the system on every merge, every six hours, and on dispatch. Three guards: path, no-op, honest red. |
| `inventory-sync.yml` | The writer of `Master_Inventory` into `listings`. Keyless through Workload Identity Federation. Daily 03:20 UTC. |
| `auto-merge.yml`, `codeql.yml`, `dependency-review.yml`, `stack-health.yml`, `production-smoke.yml`, `supabase-secrets-check.yml`, `ledger-check.yml`, `mutation-log-guard.yml` | Merge automation, security scans, and the checks that keep the ledgers honest. |

There are also about 25 more for specific jobs (photo audit, unit export, Sunday list, research sweep, Jira sync, Arabic normalizer gate, and so on). `README.md` and `docs/` name them; the list changes weekly.

**The guards.** 31 files in `scripts/guards/`, one per numbered rule plus `lib.mjs` and `run-all.mjs`. `pnpm check:rules` runs them. `docs/RULES-ENFORCEMENT.md` is the honest scoreboard: 17 of 28 rules have a guard, 16 of those have been watched failing on purpose, and only 2 checks in the whole estate have ever been watched failing on something real.

**Who owns it.** Ahmed. Two writers: the cloud agent and Anti-Gravity on the PC. `OWNERS.md` is the claim log; one line per piece of work, removed when the PR merges.

**What breaks if it stops.** Nothing at runtime. Everything at change time: no PR, no CI, no deploy, no record of why anything is the way it is.

### 2.5 The Google Sheet

**What it is.** A workbook the team reads and edits by hand, and the inventory pipeline reads once a day. It is a mirror, not a source of truth.

**Which one.** **`King Master`**, id `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`, converted from the uploaded `16-11-2026.xlsx` on 16 December. The `Master_Inventory` tab (gid `1734301610`) has 34 columns (`A:AH`) and **8,018 rows** (header plus 8,017 units), verified by a live read on 2 January 2027.

**What it holds.** 37 tabs. The ones that carry weight:

| Tab | Rows (live, 24 Dec) | What it is |
| --- | --- | --- |
| `Master_Inventory` | 8,018 (2 Jan) | The canonical workbook view of every unit |
| `WA_Resale` | 9,000+ (read capped at 9,000) | Units harvested from WhatsApp, resale |
| `WA_Rent` | 6,135 | Units harvested from WhatsApp, rent |
| `Client_Requests` | 2,246 | What clients asked for |
| `Owners_Resale` / `Owners_Rent` | 1,379 / 683 | Owner-side rows |
| `Available_Units` | 168 | The shortlist the team works from |
| `Brokers_Resale`, `Brokers_Rent`, `Property_Finder_Ads`, `Dashboard`, `Conflicts`, `Needs_Review`, `Available`, `WA_Top50`, `WA_Broker_Messages`, `Master_Clean`, `Photo_Match`, `Broker_Outreach`, `Sale`, `Rent`, `Requests`, `Owner-unit sweep 2026-12-22` | | Working tabs, reports and staging |

**Who writes to it, and which direction.**

- **In:** `inventory-sync.yml` reads `Master_Inventory` and upserts each row into `listings` through the one canonical ingest path. That is sheet to database.
- **Out:** the database is written first and the sheet is refreshed from it afterwards, by `scripts/inventory/sync-master-sheet.mjs` and the two-way sync (`pnpm inventory:sync:all`). Conflicts are resolved by optimistic locking on `version_id` and the `rpc_update_unit_field` RPC, so a sheet write cannot silently overwrite an admin edit.
- **A bound Apps Script** (`apps-script/master-sheet-sync.gs`) exists as a port of the same mapping, verified against it on 399 rows across 29 fields with no differences. It is **not enabled**, on purpose: two writers of the same rows is one too many. Its trigger stays off while `inventory-sync` is the writer.
- **Daily verified backups** appear as separate spreadsheets named `King Master - verified backup YYYY-MM-DD`; copies for 22, 23 and 24 December exist.

**The old sheet.** `Old Archive`, id `1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk`. 27 tabs. Its `Master_Inventory` carries 27 columns, the same 27 that begin King Master's 34 and in the same order, and 5,830 rows (header + 5,829), unchanged since 23 December. Its last modification was 23 December 23:21 UTC with no rows added or removed, and five quiet hours were re-checked on 24 December. It is still read by `INVENTORY_SHEET_ID` (the published-CSV inventory map), by `WF_SHEET_WRITE_URL` (the web app bound to the old workbook, whose secret nobody here can read), and by several `workflows/` scripts and `sierra_master.py`.

**What breaks if the sheet stops.** The team loses its working view, and the daily ingest stops bringing in rows the team added. The public site keeps working, because it reads Supabase.

### 2.6 The admin console

**What it is.** The internal console: inventory, leads, pipeline, outreach, tasks, reports, staff and settings, in Arabic and English together (R28).

**Where it lives.** `apps/sierra-estates-realty/app/admin/` for the screens and `app/api/admin/` for roughly 110 routes, served on `admin.sierra-estates.net` from the same Worker. Signing in lands on `/admin/today`: the clients assigned to that employee and the units that match each one. `/admin/system-map` is the console's own page-by-page map, written from the code, and it marks the screens that are read-only or have nothing writing to them.

**Who can get in.** A session cookie signed with `SESSION_SECRET`, and roles from `lib/types.ts` (`ROLE_PERMISSIONS`), default-deny. Unprovisioned Google identities create a durable pending request in `access_requests`; approval is super-admin only and audited. Suspended, deleted or pending accounts are rejected on every protected route, even mid-cookie.

**Live check, 24 December.** `https://admin.sierra-estates.net/admin` answers `307` to `/admin/login`, so the app's own login is what gates it. `README.md` says the host also sits behind Cloudflare Zero Trust Access. **Unverified**: from outside I see the app's login, not an Access challenge, so I cannot confirm Access is in front of it.

**What breaks if it stops.** The team cannot work: no inventory edits, no lead follow-up, no owner outreach, no task list. The public site is unaffected.

### 2.7 The public site

**What it is.** The storefront. Home, `/properties`, `/property/<id>`, `/compounds`, `/master-map`, `/request`, `/easy-listing`, `/roi`, `/price-index`, `/careers`, and the Arabic tree under `/ar/...`.

**Where it lives.** `apps/sierra-estates-realty/app/(site)/` with `components/site/`. It reads through public API routes (`/api/listings`, `/api/inventory`, `/api/compounds`, `/api/geo`, `/api/pages`) and holds no database credential. Nothing in the tree mentions an owner or broker phone column, and `__tests__/data-paths.test.ts` fails if that changes.

**What it shows, and what it refuses to show.** Only publishable rows. Under three comparables, the Price and Yield Lab says "too few listings" instead of inventing a number. A row whose price is implausible is hidden into `REVIEW_REQUIRED` with a marker, and stays visible to staff.

**Live check, 24 December.** `https://sierra-estates.net/` returns `200` with `server: cloudflare`, and `/api/health` returns `status: healthy` with `databaseLatencyMs: 5063`. Two things in that health payload matter and are honest: `omnichannel` is `degraded` because the WhatsApp gateway answers `HTTP 530`, and `activeProperties` is 29,439.

**What breaks if it stops.** Inquiries stop arriving. That is revenue, not just a page.

### 2.8 WhatsApp and Hermes

**What it is.** The channel that actually talks to owners, brokers and clients, plus the agent that works the client follow-up.

**Where it lives.** On the operator PC, not at the edge:

- **The gateway.** `apps/agents/whatsapp-multi-session/worker.js`, port **2785**, one browser session per line, sessions `line-1,line-2,line-3,line-6` (`OPENWA_SESSION_IDS` in `ecosystem.config.cjs`). Session files are protected and persisted (`WA_PERSIST_SESSIONS=true`).
- **The runner.** `workflows/runner.js`, port **2786**, reads each workflow's schedule and status from `public.workflows`, spawns the due ones, records exit code and duration back to the row, and exposes a small authenticated control API on `127.0.0.1`.
- **The bridge.** `workflows/sierra-admin-bridge.mjs`, port **2790**, carries webhooks to the local daemons.
- **The tunnel.** `wa.sierra-estates.net`, through a Cloudflare tunnel token held in the vault.

**The rule that governs every outbound message.** Nothing sends itself. A message is written into `whatsapp_queue`, a person approves it, `opt_out` is checked first every time, and then the gateway drains the queue. On 22 December there were **10,057 messages waiting for that approval**. The queue is the control, not a bottleneck to be removed.

**Hermes.** Hermes is an agent that runs outside this repository (the owner's PC, with a plan to move it to AWS) and answers his clients. It needs exactly two things from here: the approved follow-up rows, and a way to report back. That is `GET/POST /api/hermes/client-followup`, authenticated with `Authorization: Bearer $HERMES_FOLLOWUP_TOKEN` (or `x-hermes-token`). Rows wait in `/admin/client-followup` for approval before Hermes sees them, and Hermes can flag a row as needing a human.

**Live state, 24 December.** The gateway is unreachable: `/api/health` reports `whatsapp.gateway: unreachable`, `HTTP 530`. Either the PC is off, the tunnel is down, or both. **Unverified which.** Until it is back, no WhatsApp goes out and the verification cycle in section 6 cannot run.

**What breaks if it stops.** Outreach, owner replies, the verification campaign, and every client follow-up.

### 2.9 The brain

**What it is.** `BRAIN.md` at the repository root: one generated file describing what exists, what is live, what is broken, who owns what, the decisions the owner has given, and the known defects. An agent that has never seen the repo can work from it.

**Where it lives.** Generated by `scripts/brain/build.mjs`, committed by `.github/workflows/brain.yml` on every merge, every six hours, and on dispatch. It is never typed by hand. Its inputs are the system itself plus three append-only files: `brain/decisions.jsonl` (the owner's orders, in his words), `brain/known-defects.jsonl`, `brain/suggestions.jsonl` (unconfirmed). The rules of the decision pipeline and a 56-case golden set live in `evals/brain-golden/`.

**How to read it.** The stamp at the top says when it was rebuilt and which commit it describes. `<!-- measured -->` means counted, not described. A source that could not be read is rendered as UNREADABLE, and the job still commits the file and exits non-zero, so the artefact tells the truth even when the run is red.

**Who owns it.** The generator. A person may append a decision line, never edit the output.

**What breaks if it stops.** Agents start working from stale maps and from conversation instead of from the system.

### 2.10 The memory

**What it is.** Two different things, and they must not be confused:

- **`unified_memory`** in Postgres. Business facts: a number, a decision, a correction, a stated preference, each with its source and whether it is owner-stated or measured. Written through `MemoryService.rememberUnified()` (`apps/sierra-estates-realty/lib/services/memory-service.ts`), by `POST /api/memory`, or from a seed file in `docs/memory-seed/`. Unique on `agent_id, key`, so a correction replaces the old value instead of leaving both. It only persists when `MEMORY_PERSISTENCE=database` is set.
- **The brain** (2.9), which is project structure and state, not business facts.

Around them sit the packages: `packages/memory-engine`, `packages/obsidian`, `packages/gravity-memory` with the vendored `open-memory`, and the older Obsidian vault notes under `docs/obsidian-vault/`.

**The rule.** A fact about the business goes into `unified_memory` in the same session it arrives, with its source, and never as a secret.

**What breaks if it stops.** The same question gets answered differently next week, and nobody can tell which answer was his.

### 2.11 The queue and the PC runner

**What it is.** One work queue, `public.work_queue` (migration 098), that bots and jobs claim from. The PC runner is the thing that lets work happen on Ahmed's Windows machine without opening a port on it.

**How a job runs.**

1. He asks for something on `/admin/pc`. The browser posts to `/api/admin/pc`.
2. The server checks the line against an allowlist (`lib/server/pc-jobs.ts`) **before** a row exists. A refused line writes nothing.
3. One row goes into `work_queue` with `requested_by`, the command, and a status of `queued`.
4. `scripts/local/job-runner.mjs` on the PC calls `POST /api/local/jobs/claim` on a timer. The site never calls the PC.
5. It re-checks the allowlist against its own copy, runs the command with `shell: false`, and posts the exit code, stdout and stderr (cut at 20,000 characters each) back to the same row.
6. The row closes `done` or `failed`, and a `done` needs `stop_reason='finished'` plus evidence, enforced by CHECK constraints.

**The queue executor.** A named worker that claims **one** row per fire, works its next action, and closes it with the answer as evidence. It uses Cloudflare Workers AI first and falls back to the free-provider catalog, because Gemini refuses Egypt (R41). It is a writer, not an actor: it may draft words and name a recipient, and it may not send, spend, book, sign, or change a record in another system. It is **built and off**. Two switches, both must be on: `QUEUE_EXECUTOR_ENABLED` in the Worker (a hard off at `0`) and `queue_executor_state.enabled` in the database (migration 108), which is the kill switch that works without a deploy.

**What breaks if it stops.** Work piles up in a board nobody drains. On 22 December the queue was seeded with 44 ready items and twelve hours later had 0 claimed, 0 attempts, 0 finished. That is the failure this section exists to prevent.

---

## 3. CREDENTIALS BY LOCATION, NEVER BY VALUE

**No secret appears in this document, in any commit, or in any message.** What follows is the service, what its credential can do, what it cannot, and the environment variable that consumes it. The machine-readable list is `.github/env-contract.json`: **151 secrets and 19 variables**, generated from the workflows and the code, with a `where` field per name (`github`, `worker`, `local`). 108 of the secrets are read by the deployed Worker.

**The vault entry behind each credential is not named in this file, on purpose.** This repository is public, and a list of the exact entry names is a shopping list for anyone who wants to phish the owner. A private copy of this document names every entry and is held by the owner; ask the main agent for it. Neither copy contains a value.

### Where secrets physically live

| Store | Holds | Who can change it |
| --- | --- | --- |
| **GitHub Actions secrets and variables** | Everything a workflow runs: repo Settings, Secrets and variables, Actions | Ahmed |
| **Cloudflare Worker secrets** | What the deployed Worker reads at runtime: `wrangler secret put`, or a deploy dispatched with `sync_runtime_secrets`. Deploys run `wrangler deploy --keep-vars`, so a var declared in `wrangler.jsonc` does not overwrite what the Worker already holds | Ahmed |
| **Local `.env`** | A developer's own machine, copied from `.env.example` (191 names, git-ignored) | Whoever runs the machine |
| **The operator's vault** | Personal copies of every credential below, one entry each | Ahmed |
| **Supabase dashboard** | Project settings, API keys, database password | Ahmed |

### Supabase

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| Dashboard sign-in | Read and change project settings | Nothing at the API level until a token is minted | Human use only |
| Management API token | Run DDL, apply migrations, read project config | Not a data key: it cannot read or write rows through PostgREST | `SUPABASE_ACCESS_TOKEN`, GitHub secret and Worker secret |
| Read-only backup token, live project, 90 days | Read the live database for a verified backup | No writes, no schema change | The backup task, from the operator's machine |
| Read-only backup token minted for the 22 December drill | The same, scoped to that exercise | The same limits, older | The drill record |
| Inventory verification key | Read inventory for verification work | No writes | Verification tasks |
| Postgres verification login | Direct Postgres checks | Read-only scope | Verification tasks |
| Access token for the old project | The old project only | That project is egress-locked, so it is of little use now | Nothing current |

Runtime names: `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_URL` (public), `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_ANON_KEY` / `SUPABASE_PUBLISHABLE_KEY` (public read, safe in the browser), `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY` (server write, never in a `NEXT_PUBLIC_*` or `VITE_*` name), `SUPABASE_ACCESS_TOKEN` (DDL only), `SUPABASE_DB_PASSWORD`, `SUPABASE_DB_URL`. All of them are set in GitHub secrets **and** as Worker secrets where the code reads them; the project ref is a repository variable, `SUPABASE_PROJECT_REF`.

### Cloudflare

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| API token for deploys (two entries exist in the vault) | `wrangler deploy` | **Both are dead: 401.** Verified 24 December | `CLOUDFLARE_API_TOKEN`, GitHub secret and Worker secret |
| Tunnel token for `wa.sierra-estates.net` | Runs the tunnel that exposes the WhatsApp gateway | That tunnel only | The tunnel on the operator PC |

**State this plainly: both Cloudflare API tokens in the vault are dead.** That is why the deploy depends entirely on the GitHub secret, why nothing can list Workers, R2 buckets or Access policies from here, and why section 2.3 marks several Cloudflare facts unverified. A new token is Ahmed's to mint, scoped to Workers Scripts (edit) and the one zone. `CLOUDFLARE_ACCOUNT_ID` is a repository **variable**, not a secret.

### GitHub

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| Fine-grained token, this repository only: contents, pull requests, workflows | The narrow, correct one | Nothing outside this repository | `GITHUB_TOKEN` where a workflow needs to push or dispatch |
| Four broader or older tokens: full access, a cleanup token, per-repo copies, and a sign-in | More than the work needs | Overlapping scopes; one was pasted in a chat during the December consolidation and must be treated as exposed | Various |

Runtime names: `GITHUB_TOKEN` (built into every Actions run), `GITHUB_DISPATCH_TOKEN` (the Worker asking GitHub to run a workflow: inventory snapshot, daily brief, research sweep; without it those slots record a skip instead of a run), `FLEET_GITHUB_TOKEN`.

### Google, Sheets and Drive

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| Sign-ins for the two Google accounts that own the workbook and the Drive | Open the workbook, the Drive and the mail | | Human use, and the agent's own connected Google access |
| Recovery codes for a third account | Recover that account | Not a credential for any service | Human use only |

The inventory writer uses no key at all: `inventory-sync.yml` authenticates through OIDC, Workload Identity Federation, to a service account (`sierra-sheets-writer`) with `spreadsheets.readonly`. `GOOGLE_SERVICE_ACCOUNT_KEY` / `GOOGLE_SERVICE_ACCOUNT_JSON` exist for the workflows that still need a key. Sheet ids are configuration, not secrets: `MASTER_SHEET_ID`, `INVENTORY_SHEET_ID`, `GOOGLE_SHEET_ID`, `UNITS_SHEET_ID`, plus `WF_SHEET_WRITE_URL` and `WF_SHEET_WRITE_SECRET` for the bound web app. The bound Apps Script, if it is ever enabled, needs `SUPABASE_SERVICE_ROLE_KEY` in Script Properties, which is a weaker trust boundary than a GitHub secret: anyone who can edit the sheet can read it.

### AI providers

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| Three Gemini / Google AI Studio keys | Gemini calls: parsing, embeddings, the Arabic formatter | **Refuses requests from Egypt.** A Worker here cannot use Gemini (R41); it uses Workers AI, which needs no key at all | `GEMINI_API_KEY`, `GOOGLE_AI_API_KEY`, `GOOGLE_GENAI_API_KEY` |
| OpenRouter key | The admin brain's model routing | Subject to free-tier limits | `OPENROUTER_API_KEY` |
| Hugging Face token | Model downloads and inference | | `HF_TOKEN` |
| A design-tool key | Design generation | Nothing in production | Manual use |

The free-tier lesson is written into the code: Gemini was quota-exhausted on 17 October, and Gemini geo-blocks Egypt, so the Worker's first choice is the Workers AI binding, with the free-provider catalog as a fallback.

### WhatsApp, the PC and Telegram

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| WhatsApp agent token | Talk to the gateway | Only the gateway on the local network | `WHATSAPP_AGENT_TOKEN`, `WHATSAPP_GATEWAY_TOKEN` |
| Local bridge heartbeat key | Prove the PC is alive | Nothing else | `LOCAL_HEARTBEAT_KEY` |
| Task bridge key | Push tasks to the bridge | | `OPENCLAW_API_KEY`, `OPENCLAW_TOKEN` |
| PC runner token | The PC runner's own door, `/api/runner/tasks` | It never falls back to `TASKS_API_TOKEN` or `CRON_SECRET`, which can create and delete | `TASK_RUNNER_TOKEN` |
| Telegram bot token | Staff alerts and the intake bot | Broadcasts only, never PII to the public channel | `TELEGRAM_BOT_TOKEN`, plus the four chat ids |

### Property Finder, mail and the console

| Credential | What it can do | What it cannot | Environment variable and where it is set |
| --- | --- | --- | --- |
| Property Finder API credentials (two sets, Atlas and Enterprise) | OAuth2 to Property Finder: publish listings, pull leads | The account is metered in credits and the balance moves: last measured 2026-12-30 00:04 at 0, after 70 expired. The decision on the plan is the owner's | `PROPERTY_FINDER_API_KEY`, `PROPERTY_FINDER_API_SECRET`, `PF_WEBHOOK_SECRET` |
| Mail credentials: Zoho, Resend, Brevo, and a Resend key for Gmail send-as | Send and receive as the business addresses | | `RESEND_API_KEY`, SMTP settings; the Worker's `EMAIL` binding is keyless |
| Console sign-in and session secret | Sign in to the console and sign its cookie | | `ADMIN_PASSWORD` / `ADMIN_PASSCODE`, `SESSION_SECRET` (production refuses to sign without it), `ADMIN_API_KEY` |
| Hermes follow-up token | Pull approved follow-up rows and report back | Empty serves nothing | `HERMES_FOLLOWUP_TOKEN`, Worker secret |
| Prototype and unrelated accounts: a Base44 prototype, an Instagram sign-in, a card provider | Older work and personal accounts | Not part of the production path | Nothing current |

### What is dead, missing, or cannot be checked

| Item | State |
| --- | --- |
| Both Cloudflare API tokens | **Dead (401)**, verified 24 December. A new one is needed for any deploy or Cloudflare change made from here. |
| Cloudflare R2 | **Does not exist.** No token, no bucket, no binding. Enabling it is the owner's step. |
| Supabase standby | **Does not exist.** Both free slots are used; the restore drill passed with nowhere to land. |
| `SUPABASE_ACCESS_TOKEN` | Present, and required for any schema change. Without it `deploy-supabase.yml` can only validate. |
| Old project ref everywhere | Not a credential problem, a cleanup problem: dozens of files still name it. |
| `docs/secrets.md` | **Stale.** It describes Firebase, Vercel and Secret Manager, all retired. Read `.github/env-contract.json` and `RULES.md` section 4 instead. |
| `docs/GIT_WORKFLOW.md` | **Stale.** It says `main` deploys to Vercel. It does not. |
| Cloudflare account id, Worker list, Access policy | **Unverified.** No working API token from here. |

## 4. THE FLOWS

Four paths, each one numbered, naming the file or service at every hop. If you are debugging, start at the hop where the record stops.

### 4.1 A unit, from a broker or an owner to the public site

1. **The door.** One of six: a WhatsApp group message or DM reaches the gateway and is posted to `POST /api/ingest/whatsapp`; a group export uploaded by staff goes to `POST /api/ingest/whatsapp-group-chat`; Telegram goes to `POST /api/webhooks/telegram`; a website form to `POST /api/inquiries` or `POST /api/easy-listing`; an owner replying to outreach to `POST /api/webhooks/whatsapp`; a workbook row to `POST /api/cron/ingest-from-sheets`.
2. **Classification, before any write.** `ChatListingRouter.isClientRequest` decides whether the message is a request rather than a listing. A request goes to the client path (4.2) and stops here.
3. **The number.** `normalizeEgyptianPhone` (`lib/utils/phone.ts`) turns the phone into one E.164 string. The same function runs on every path.
4. **The canonical unit.** `buildCanonicalPayloadFromParsed` maps the parsed message, and `upsertCanonicalListing('whatsapp_scrape', payload)` writes it through the one entry point every ingest path shares. Identity is `dupe_check_hash`; the unit code is minted once and never re-minted.
5. **The evidence.** The raw message stays in `broker_listings` as staging. A missing mandatory field keeps the row there for a human. Nothing is invented to fill a gap.
6. **Memory.** `soulRemember` records the observation against the fingerprint, with no phone in it.
7. **The gates.** `publish_status` starts at `REVIEW_REQUIRED`. The publish gate asks for photos, a plausible price for the deal type, a resolved compound, and freshness. A price that fails the band is hidden into `REVIEW_REQUIRED` with a marker in `status_history`, reversible by that marker.
8. **The mirrors.** Google Sheets, Telegram alerts and the Property Finder push read from Supabase afterwards. A mirror failure is reported and never rolls back the canonical write.
9. **The site.** `/api/listings` and `/api/inventory` read publishable rows through the public views, with the owner's phone absent. The map draws from the daily KV snapshot when it can, so one visit does not read the whole table.

### 4.2 A lead, from a client to a salesperson

1. **The visitor sends a request.** The form posts to `POST /api/inquiries` (an inquiry about a unit) or to the request pipeline, `lib/services/ClientRequestPipeline.ts` (a description of what they want).
2. **It lands.** `inquiries` is written and mirrored into `leads`; a described requirement is written into `client_requests`. The deciding field is the phone in E.164 plus `source` and `channel`, which is what lets a form lead and a WhatsApp lead meet later.
3. **It is matched.** `ClientMatchVerification.ts` runs the request against available units and writes scored rows into `client_matches`.
4. **A person sees it.** The console's morning screen, `/admin/today`, opens on the clients assigned to that employee and the units that match each one. The pipeline lives at `/admin/pipeline` and `/admin/leads`; the request itself at `/admin/client-requests`.
5. **Property Finder leads** arrive through `POST /api/webhooks/property-finder` into `leads`, and are worked at `/admin/pf-leads`. They do not share a queue or a retry with the site leads; that is a known gap.
6. **Follow-up.** Approved follow-up rows are pulled by Hermes from `/api/hermes/client-followup`, worked, and reported back onto the same rows. A row Hermes cannot handle comes back flagged `needsHumanReason`.

**The number that matters here, and it is bad:** on 22 December there were **195 leads with no owner, 88 of them a month old and never contacted**. A lead that lands and is never assigned is the most expensive failure in this system, because it is invisible.

### 4.3 A WhatsApp message going out

1. **Something decides a message is needed.** An owner outreach workflow, a client follow-up, a task reminder, or a person typing in the console.
2. **A row is written to `whatsapp_queue`** (`lib/server/whatsapp-queue.ts`), carrying the line it will leave from (`OPENWA_SESSION_IDS`) and an approval status of waiting.
3. **A person approves it.** Nothing skips this step. The approval screen is `/admin/whatsapp/outbox`.
4. **`opt_out` is checked first, every time** (`lib/whatsapp/opt-out.ts`). A phone on that list holds the row and it does not go.
5. **A dispatcher drains the queue.** Either the Worker's cron (`10 10-17 * * *`, `whatsapp-dispatch`) or the WhatsApp workflow Worker, depending on which is enabled.
6. **The gateway sends it.** `apps/agents/whatsapp-multi-session/worker.js` on the operator PC, one browser session per line, with rate limiting and session persistence. The line is chosen by role: the client line for client conversations, and media only on the client line.
7. **The result is recorded** on the queue row. A send that failed says so; it does not report success.
8. **The runner records the run** in `automation_runs` and on the `public.workflows` row, with exit code and duration. Exit code 2 means "unconfigured" and is not a failure.

**Where it is broken today.** Step 6 cannot happen: the gateway answers `HTTP 530`. Everything up to step 5 still works, which is why 10,057 rows can sit approved and undelivered.

### 4.4 The backup

Two backups run, and they cover different things.

**The database.**

1. A read-only Supabase token (vault: the two `backup read-only` entries) reads the live project.
2. The archive is written out table by table and stored in Google Drive, in the owner's Drive root.
3. It is verified by restoring it, not by counting files: on 22 December that was 20 of 20 tables, 44,548 rows, in 4.8 seconds, with owner phones matched by md5 of the sorted number list rather than by count.
4. The restore builds its schema from the archive's own columns, never from the live catalog. That rule exists because `listings` gained a column between the archive and the drill, and a restore built from the live catalog would have been wrong by whatever changed that day.

**The sheet.**

1. A copy of the workbook is taken daily and named `King Master - verified backup YYYY-MM-DD`. Copies for 22, 23 and 24 December exist.
2. The copy is what the team is pointed at if a hand edit damages the master.

**What the backup does not give you.** A place to restore into. The data is proven restorable; the destination does not exist (2.2).

---

## 5. THE RULES

`RULES.md` is the only home for a rule: 44 numbered rules (R23 is a documented hole), each with the failure that earned it, the commit that fixed it, and the check that holds it. This section is the short version, grouped by what it protects. Read the full file before you change behaviour.

### The ones that protect a person

- **No phone number on a public surface (R2, R35).** Owner and broker numbers never appear in a public view, a client-facing API response, a feed or a copy deck. The public contact is the agency's own line. Enforced by `scripts/guards/r02-contact-literals.mjs`, `r35-phone-is-a-number.mjs`, and `__tests__/data-paths.test.ts`, which fails when a public surface starts reading a phone column.
- **The number he publishes is 01133892192 (R19).** Not a variant, not a formatting of it. The guard exists and has not yet been watched failing; that is stated in `docs/RULES-ENFORCEMENT.md` rather than hidden.
- **Never invent a number (R1).** A screen or an API response carries only rows that exist; an empty state says it is empty; an unreachable source returns an empty set, not a guess. This is the rule that the Price and Yield Lab's "too few listings" message exists to satisfy.
- **A status a person reads must say what happened (R11),** and **a write that failed must answer as a failure (R3).** No `ok: true` from a catch block, no `skipped: true` standing in for a failure.
- **His words are the words (R22),** and **nothing he asks for today is re-dated to tomorrow (R18).** Both are held by judgement, and both say so.

### The ones that protect the data

- **Supabase is the only source of truth (R9).** Sheets, feeds and Property Finder are mirrors and never write back over the database.
- **Nothing is deleted (R44, and the archive rule).** Not a file, a route, a migration, a table, a column, a row, a screen, a script. Something unwanted is emptied of behaviour, labelled retired, or moved to `docs/archive/`. Migrations are append-only; an applied migration is history and is never edited, not even a comment (R37). A delete or an archive leaves a row behind, or it did not happen.
- **A price must be possible for the row it sits on (R32),** and a comparison is only as good as the row it compares to. The type-hierarchy sweep of 15 December hid 139 real defects and also emptied Sarai, because that compound's highest "villa" was a broken 550,000 EGP row. Nineteen ordinary apartments were hidden for being worth more than a number that was never true. Any pass that compares one row to another must establish that the reference row is credible **before** it acts.
- **One number, one file, in the migrations ledger (R31).** `YYYYMMDD_NNN_slug.sql`, the next free number in the whole folder on `main`, checked against open branches too. Two branches took 076 on 20 December and one had to be renumbered.
- **A run that did nothing must not report success (R6, R34),** and a deploy ships a commit that is green and still on `main`.

### The ones that protect the way we work

- **Branch, never `main`.** One branch per change, one pull request, conventional commit subject. `main` moves only through a merged PR.
- **The lane rules.** Four lanes: `fleet`, `copilot`, `anti-gravity`, `dependencies`. Every pull request states its lane in the body, and a fleet PR also states `Owner:` with one of the seven agent ids in `agents/fleet.json`. `lane-guard.yml` runs `agents/check-lane.mjs` and goes red when a lane is missing, does not match the files, or reaches into another worker's paths. A `Cross-lane:` line is the only way through, and it must name the other agent and say why. The guard reads the body's prose only, so an example inside a fenced block declares nothing.
- **The merge rules.** `Areas:` is the first line of the PR body. CI must be green. A PR that touches an area someone has claimed in `OWNERS.md` does not merge. `main` is wired to production, so **a merge to `main` is the deploy**: the yes Ahmed gives on the pull request is the yes to ship it. `deploy-cloudflare.yml` then waits for CI on `main`'s head, refuses a placeholder Supabase config, enforces the single-Worker lock, and smoke-tests five endpoints.
- **Nothing writes to production without his yes, relayed by the main agent.** Preparing and staging is always allowed; committing and sending is not. The yes is per action: approval of a plan is not approval of the writes inside it, and yesterday's yes is not today's.
- **One owner per path.** The roster in `.github/agents/roster.yml` names seven domains (engines, memory, inventory, CRM, admin console, client pages, outreach); the fleet in `agents/fleet.json` names seven agents (site-frontend, data-core, admin-console, automation, whatsapp-channel, listings-growth, analytics), each mapped to one domain. Another owner may read any path and may not commit to one it does not own.
- **A fact about the business goes to `unified_memory` in the same session,** with its source. What you learn about the project goes into the brain. Neither goes into a conversation and stops there.

### The three traps that cost us real time

These are the ones worth memorising, because each of them looks correct in one place and is fatal in another.

**1. R45: a test's message argument belongs to its runner.** `expect(value, 'message')` is house style under Vitest and fatal under Jest: Jest throws `Expect takes at most one argument` before the assertion runs, so the test fails on the message rather than on the thing it guards. Root suites (`__tests__/` at the repository root) run under Vitest. App suites (`apps/*/__tests__/`) run under Jest. When you want a message, throw an `Error`:

```ts
if (scan.scanned === 0) throw new Error('the walk read no files, so it checked nothing');
expect(scan.scanned).toBeGreaterThan(0);
```

The failure on 24 December was in pull request #902: three assertions in `phase13-security-sweep.test.ts`, and none of the three ran.

**2. `git ls-files` quotes a non-ASCII path, and a quoted path is not a path.** Git escapes non-ASCII filenames unless you ask it not to, so a guard that splits the output on newlines reads `"engines/..."` with the quotes as part of the name and then fails to find the file. Read the tracked tree with `-z` and split on NUL. Fixed on 24 December in `4d1073a3e` (#905), after the same bug broke the guard in #902.

**3. A guard that passes without checking anything is not a guard.** Seven tests in this repository could pass while checking nothing, and three more skipped without saying so in their name. The commonest shape: a directory is renamed or a root does not exist, the walk returns an empty list, and `expect(offenders).toEqual([])` reads green. The fix is never a blanket "assert non-empty", because some empty states are legitimate. It is to assert **the scan read something** (`walkFor` now throws on a missing root and counts the files it read), or to assert **the reason** an empty state is legitimate. Where an empty result is valid, the missing path still fails. This is also R39 in another dress: a counter that only ever reads zero is not a status.

Two more that cost days, less often:

- **The build needs memory.** A full production build wants about 4 GB of heap; the sandbox and smaller hosts fail with a 6 GB allocation. Use `pnpm --filter sierra-estates-client-page build:low-memory`, or trust CI's turbo build as the authoritative verdict. `pnpm --filter sierra-estates-realty build` matches nothing since the package was renamed to `sierra-estates-client-page`, and exits 0 while building nothing.
- **The deploy gate reads `main`'s head, not the commit that triggered it.** It was changed on 20 December for exactly this reason: with merges landing every few minutes, requiring the triggering run to still be head meant four deploys in a row skipped while a merged feature sat undeployed.

---

## 6. THE PLAN

Five things are in flight. Each one: why, what it needs, and who has to give it.

### 6.1 Media to Cloudflare R2

**Why.** The public site's photography depends on other people's infrastructure. Of the 231 images live on the site on 24 December, **226 were hotlinked from `static.shared.propertyfinder.eg`**, a competitor's CDN, and **2 came from the old Supabase project that returns 402**. One of three Property Finder CDN images tested returned 403. Either of those hosts can switch the site's images off without warning, and one already has. The same move fixes the egress problem: a metered project cannot take the business down over a bill if media does not live there.

**What it needs.**

1. **From Ahmed:** enable R2 on the Cloudflare account. Nothing moves before that.
2. Then: pull every image the site actually uses, put it in R2, rewrite the references, and verify each one returns 200 from the new host **before** the old references go.
3. The 24 blocked files and the 2 old-project images go to R2 rather than being rescued into the live database, which is a better end state than the migration originally planned.

**What is deliberately kept separate.** Enabling R2 gives the files a destination. It does not make the old project serve them again. Source recovery and destination readiness are two gates with two blockers, and conflating them hides one.

### 6.2 The old Supabase project closed

**Why.** It serves nothing, it holds a free slot the standby needs, and it is a live reference across dozens of files that will fail in confusing ways.

**What it needs.**

1. The 24 files and 2 images recovered (6.1).
2. Every consumer of the old project ref and the old sheet id inventoried and moved.
3. Ahmed says go.

**What the evidence supports today.** The data is proven duplicated. What is **not** proven is that nothing still writes to the old sheet: its last modification was 23 December 23:21 UTC with no rows added or removed, and `WF_SHEET_WRITE_URL` is documented as pointing at the old sheet with a secret value nobody here can read. Five quiet hours show no observed writes in that window; they do not show the sheet is safe to delete.

**So the action, when he says yes, is archive, not delete.** Keep the old sheet as a preserved copy until every dependency is settled. There is no hurry and nothing to gain from an irreversible step taken on an inference.

### 6.3 The sheet becomes a report, not a source

**Why.** Today the workbook is both a place the team types and a place the system reads, and that is the structural weakness in the whole system. A single writer and one direction removes it: the database is written by the pipeline, and the sheet is refreshed from it as a report people read.

**What it needs.**

1. Move `INVENTORY_SHEET_ID` to the new workbook, and publish it to the web in the same shape, or the published-CSV inventory map goes blank.
2. Redeploy the web app behind `WF_SHEET_WRITE_URL` from the new workbook before its gid changes.
3. Point the `workflows/` scripts and `sierra_master.py` at the new workbook.
4. Keep the bound Apps Script's trigger off while `inventory-sync` is the writer. Two writers of the same rows is one too many.
5. **From Ahmed:** nothing for the sync to keep running; the workflow is keyless and green. His decision is what the sheet is allowed to be.

### 6.4 The verification cycle

**Why.** The inventory is big and unverified. On 29 September, zero units carried a verification date, about 36% of prices were implausible for their deal type, and freshness had collapsed. No amount of engineering fixes that: only contacting the owner does. The campaign turns the WhatsApp stack into a verification engine, where every call both refreshes `last_verified_at` and captures price, layout and photos in the same touch.

**What it needs.**

1. The WhatsApp gateway back up (2.8). Nothing runs without it.
2. The queue draining with approval, so the messages actually leave.
3. A worklist per day, ranked by readiness and owner type, from the queue builder in `scripts/data-audit/`.
4. **From Ahmed:** the go-ahead to run outreach at volume, and the phone numbers staffed.

**The measure of success** is not messages sent. It is the count of units that moved from `REVIEW_REQUIRED` to `PUBLISHABLE` because an owner confirmed them, and the count of stale rows refreshed.

### 6.5 The decisions waiting on him

Not projects, decisions. Each is one question with a price attached.

| Decision | What it costs | Why it cannot wait forever |
| --- | --- | --- |
| Supabase Pro, or pause the dead project for a drill | 25 USD a month, or a pause window | There is no standby today. One bad day on `tyubilswpgmyjiaiyogh` and there is nothing to switch to. |
| The Property Finder credit balance | Depends on the plan | Listings and leads both stop when they run out. Last measured 2026-12-30 00:04: 0 credits, after 70 expired while 93 listings were renewed in the final seven minutes of the cycle. The balance moves with every relist, so read it from the portal before quoting it: relisting a taken-down listing spends credits, editing a live one does not |
| Turn the queue executor on | Free; it uses Workers AI | 44 ready items sat unclaimed for twelve hours on 22 December |
| The 195 leads with no owner | Staff time | 88 of them are a month old and never contacted |
| Archive the old sheet now, or wait | Nothing, if archived | It is the last blocker on closing the old project cleanly |

---

## 7. HOW TO WORK HERE

### Run it

```bash
pnpm install
cp .env.example .env      # fill in what your work needs; .env is git-ignored
pnpm dev                  # site at /, console at /admin, one Next dev server
```

Node 24 (`.nvmrc`) and pnpm 9. `pnpm dev` is `next dev --webpack` inside `apps/sierra-estates-realty`. The data comes from Supabase, so the values in `.env` are what make a page show anything.

The other parts, each in its own terminal, only if your work needs them:

```bash
python sierra_webhook.py                 # FastAPI engine, :8000
node workflows/runner.js                 # workflow runner, :2786
pnpm openwa:8lines                       # WhatsApp gateway, :2785
npx pm2 start ecosystem.config.cjs       # all four daemons under PM2
```

**Do not start the runner or the gateway against real owner data unless you mean to.** They send real messages to real people.

### Test it

```bash
pnpm lint
pnpm type-check
pnpm check:rules                       # the guard behind every rule in RULES.md
pnpm --filter sierra-estates-client-page test:ci
pnpm test:root
pnpm build
pnpm test:rls                          # needs a database
```

That is what CI runs, so running it before you push saves a round trip. `pnpm check:public-env` and `pnpm check:backend` catch the two classes of mistake that reach production quietly: a secret in a public variable, and a backend that silently fell back to a legacy path.

### Before a pull request

1. **Branch off current `main`.** Never push to `main`.
2. **Put the three lines at the top of the PR body**, as prose, outside any code fence:

```text
Areas: app, migrations
Lane: fleet
Owner: admin-console
```

3. **Pick the migration number from the ledger**, not from memory: the next free number in the whole folder on `main`, checked against open branches too.
4. **Run the checks above** and say in the PR what you ran.
5. **Do not delete anything** to get green. Do not skip or loosen a test. If a test is red and it is not yours, say so in the PR and leave it.
6. **Attach the evidence**: a URL a stranger can open, or a screenshot. A green log is not evidence.

### The traps, in one list

| Trap | What it looks like | What to do |
| --- | --- | --- |
| Jest vs Vitest `expect` (R45) | `Expect takes at most one argument`, and the assertion never ran | Root `__tests__/` is Vitest and accepts a message; `apps/*/__tests__/` is Jest and does not. Throw an `Error` instead |
| `git ls-files` quoting | A guard silently misses a non-ASCII path | Read the tracked tree with `-z`, split on NUL |
| A guard that checks nothing | The walk returns `[]` and the assertion passes | Assert the scan read something, or assert why empty is legitimate |
| A counter that only reads zero (R39) | A report says "0 duplicates skipped" because nothing can write that field | Every field in a counter block must be written somewhere |
| Migration numbers | Two files with one number sort arbitrarily and the second wins silently | One number, one file, from the ledger, checked against open branches |
| The build's heap | A sandbox build cannot allocate 6 GB | `build:low-memory`, or trust CI's turbo build |
| A filter as a paging exit (R33) | A read stops after 1,000 of 5,000 rows because a filtered page looked short | Page on the raw page size |
| Deploy looks green, nothing shipped | A skipped gate left the run green | The `outcome` job exists for this; read it, not the top line |
| A doc that describes a retired stack | `docs/secrets.md` says Firebase, `docs/GIT_WORKFLOW.md` says Vercel | `README.md`, `RULES.md`, `BRAIN.md`, `ARCHITECTURE.md` are the current ones |

### Where to look when something is wrong

| Symptom | First place |
| --- | --- |
| The site is up but shows nothing | `/api/health`, then `/api/inventory` and its `selection.rowsRead` |
| WhatsApp is silent | `/api/health` → `omnichannel.whatsapp`, then the gateway on the PC, then the tunnel |
| A scheduled job did not run | `automation_runs`, then the `public.workflows` row, then `cron-dispatch.ts` for the slot |
| A deploy did not ship | The `gate` and `outcome` jobs in `deploy-cloudflare.yml` |
| The map is blank | The KV `INVENTORY_SNAPSHOT` and `inventory-snapshot.yml` |
| Agents disagree about the system | `BRAIN.md`, and its stamp: if it is old, say so before acting |

---

## Appendix: what this document could not verify

Written down rather than left out, in the order it matters.

1. **Cloudflare, most of it.** I have no working Cloudflare API credential: both tokens in the vault return 401. So the Worker list, the deployed cron triggers, whether `sierra-whatsapp-workflow` is actually deployed, the R2 state, the Zero Trust Access policy and the account id (`22804b3...`, taken from `docs/PROJECT_HUB.md`) are **read from the repository, not from the account**. What I did verify live: the site is served by Cloudflare (`server: cloudflare`), and the Worker answers.
2. **Which Supabase project the deployed Worker points at.** The repo's `canonicalSupabaseRef` is `tyubilswpgmyjiaiyogh`, and `/api/health` reports a live database connection, which is consistent. I could not read the Worker's environment, so this is inference, not a direct read.
3. **Whether the old project is paused or merely egress-locked.** Storage returns 402 `exceed_egress_quota`; the REST gateway still answers 401. Both are consistent with "alive but serving nothing". I could not see the dashboard.
4. **Whether Zero Trust Access is in front of the admin host.** `README.md` says it is. From outside, the host answers with the app's own login (`307` to `/admin/login`), which is what you would see if Access were off, or if it were configured to allow all.
5. **Anything inside the database.** Row counts, table contents, whether the queue executor is on. No database credential was available to me; the numbers in this document come from `/api/health`, from rules that recorded measurements, and from task records that were themselves verified at the time.
6. **Who writes to the sheet, as observed.** I read the tabs and their row counts live. The direction of writes is from the repository's own documentation and code, not from watching the sheet.
7. **The 226 hotlinked images and the 24 blocked files.** Those counts come from a measurement recorded on 24 December. What I verified myself: the home page references `static.shared.propertyfinder.eg` eight times, and both Supabase projects answer at the gateway.
8. **Property Finder.** Whether listings are publishing today, and the state of the credit balance, are outside what I could reach.
9. **The second repository**, `sierra-estates-net/Sierra-Estates-1` (public, last pushed 16 December). It exists. What it is for, and whether anything deploys from it, is unknown to me.
10. **`agents/fleet.json`** was read from `main` over the API, not from a local checkout, so the seven agent ids are as of the file at that commit.

### Documents in this repository that are stale

Do not trust these without checking the code: `docs/secrets.md` (Firebase, Vercel, Secret Manager), `docs/GIT_WORKFLOW.md` (Vercel deploys on merge), `docs/LIVE_ENVIRONMENT_GATE.md` (5 October, Vercel crons), `docs/DATA_DICTIONARY.md` (29 September, before the canonical schema), `docs/PROJECT_HUB.md` (21 November, before the Supabase switch), and `HANDOVER_CHECKPOINT.md` (11 December, before the December consolidation). The current ones are `README.md`, `RULES.md`, `BRAIN.md`, `ARCHITECTURE.md`, `AGENTS.md`, `OWNERS.md`, `docs/RULES-ENFORCEMENT.md`, `docs/master-sheet-sync.md`, `docs/pc-job-runner.md` and `docs/queue-executor.md`.

### Where every fact in this document came from

Repository at `main`, commit `4d1073a3e` (24 December 2026): `README.md`, `RULES.md`, `AGENTS.md`, `OWNERS.md`, `BRAIN.md`, `ARCHITECTURE.md`, `docs/COMPANY.md`, `docs/roles.md`, `docs/REPO-MAP.md`, `docs/RULES-ENFORCEMENT.md`, `docs/master-sheet-sync.md`, `docs/pc-job-runner.md`, `docs/queue-executor.md`, `docs/LISTING_QUARANTINE_2026-12.md`, `docs/VERIFICATION_CAMPAIGN_RUNBOOK.md`, `.github/env-contract.json`, `.github/agents/roster.yml`, `agents/fleet.json`, `apps/sierra-estates-realty/wrangler.jsonc`, `ecosystem.config.cjs`, `package.json`.

Live, 24 December 2026: `https://sierra-estates.net/` and `/api/health`, `https://admin.sierra-estates.net/admin`, `https://tyubilswpgmyjiaiyogh.supabase.co/rest/v1/`, `https://[retired-supabase-ref].supabase.co/rest/v1/`, the `King Master` and `Old Archive` workbooks read through the Sheets API, and the GitHub API for the repository, its pull requests and its commits.

The operator's vault, entry list only, no values (used to describe what each credential is for; the entries are not named in this file).

