---
file: PROJECT.md
role: direction file — read this before anything else in the repository
project: Sierra Estates
business: one brokerage's own inventory in New Cairo and the Fifth Settlement, Egypt
surfaces:
  site: https://sierra-estates.net
  console: https://admin.sierra-estates.net
repo: afawzy886619888866-cloud/Sierra-Estates
runtime: one Cloudflare Worker named sierra-estates (Next.js through @opennextjs/cloudflare)
source_of_truth: Supabase Postgres, project ref tyubilswpgmyjiaiyogh
dead_supabase: [retired-supabase-ref]
mirrors: [Google Sheets "King Master", Property Finder, the public pages, the KV inventory snapshot]
unit_table: public.listings
unit_identity: dupe_check_hash (fingerprint), then code / unit_code / se_code
unit_owner_field: listings.owner_type
owner_test: apps/sierra-estates-realty/lib/inventory/party.ts
master_sheet: 1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY (tab Master_Inventory)
sheet_to_db_writer: scripts/inventory/sync-master-sheet.mjs, dispatched by .github/workflows/inventory-sync.yml
docs_precedence: [RULES.md, PROJECT.md, README.md, AGENTS.md, BRAIN.md, docs/OPERATIONS.md, docs/MASTER-BOOK.md]
brand: Sierra Estates ("BEST DECISIONS, AI-DRIVEN.")
updated: 2026-12-31
---

## The system, in facts

<!-- CANONICAL:START. These identities are stated here and nowhere else. Every other
     file an agent reads points at this block instead of restating it. If a fact below
     changes, it changes here first, in the same commit as the code that moves. -->

<<<<<<< HEAD
- **Repo:** `github.com/afawzy886619888866-cloud/Sierra-Estates` (branch `main`)
- **Brand:** Sierra Estates ONLY (`"THE BEST DECISIONS, AI-DRIVEN."`)
- **Site & Console:** `https://sierra-estates.net` (`www` redirects to apex) · **Console:** `https://admin.sierra-estates.net` (protected by Cloudflare Zero Trust Access)
- **Host:** Single Cloudflare Worker named `sierra-estates` (account `22804b3ba513993444a33357d7bca953`, zone `sierra-estates.net` / `e2263fa4159f29a08a8d589d08e9ce8e`), built with `@opennextjs/cloudflare`, deployed only by `.github/workflows/deploy-cloudflare.yml`. Vercel was removed on 2026-11-20 — zero Vercel references or deployments.
- **Database:** Supabase live project ref is ONLY `tyubilswpgmyjiaiyogh`
- **Closed database:** `gaxfqcietzoonlmatiot` is closed — strictly forbidden to write or point to it (its storage answers 402)
- **Migrations:** `supabase/migrations/`, applied ONLY via the `Deploy Supabase` GitHub Actions workflow (`.github/workflows/deploy-supabase.yml`). Manual SQL execution is strictly forbidden.
- **Master sheet:** `King Master` (`1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`), tab `Master_Inventory`, gid `1734301610`, 27 columns `A:AA` — sole sheet data source
- **The one sheet writer:** `scripts/inventory/sync-master-sheet.mjs`, dispatched by `.github/workflows/inventory-sync.yml`
- **WhatsApp transport:** OpenWA station on the owner's PC, port `2785`, reached via Cloudflare Tunnel — no other sending path
- **Scheduler:** the Worker's `/api/cron/*` routes; a GitHub workflow is the manual/dispatched door to the same job
=======
- **Repo:** `github.com/afawzy886619888866-cloud/Sierra-Estates` (`main`)
- **Site & hosting:** `https://sierra-estates.net` (`www` redirects to apex) and `https://admin.sierra-estates.net` (protected by Cloudflare Zero Trust Access) on Cloudflare via a single Worker named `sierra-estates` (account `22804b3ba513993444a33357d7bca953`, zone `sierra-estates.net` / `e2263fa4159f29a08a8d589d08e9ce8e`), built with `@opennextjs/cloudflare`, deployed only by `.github/workflows/deploy-cloudflare.yml`. Vercel was removed on 2026-11-20 — zero Vercel references or deployments.
- **Database:** Supabase live project ref is ONLY `tyubilswpgmyjiaiyogh`
- **Closed database:** `[retired-supabase-ref]` is closed — strictly forbidden to write or point to it (its storage answers 402)
- **Migrations:** `supabase/migrations/`, applied ONLY via the `Deploy Supabase` GitHub Actions workflow (`.github/workflows/deploy-supabase.yml`). Manual SQL execution is strictly forbidden.
- **Master sheet:** `King Master` (`1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`), tab `Master_Inventory` (gid `1734301610`), 34 columns `A:AH` — sole sheet data source
- **The one sheet writer:** `scripts/inventory/sync-master-sheet.mjs`, dispatched by `.github/workflows/inventory-sync.yml`
- **WhatsApp transport:** OpenWA station on the owner's PC, port `2785`, via Cloudflare Tunnel — no other sending path
- **Scheduler:** the Worker's `/api/cron/*` routes; GitHub Actions workflows are the manual door to the same jobs
<<<<<<< HEAD
<<<<<<< HEAD
- **Brand:** Sierra Estates ONLY (`"THE BEST DECISIONS, AI-DRIVEN."`)
>>>>>>> 6b0b76619699634f0da8862d4adba16b28779307
=======
=======
- **Public catalogue gate:** a row is on the public site only when it is `active`, `publish_status = 'PUBLISHABLE'`, and carries a real photo. All three, every time. The photo requirement is permanent (owner ruling, 2026-12-31): the units without a photo are never listed, named, counted or priced on the public surface, and the answer to a thin catalogue is more photos and paging, never a looser rule. `/properties` shows 139 photographed units, 24 to a page, with the page number in the URL.
>>>>>>> 176b4246fce8220113992bd8c17e9678a7663b77
- **Brand:** Sierra Estates ONLY (`"BEST DECISIONS, AI-DRIVEN."`)
>>>>>>> 5d1566aea795fd22005d55583e3e0d0c156d906c
- **Retired, not to be reintroduced:** Vercel (removed 2026-11-20), Firebase, AWS EC2, GCP schedulers

<!-- CANONICAL:END -->


# Sierra Estates — the direction file

**Read this first, then read the Brain, then start working.** This file says what
the project is, where each fact lives, and which rules are not negotiable. It is
not a status report: what is live and what is broken this week lives in `BRAIN.md`
(generated) and in `docs/` (dated). Everything here is meant to still be true next
month.

The two are a sequence, not a contest (settled 2026-12-31): this file is what the
project *is*, and it is stable; `BRAIN.md` is what is true *right now*, and it is
regenerated. Read this one to understand the system, then read the Brain in full
before your first edit, because the agent gate in `AGENTS.md` refuses an agent
that has not read it at this commit. Where this file and the Brain disagree about
a fact that changes weekly, the Brain is right and this file is stale - say so and
fix it here rather than working around it.

If this file and another file disagree, the order in the header (`docs_precedence`)
settles it. `RULES.md` wins over all of them, including this one.

## In one paragraph

Sierra Estates is a real-estate brokerage in New Cairo and the Fifth Settlement in
Egypt. It runs one system with three faces: a public website where people browse
resale and rental units, compare prices per square metre and ask for what they
want; an internal console where the team keeps the inventory, works leads, follows
up with owners and brokers and tracks commissions; and a set of automations that
collect units from owners and brokers over WhatsApp, Telegram and web forms, clean
them, deduplicate them, and publish them to the site and to Property Finder. One
unit is described once. Supabase is the system of record. Everything else is a
view of it.

## خلاصة بالعربي

**المشروع:** سييرا إستيتس، مكتب وساطة عقارية في القاهرة الجديدة والتجمع الخامس. ليه
تلات وشوش: موقع عام للناس، كونسول داخلي للفريق، وأتمتة بتجمع الوحدات من الملاك
والبروكرز على واتساب وتلجرام والفورم وتنشرها على الموقع و Property Finder.

**الحقيقة فين:** قاعدة بيانات Supabase هي المصدر الوحيد. الشيت والموقع و Property
Finder كلهم مرايا بتقرأ منها. الشيت له استثناء واحد: صفوف الماستر بتدخل الداتابيز
كل يوم، فهو مدخل ومرآة في نفس الوقت.

**الوحدة:** تتعرف بالبصمة (`dupe_check_hash`)، وكودها بيتولد مرة واحدة ومش بيتغير.
المصدر (مالك ولا بروكر) بيتحدد بقاعدة واحدة في `lib/inventory/party.ts`، والشيت
بيكتبها في `listings.owner_type` كل يوم.

**مشروعين Supabase وواحد بس شغّال:** الشغّال `tyubilswpgmyjiaiyogh`، والميت
`[retired-supabase-ref]`. الاسم في الداشبورد مغلوط، امشي بالـref مش بالاسم.

**القواعد اللي مش بتتفاوض:** مفيش رقم تليفون على الموقع العام، مفيش رقم مخترع، مفيش
حذف، مفيش push على `main`، وكل كتابة على البرودكشن بموافقة صريحة.

## 1. The business

A brokerage, not a portal. Nobody off the street posts to it: the inventory is the
office's own book of units it has the right to sell or let. The strategy in the repo
(`docs/COMPANY.md`, `docs/sierra-strategy.md`) says the depth in the Fifth Settlement
is the product and spreading out loses it.

The money comes from closing deals on that book, so the inventory is the asset and
the phone call to the owner is the work. Everything technical here exists to make
one of those two cheaper: a unit that is described correctly once, and an owner who
can be reached with the right question.

## 2. The three faces

| Face | Who uses it | Where it lives | How it gets data |
| --- | --- | --- | --- |
| Public site | Visitors | `apps/sierra-estates-realty/app/(site)/` and `components/site/`; `sierra-estates.net` | Public API routes only: `/api/listings`, `/api/inventory`, `/api/compounds`, `/api/geo`, `/api/pages`. No database credential in the tree. |
| Admin console | Staff | `app/admin/` and 126 routes under `app/api/admin/`; `admin.sierra-estates.net`, behind Cloudflare Access | Server-side, with the service role. `/admin/system-map` is the page-by-page map. |
| Automations | Nobody, until they fail | `workflows/` (26 numbered folders, with 02 and 03 each used twice, plus `runner.js`), `.github/workflows/`, and the operator PC | They read and write the same database. Outbound messages go through `whatsapp_queue` and wait for approval. |

The website and the console are **one** Worker. `next.config.ts` rewrites by
hostname: the apex is the public site, `www` redirects to it, and the `admin` host is
rewritten to `/admin`.

Everything that talks to a real person on WhatsApp runs on the operator PC, not on
the edge: the OpenWA gateway (`apps/agents/whatsapp-multi-session`, PM2), the
workflow runner (`workflows/runner.js`), the admin bridge and the Python services
(`sierra_webhook.py`, `sierra_master.py`). A message to an owner is a side effect
with a human on the other end, so it runs where it can be watched and stopped.

## 3. Where the truth is

**Supabase Postgres is the system of record.** One unit is one row in
`public.listings`. Its identity is the fingerprint `dupe_check_hash`; the unit code
is minted once and never re-minted, so the same flat seen twice on two channels
becomes one row.

| Thing | Source of truth | Mirror, never the source |
| --- | --- | --- |
| A unit | `public.listings` | the sheet, `/api/listings`, Property Finder, the KV snapshot |
| A lead or a client request | `leads`, `inquiries`, `client_requests` | the sheet's request tabs, the console's export |
| An outbound message | `whatsapp_queue` | nothing — the queue is the record |
| An owner reply | `owner_inbound_events` | `listings`, once it correlates to a unit |
| A photo | the Storage object, with the URL on the listing | the CDN the URL happens to point at |

Two exceptions you have to hold in your head:

1. **The master sheet is an input as well as a mirror.** `Master_Inventory` rows are
   ingested into `listings` every night, so a change made only in the sheet is real
   the next morning and a change made only in the console is overwritten. The sheet
   is where the team works; the database is what the site serves.
2. **Photos are still partly other people's infrastructure.** Some listing images
   point at a competitor's CDN or at the retired Supabase project. The rule is that
   the URL on the row is the address, not a promise that the bytes are ours. The
   migration to our own storage is in progress; do not add a new external hotlink.

`public.real_available_units` is a **view**, not a table. `units` is not a table
either; when someone says "units" they mean `listings`.

## 4. Owner or broker: one rule, one place

The classification is **text**, case-insensitive, over the party-bearing fields:
anything that says owner, owners, owner's, مالك, المالك or المالكين counts as an
owner; a broker test runs only after the owner test fails. Owner wins when both
match. The code is `apps/sierra-estates-realty/lib/inventory/party.ts`, and it is
deliberately shared by the public inventory producer and the admin units studio so
the two can never disagree.

Where the fact enters the database:

- The sheet's `Advertiser Type` column is mapped by
  `scripts/inventory/sync-master-sheet.mjs` to `listings.owner_type`:
  `'broker'` when the cell says broker or وسيط, **`'owner'` otherwise**. A blank cell
  therefore becomes an owner unit. Never leave that column empty by accident.
- WhatsApp and harvested sources set it on their own paths: `owner_type`, plus
  `source_channel` values such as `whatsapp_owner` and `whatsapp_broker`.
- The site's segment bar reads `source_channel` through the same rule, so a row
  whose channel says nothing useful lands in "unknown", not in "owner".

Consequence worth knowing: `listings.owner_type` is only as good as the sheet's
`Advertiser Type`, because that column is the only place a person records the
answer for most units.

## 5. How a unit gets from a sheet row to a published page

1. **A row arrives.** Staff edit `Master_Inventory` in the sheet named King Master,
   or a broker posts in a WhatsApp group, or an owner answers an outreach message,
   or a visitor fills the easy-listing form, or Property Finder syncs.
2. **The sheet path.** `.github/workflows/inventory-sync.yml` runs
   `scripts/inventory/sync-master-sheet.mjs` (the Cloudflare cron router dispatches
   that workflow at 03:20 UTC; the GitHub `schedule:` line is commented out on
   purpose, so a missing fire is visible rather than late). It reads `Master_Inventory!A:AA`,
   resolves columns by **exact header name only** and fails closed if a required
   header is missing or duplicated. There is no positional fallback, on purpose: the
   old one read the price column as the owner phone.
3. **The message paths.** A WhatsApp message reaches
   `POST /api/ingest/whatsapp`; a group export goes to
   `POST /api/ingest/whatsapp-group-chat`; Telegram to
   `POST /api/webhooks/telegram`; a website form to `/api/inquiries` or
   `/api/easy-listing`; an owner reply to `POST /api/webhooks/whatsapp`, which hands
   it to `OwnerListingIntakeService`.
4. **Classification before any write.** `ChatListingRouter.isClientRequest` decides
   whether the message is a request (goes to `client_requests`, stops) or a listing
   (goes on). The owner-reply path writes `owner_inbound_events` first and then
   correlates by explicit code, then quoted message, then a single unambiguous open
   intake. Two candidates become `AMBIGUOUS_REPLY` and go to a person. It never
   guesses.
5. **One number, one shape.** Every phone passes `normalizeEgyptianPhone` into one
   E.164 string. That is what lets an owner's WhatsApp message and a website form
   meet in the same record later.
6. **The canonical write.** `buildCanonicalPayloadFromParsed` maps the message to
   the canonical shape and `upsertCanonicalListing` writes it. Identity is
   `dupe_check_hash`. The raw message is kept in `broker_listings` as staging; an
   incomplete row stays there for a human instead of entering inventory.
7. **Publishing.** The public site reads publishable rows through the public views
   (`/api/listings`, `/api/inventory`); the console reads everything through
   `/api/admin/*`. `publish_to_client = false` is a person's decision that a row
   must not be shown to a client; the public listings route filters on it, and a
   NULL there means public.
8. **The mirrors.** Google Sheets, Telegram alerts and the Property Finder push read
   from the database afterwards. A mirror failure is reported and never rolls back
   the canonical write.
9. **Outbound.** Anything that needs a reply is queued in `whatsapp_queue`,
   approved, then drained by the gateway. `opt_out` is checked first, every time.

## 6. What is live, and what is dead

| System | State |
| --- | --- |
| Cloudflare Worker `sierra-estates` (site + console) | Live. Deployed by `deploy-cloudflare.yml` when `main`'s head is green. |
| Supabase `tyubilswpgmyjiaiyogh` | Live. Postgres, Auth, Storage, pgvector. |
| Supabase `[retired-supabase-ref]` | **Dead.** Storage returns 402 `exceed_egress_quota`. Do not point anything new at it. |
| Admin console behind Cloudflare Access | Live. Its own login gates every route. |
| OpenWA WhatsApp gateway (operator PC) | Live when the PC and its tunnel are up. When it is down, `/api/health` says `omnichannel degraded` and nothing goes out. |
| Property Finder | Live both ways: listings out, leads in. Metered in credits. |
| Google Sheets mirror | Live, and also an input (section 3). |
| `deploy/` | The old static site. **Not** the production path. |
| Cloudflare R2 | **Does not exist yet.** No binding, no bucket. Enabling it is the owner's step. |
| Vercel, Firebase, GCP schedulers | Retired. Any document that describes them is stale; `docs/secrets.md` and `docs/GIT_WORKFLOW.md` are two of those. |

**The dashboard lies about names.** In the Supabase dashboard the live project is
labelled `sierra-estates-backup` and the dead one is labelled `Sierra-Estates`. Go by
the ref, never the name. Acting on the label is how the wrong database gets edited.

## 7. The rules that must not be broken

1. **Nothing is deleted.** Not a file, a route, a migration, a table, a column, a
   row, a screen, a script. Something unwanted is emptied of behaviour, labelled
   retired, or moved to `docs/archive/`. Migrations are append-only.
2. **No production write without the owner's explicit yes**, relayed by the main
   agent, per action. Production means the live database, the deployed Worker, the
   WhatsApp lines, Property Finder, and any sheet or mailbox a client can see.
   Preparing and staging is always allowed; committing and sending is not.
3. **Branch, never `main`.** `main` deploys itself when CI is green, so a push to
   `main` is a production write. A clean pull request whose checks are all green
   merges itself (`auto-merge.yml`, RULES.md R49) and that is the normal path. What is
   forbidden is a manual merge to `main` outside a pull request, and a force-push.
4. **Supabase is the source of truth.** A failed write reports failure. Nothing
   fakes success and nothing mints a local id.
5. **Nothing is invented.** An unreachable source returns an empty set. A missing
   field stays null. A page with too little data says so.
6. **No phone number on a public surface, ever.** The public tree may not mention an
   owner or broker phone column; `__tests__/data-paths.test.ts` fails if it does.
7. **One owner per path.** `.github/agents/roster.yml` says who may commit where.
   Every pull request states its `Areas:`, `Lane:` and, for the fleet, `Owner:`.
8. **The dead project stays dead.** Nothing reads from or writes to
   `[retired-supabase-ref]`. It is retired, not a backup.
9. **One host, one database, one sheet.** No second hosting provider, no second
   Worker, no second Supabase project, no second master sheet or tab. A sheet with the
   same name is still the wrong sheet.
10. **Schema has one home.** DDL lives in `supabase/migrations/` and is applied only by
    `.github/workflows/deploy-supabase.yml`. No route, script or dashboard edit changes
    schema. The guard is `scripts/guards/r51-write-home.mjs`.
11. **A key is never written down.** No project ref, sheet id, token or key in code,
    in a document or in a message. The names are in `.github/env-contract.json`; the
    values live in GitHub, Cloudflare and the owner's vault.

`RULES.md` holds the full list, each rule next to the failure that earned it and the
check that enforces it. Read it before your first commit, not after your first
revert.

## 8. How a change reaches production

- **Code:** branch, pull request, `ci.yml` green, merge to `main`, then
  `deploy-cloudflare.yml` deploys the head SHA. A merge that touches only `docs/**`
  or `*.md` does not run CI and does not deploy.
- **Schema:** `supabase/migrations/`, one numbered file `YYYYMMDD_NNN_slug.sql`, the
  next free number **in the whole folder on `main`**. A push to `main` that touches
  `supabase/**` applies it: `deploy-supabase.yml` runs the chain, and a manual
  dispatch is the re-run, not the only way in. A migration that never applied is a
  migration that does not exist — read `schema_migrations` in the live database, not
  the run's green tick.
- **The sheet's structure:** `Master_Inventory`'s header contract is code
  (`apps/sierra-estates-realty/lib/services/master-sheet-schema.ts`). Renaming a column there breaks the sync
  on purpose, loudly, before anything is written.
- **The operator PC:** nothing here deploys to it. The PM2 daemons are restarted by
  hand and the Windows launchers at the root are what its start-up tasks call.

## 9. What to read next, and which file wins

| Need | File |
| --- | --- |
| The rules, and why each exists | `RULES.md` |
| How to work here: lanes, standards, backend | `AGENTS.md` |
| The brief, with a data-path table and the deploy pipeline | `README.md` |
| The generated map of what is live, broken and owned | `BRAIN.md` |
| The long version: every system, credential location, decision | `docs/MASTER-BOOK.md` |
| Folder by folder | `docs/REPO-MAP.md` |
| Who has claimed what right now | `OWNERS.md` |
| The business in Arabic, sourced section by section | `docs/COMPANY.md` |
| Every environment variable name | `.env.example` |

## 10. What this file deliberately leaves out

- **No credential, token, key or value.** Not here, not in a commit, not in a
  message. Names live in `.env.example`; the values live in GitHub Actions secrets,
  Cloudflare Worker secrets and the owner's vault.
- **No counts.** Inventory size, owner-unit counts and queue depths change daily.
  Ask the database, or read the number the query prints, rather than a number
  written here that was true on a Tuesday.
- **No status.** What is on fire this week belongs in `BRAIN.md` and in `docs/`, so
  that this file never has to be true only for a day.
