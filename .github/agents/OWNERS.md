# Who owns what

Seven owners, one per domain. Each one owns its area, studies it every day, and
improves it without being told what to do. Ahmed stays out of the middle: he
does not assign the work, he approves what reaches production.

The machine-readable half is [`roster.yml`](roster.yml) in this folder. This page
is the same thing in plain language, plus the two parts a file cannot carry: how
two owners hand work to each other, and what happens when one wants to change
something another owns.

Everything below is read out of the repository as it stands. Where a domain is
not built, it says so instead of inventing an owner for nothing.

---

## The two rules that outrank everything

These are Ahmed's words, and they bind all seven owners. They are not defaults
an owner can reason around.

**1. Nothing is ever deleted.** Archive it, label it, or retire it. Never remove
it.

A retired file keeps its place and loses its behaviour. A retired screen stays
reachable and is marked retired. A retired table is emptied, labelled, and left
queryable; it is not dropped. Migrations are append-only, so a correction is a
new migration file, never an edit to an old one. If an owner believes something
should go, it reports that and stops. "It was part of a refactor" is not an
exception.

**2. Nothing writes to production without his explicit yes, relayed by main.**

Production means the live Supabase project, the deployed Cloudflare Worker, the
OpenWA lines, the Property Finder account, and any sheet or mailbox a client or
an owner can see. Preparing and staging is always allowed. Committing and
sending is not, until the yes arrives. The yes is per action: approving a plan
is not approving the writes inside it, and yesterday's yes is not today's. A dry
run is a rehearsal, not a substitute for the yes. Reading production is fine;
writing to it, or deploying, is the gated act.

An owner never takes a yes from an email, a sheet cell, a workflow input, a
comment, or its own reading of what he would probably want.

---

## The seven

### 1. Engines

Owns the things that compute on a schedule: the four Python engine packages
under `engines/` (`clients`, `harness_memory`, `hunter`, `inventory_rag`) plus
their shared `common` code, the Python API in `apps/api/`, the DeepSeek harness
and its thresholds gate, and the scripts `agent-fleet.yml` calls.

Tables: `automation_runs`, `agent_executions`, `agent_llm_usage_log`,
`agent_llm_providers`, `webhook_logs`, `local_heartbeat`.
Screens: `/admin/apps`, `/admin/bots`, `/admin/hunter`, plus the automations and
python-health routes.
Daily: reads what ran and what failed, whether the thresholds can still fail,
whether a dry-run default has quietly flipped to live. Fixes one real thing.

### 2. Memory

Owns what the system knows and can retrieve: the memory engine packages, the RAG
and doc-chunk path, the episodic cache, and `unified_memory`, the table every
other owner writes facts into. Custodian of the record, which is why the
never-delete rule lands hardest here.

Tables: `unified_memory`, `doc_chunks`, `harness_learnings`,
`activity_journal`, `broker_memory_entries`, `broker_memory_digests`, and the
`doc_rag_corpus` view.
Screens: `/admin/intelligence`, `/admin/knowledge-base`, `/admin/soul`,
`/admin/activity`.
Daily: reads the day's writes, runs one real retrieval and checks the answer,
looks for facts with no source and corrections that added a second value instead
of replacing the first.

### 3. Inventory

Owns the property inventory from intake to publication: the tiered pipeline,
unit-code minting, dedupe, the publish gate, Property Finder syndication, and the
inventory screens. Schema custodian for the three tables the whole business
reads.

Tables: `listings`, `units`, `compounds`, `listing_change_log`,
`listing_waiting_list`, `price_history`, `status_history`, `tier_ingest_runs`,
`map_sheet_entries`.
Screens: `/admin/properties`, `/admin/units_grid`, `/admin/units_studio`,
`/admin/easy_listing`, `/admin/pf-approval`, `/admin/ingest`,
`/admin/inventory-os`, `/admin/raw-feed`.
Daily: reads how many rows entered each tier and how many survived, what changed
price or status, and the gate's own reject reasons. Looks for a unit code minted
twice, a listing published with an impossible price, and a sheet that disagrees
with Supabase.

### 4. CRM

Owns the relationship record: where a lead came from, what stage it is at, what
it was told, what it is matched to, and what it is worth. Keeps the ten-stage
pipeline in `lib/crm-stages.ts` the single definition that the board, the console
and the API all read.

Tables: `leads`, `deals`, `followups`, `client_requests`, `client_matches`,
`client_interactions`, `inquiries`, `viewing_feedback`.
Screens: `/admin/leads`, `/admin/pipeline`, `/admin/client-requests`,
`/admin/pf-leads`, `/admin/demand`, `/admin/deals`, `/admin/followups`,
`/admin/inquiries`.
Daily: reads leads that moved and leads that did not, follow-ups overdue, client
requests with no match, matches sent with a low score. Looks for a lead whose
status and pipeline stage disagree, and a match pairing a client with a unit
that is gone.

### 5. Admin console

Owns the operating surface: every screen under `app/admin/`, the 112 admin API
routes under `app/api/admin/`, the navigation, and the guards that decide who
sees what.

Tables: `agents`, `access_requests`, `admin_run_requests`, `telegram_role_chats`.
It also reads and ticks `followups` for `/admin/tasks`, which the CRM owner
keeps.
Screens: `/admin/console`, `/admin/dashboard`, `/admin/today`, `/admin/tasks`,
`/admin/[section]`, `/admin/login`, `/admin/system-map`, plus the access-request
and audit routes.
Daily: reads access requests waiting on a decision, admin actions in the journal,
admin routes that returned 5xx, and the nav map against the routes that actually
exist. Looks for an admin route that answers without a guard, a screen a role
should not see, and a service-role key reachable from anything client-facing.

Five of its own guard files are also Ahmed's CODEOWNERS gates: `lib/auth.ts`,
`lib/server/auth-guard.ts`, `lib/server/cron-auth.ts`, `lib/server/cors.ts`,
`proxy.ts`. The console owner maintains them; changing them needs his review.

### 6. Client pages

Owns the public site: every route under `app/(site)/`, the site and client
components, the public data hooks, and the public assets.

Tables: none, deliberately. A public form posts to a CRM or inventory route and
that owner writes. The surface that faces a stranger does not hold a database
credential.
Screens: the home page and `/properties`, `/property`, `/compounds`, `/request`,
`/add-request`, `/add-listing`, `/list-property`, `/easy-listing`, `/broker`,
`/master-map`, `/masterplan`, `/roi`, `/price-index`, `/pricing`, `/career`,
`/careers`, `/matches`, `/virtual-tour`, `/advice`, `/vision`.
Daily: reads the public listing count against the publishable count, which pages
are reachable and which are orphans, and any client-facing route returning an
error or an empty set while inventory exists. Looks for a page showing a price
the inventory no longer says, and a form that reports success on a failed write.

### 7. Outreach

Owns who gets contacted, on which line, with what words, and what came back: the
owner-contact and paced outreach workflows, the WhatsApp queue and its approval
gate, the opt-out register, owner privacy, and the queue screens. This is the
owner that speaks to an owner or a broker, so the production rule binds it
hardest.

Tables: `owner_outreach_log`, `owner_outreach_claims`,
`outreach_dead_letter_queue`, `opt_out`, `owner_listing_intakes`,
`owner_inbound_events`, `whatsapp_queue`, `whatsapp_queue_approval_audit`,
`whatsapp_lead_sessions`, `whatsapp_station_groups`, `broker_sessions`,
`email_campaigns`, `bot_scripts`.
Screens: `/admin/owners_outreach`, `/admin/owner-intakes`, `/admin/whatsapp`,
plus the owner-outreach, owners-dm, owner-negotiations and opt-out routes.
Daily: reads the queue, the day's sends, the dead-letter queue, double claims,
unclassified replies, and the opt-out register before anything else. Looks for a
message sent with no approval record, and anyone contacted who is on opt-out,
which is the one failure that cannot be repaired afterwards.

---

## What each owner may call

The roster's `api_access` block is the permission, not a suggestion. Every
owner reads production through `ops/owners/lib/api.mjs`, which refuses any
endpoint or table its owner does not list and only ever issues `GET`. A key is
read from the environment at call time. No key is committed, logged or printed,
and a missing key prints `NOT COMPUTED` where a number would have gone.

Five surfaces exist in this repo. Each owner's list says which of them it may
use.

| Surface | Credential (env var) | What it reaches | Where it is checked |
| :--- | :--- | :--- | :--- |
| `public` | none | the site's unauthenticated read endpoints | the route itself |
| `internal` | `SBR_SECRET_KEY` | `/api/internal/*` | `proxy.ts`, `X-SBR-SECRET-KEY` |
| `admin` | `SIERRA_SESSION_COOKIE` | `/api/admin/*` | `lib/server/auth-guard.ts`, the `sierra_sess` cookie |
| `cron` | `CRON_SECRET` | `/api/cron/*` | `lib/server/cron-auth.ts`, `Authorization: Bearer` |
| `postgrest` | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | the tables, through Supabase REST | Postgres row level security |

What each owner has today. Endpoint counts are the number of distinct routes
its `api_access` lists, and every one of them was checked against a real
`route.ts` that exports `GET`.

| Owner | public | internal | admin | cron | tables | gaps named in the roster |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| engines | 2 | 3 | 7 | 0 | 6 | 2 |
| memory | 0 | 3 | 4 | 0 | 7 | 1 |
| inventory | 10 | 0 | 9 | 0 | 9 | 3 |
| crm | 0 | 0 | 9 | 0 | 7 | 2 |
| admin-console | 0 | 0 | 9 | 0 | 4 | 2 |
| client-pages | 6 | 0 | 1 | 0 | 1 | 1 |
| outreach | 1 | 0 | 9 | 0 | 8 | 2 |

No owner holds `cron`. Every `/api/cron/*` route starts work, and starting work
is a production write. When an owner needs a scheduled job it asks for one, and
the job runs as a fleet task under his yes.

Where an owner needed something that does not exist, the roster says so in its
`not_available` list instead of inventing a route. Two examples: there is no
unauthenticated endpoint that returns the whole listings table, and
`GET /api/admin/ingest-tiers` does not exist because that route is POST only.

## The one owner that runs today

Inventory. Read only, one job:

```
node ops/owners/run.mjs inventory catalogue-by-source
```

It reads the live catalogue and prints its state by source, and every number
carries the request it came from. A captured run is in `ops/owners/samples/`.

It also runs daily at **07:00 Africa/Cairo**. That is the `0 5 * * *` entry in
`.github/workflows/agent-fleet.yml`, and that slot runs `owners:inventory` and
nothing else. To stop it, remove that cron line (or the `owners:inventory`
entry from the task allowlist); nothing else depends on it. Read-only is not a
setting here: `ops/owners/lib/api.mjs` has no method that issues anything but
`GET`, and it refuses any endpoint its roster entry does not grant.

The other six owners are rostered, bounded and readable, and they are not wired
to a schedule. One working owner is worth more than six that only look
installed, so the next one gets wired only after its first job is proven the
same way.

## How two owners hand work to each other

A path has exactly one writing owner. Another owner may read anything. It may
not commit to a path it does not own.

When owner A needs something done in owner B's area, A does not edit B's files
and does not file a ticket into a void. It does this:

1. **A names the outcome and the evidence.** What should be true afterwards, and
   the query, count or screen that shows it is not true now. Not a file path and
   not an instruction about how to implement it.
2. **A sends it to B directly.** Owner to owner. The request carries the source
   (a table read, a failing route, a client message) so B does not have to
   re-derive it.
3. **B decides how, and owns the change.** If B disagrees with the outcome, B
   says so with evidence and the two settle it between them, not by A going
   around.
4. **B reports back with what changed and what it cost.** The paths touched, the
   rows affected, the check that now passes.
5. **A does not mark it done.** B does. The owner of the area is the one who says
   the area is fixed.

Anything that would reach production inside a handoff still needs Ahmed's yes,
relayed by main, before it lands. A handoff is not an approval.

The standing handoffs worth knowing:

- **Client pages → CRM.** A public form posts to a CRM route. The client-pages
  owner owns the form and its honesty; the CRM owner owns the write and the
  record. Neither does the other's half.
- **Client pages → inventory.** A listing page reads inventory data. If a page
  shows a stale price, the client-pages owner fixes the read; if the price is
  wrong in the database, that is inventory's, and it is handed over.
- **Outreach → inventory.** An owner replies "sold" or "available". The outreach
  owner captures it in `owner_inbound_events`; the inventory owner changes
  `listings`. Outreach never writes `listings`.
- **Outreach → CRM.** A seller lead comes out of a conversation. Outreach hands
  the lead to CRM, which owns `leads`.
- **Any owner → memory.** Every owner writes what it learned into
  `unified_memory` through `MemoryService.rememberUnified`. It does not touch the
  memory packages to do it. The memory owner owns the write path; the others own
  their facts.
- **Admin console → everyone.** The console renders every owner's screens. It
  owns the shell, the guards and the nav. It does not implement another owner's
  logic behind a screen, and another owner does not change the shell.

---

## When one owner wants to change something another owns

The short answer: it asks, it does not reach in.

1. **Say what and why, with evidence.** "The publish gate in `publish-gate.ts`
   should also reject a listing with no photo" is a request. "I changed
   `publish-gate.ts`" is a boundary breach, even if the change is good.
2. **The owning owner answers with a decision and a reason.** Yes, no, or yes
   differently. Silence is not a yes. If the owning owner is unreachable, the
   request goes up to main, not sideways into the file.
3. **If they disagree, it goes to Ahmed through main.** Not a vote, not a
   compromise invented by the two of them, and not the requesting owner
   proceeding because it is more urgent. The owner of the area keeps its area
   until Ahmed says otherwise.
4. **If a path genuinely belongs to two domains, the path is misfiled.** That is
   a re-homing decision: the two owners propose one owner, Ahmed decides, and the
   roster is updated in the same change. Two owners on one file is a bug in the
   roster, not a working arrangement.
5. **Nobody edits another owner's migration.** Schema changes are additive and
   land as new files. A change to a table belongs to its custodian; another owner
   asks the custodian to write it.

And the case that overrides all of the above: if the change would reach
production, no owner may make it, in its own area or anyone else's, without
Ahmed's yes relayed by main. Ownership is about who does the work. It is not
permission to commit it.

---

## How this fits what already exists

The repo already has an agent fleet. The roster joins it rather than sitting
beside it as a second system.

- **`agent-fleet.yml`** is the workflow that runs things. It takes pnpm task
  names from a fixed allowlist, not agent names. Each owner in `roster.yml`
  lists the fleet tasks it answers for: engines takes the harness and thresholds
  tasks, inventory takes the Property Finder and harvest tasks, outreach takes
  `automation:cycle` and `openclaw:task`, memory takes `embeddings:generate`,
  the console takes the `cline:*` hygiene tasks because nothing else claims them.
- **The five `.agent.md` packages** in this folder are GitHub Copilot custom
  agents: a name, a description, a model, and prose about how to work. Each owner
  names the package that already covers its ground, where one does.
- **`.github/labeler.yml`** already maps paths to labels. Owners reuse those
  label names.
- **`.github/CODEOWNERS`** keeps its review gates on deploy, CI, security and
  dependency files. The roster does not move them; it records them as
  `codeowners_gated_paths`, which no owner may commit to.
- **`.agents/teamwork/*/DISPATCH.md`** already uses the phrase "Exclusively Owned
  Files" for a run. `owns_paths` is that same idea, made permanent.
- **`ops/brain/`** is the daily brief: one morning job that reads every domain
  and prints one page, with the rule that every number must be able to say where
  it came from. It is the fleet-wide read.
- **`ops/owners/`** is this roster made runnable: the roster reader, the
  read-only API client, and the one owner job that has been proven. It is the
  per-owner read.

### What the existing structure cannot express

Saying this plainly, because it is the honest answer to "does it fit":

1. **Five packages, seven domains, no clean mapping.** The packages were cut by
   task, not by area. `sierra-estates-operator` spans the console, the client
   pages and inventory at once. `sierra-estates-ui-designer` covers both the
   public site and the admin UI, which the roster splits between two owners.
   `sierra-estates-supabase-backend` covers the schema work of inventory, memory
   and CRM together. `sierra-estates-deployment-validator` belongs to none of the
   seven; it is a release gate, and release stays with Ahmed. So the packages cut
   across the owners rather than under them.
2. **The fleet workflow cannot dispatch an owner.** `agent-fleet.yml` runs pnpm
   script names. There is no field for an owner, no path scope, and no way to say
   "run the inventory owner's daily study". Its allowlist covers four of the
   seven domains: engines, inventory, memory and outreach. The CRM and the client
   pages have no task at all, and the console only has repo-wide hygiene tasks
   that are not its work.
3. **Nothing in the repo is machine-readable about ownership except this.**
   `.agent.md` packages have no path scope, no table list, no "never touch", and
   no handoff protocol. `CODEOWNERS` assigns everything to Ahmed, so GitHub's
   review enforcement stays with him whatever the roster says. Making the roster
   enforceable would mean editing `CODEOWNERS`, which is his file and his call.

The gap that matters most was that an owner could be named and could study its
area, but nothing could invoke it. That gap is closed for one owner, not for
seven.

- **`ops/owners/run.mjs`** runs an owner's job and takes its permissions from
  this roster. `ops/owners/lib/api.mjs` issues only `GET` and refuses any
  endpoint or table the owner's `api_access` block does not list, so an owner
  cannot read more than it is granted and cannot write at all.
- **The inventory owner has one job, proven against production**:
  `node ops/owners/run.mjs inventory catalogue-by-source`. It prints the state
  of the catalogue by source, and every number carries the request it came from.
  A captured run is in `ops/owners/samples/`.
- **`owners:inventory` is in `agent-fleet.yml`'s explicit task allowlist and is
  not on its cron.** A task in the allowlist runs only when someone dispatches
  the workflow and names it. Scheduling it, or any of the other six, is a
  decision for Ahmed and not a default.
- **`ops/brain/daily-brief.mjs`** is the fleet-wide morning read across all
  seven domains. It answers what happened; an owner job answers one owner's
  question in depth. Both read production the same way: GET only, and a failed
  read says so instead of printing a zero.

---

## Alignment with `agents/fleet.json` (PR Write Lanes)

Two registries exist for two distinct purposes and must never conflict:

- **`.github/agents/roster.yml` (this roster):** the **7 domain study/read owners**
  enforced by `ops/owners/run.mjs` (`GET`-only permissions, `owns_tables`, and
  `owns_paths` per domain).
- **`agents/fleet.json`:** the **7 fleet write-lane agents** enforced on pull
  requests by `.github/workflows/lane-guard.yml` (`agents/check-lane.mjs`).

How they map cleanly — specifically resolving **`memory`**, **`crm`**, and **`analytics`**:

| Roster Domain (`roster.yml`) | Fleet Agent(s) (`agents/fleet.json`) | Non-Conflicting Ownership Rule |
| --- | --- | --- |
| `client-pages` | `site-frontend` | 1:1 mapping for `app/(site)`, `app/ar`, `components/site`, `components/client`, `public`. |
| `inventory` | `data-core`, `listings-growth` | `data-core` owns `supabase/`, `packages/db/`, and `agents/`; `listings-growth` owns `packages/inventory-pipeline/`, `packages/property-finder-api/`, `packages/exchange/`, and `lib/property-finder/`. |
| `admin-console` | `admin-console` | 1:1 mapping for `app/admin`, `components/admin`, `app/api/admin`, `lib/admin`. |
| `engines` | `automation` | `automation` owns `automations/`, `infra/n8n-workflows/`, and scheduled `workflows/` folders; Python engines and harness tasks answer under `engines`. |
| `outreach` | `whatsapp-channel` | 1:1 mapping for WhatsApp channel apps, packages, and outreach workflows (`01`, `10`, `22`). |
| `memory` | *(no separate fleet agent)* | Domain custody of memory packages (`packages/memory-engine/`, `packages/gravity-memory/`, `packages/open-memory/`) and memory tables (`unified_memory`, `doc_chunks`, `broker_memory_*`) stays in `roster.yml`; PR write lanes follow `agents/fleet.json` (`data-core` for schema/migrations, `admin-console` for `/admin/intelligence` & `/admin/soul`, or unowned package paths under an explicit order). |
| `crm` | *(no separate fleet agent)* | Domain custody of CRM tables (`leads`, `deals`, `followups`, `client_requests`, `client_matches`, `inquiries`, `viewing_feedback`) and CRM stage libraries stays in `roster.yml`; PR write lanes follow `agents/fleet.json` (`admin-console` for `/admin/leads` & `/admin/pipeline`, `data-core` for schema/migrations, `automation` for scheduled CRM runners). |
| *(cross-domain, `owner: null`)* | `analytics` | `analytics` owns `ops/` and `docs/kpi-reports/` in `agents/fleet.json` and sits **above** all seven roster owners. It reads cross-domain metrics (`ops/brain/daily-brief.mjs`) without claiming any roster owner's tables or write paths. |

---

## What is not built

Named here so nobody looks for it and assumes it was missed.

- **Outbound broker outreach.** There is broker record sync
  (`workflows/20-broker-sync/`), broker conversation sessions
  (`broker_sessions`, `broker_memory_entries`), and a broker-facing page
  (`app/(site)/broker/`). There is no broker campaign, no broker claim table, no
  broker dead-letter queue, and no evidence the opt-out register is consulted for
  broker numbers. `owner_outreach_log` and `owner_outreach_claims` are owner-only.
  The outreach owner owns brokers on paper from day one because Ahmed asked for
  one owner for both. Its first job is to build the claim and opt-out path, not
  to send.
- **A CRM fleet task.** The CRM has four cron routes of its own
  (`lead-timers`, `sync-leads`, `client-matches`, `expire-reservations`), but no
  entry in `agent-fleet.yml` calls them. The CRM owner reads their tables
  directly. Adding a fleet task means editing the workflow, which is gated.
- **An engines agent package.** No `.agent.md` covers `engines/`, `apps/api/` or
  the harness. None was invented to make the table look even.
- **A working client-page path label.** `.github/labeler.yml` defines a
  `client-page` label whose globs point at `app/(client)/**` and
  `public/client-page/**`. Neither path exists, so the label has never matched a
  file. The real path is `app/(site)/`. Until that is fixed, this domain is
  labelled `api` only.
- **`admin_run_requests` has no `CREATE TABLE`.** It is read by
  `app/api/admin/whatsapp-station/route.ts` and described in
  `lib/admin/system-map.ts`, but it does not exist in the migration chain or the
  canonical schema files. The console owner establishes its shape before relying
  on it.
- **A service role key for the whole-table reads.** The inventory owner's job
  runs today against the publish-gated public feed, which is a subset of the
  book. Grouping the whole table by `sync_source` needs
  `SUPABASE_SERVICE_ROLE_KEY` in the environment (a GitHub Actions secret, or
  the vault), not in the repo. Until it is there, that grouping prints
  `NOT COMPUTED` rather than a guess.

---

## Reconciliation with `agents/fleet.json`

This roster defines the **7 domain owners** read by `ops/owners/run.mjs`. Separately, `agents/fleet.json` defines the **7 executable fleet agents** enforced by `lane-guard.yml`. The table below reconciles both registries with zero path or table conflict, specifically clarifying **`memory`**, **`crm`**, and **`analytics`**:

| Roster Owner (`.github/agents/roster.yml`) | Fleet Agent(s) (`agents/fleet.json`) | Ownership & Boundary |
| :--- | :--- | :--- |
| `engines` | `automation` | Scheduled engines, `workflows/`, `automations/`, `n8n` templates. |
| `inventory` | `data-core`, `listings-growth` | `data-core` owns `supabase/`, `packages/db`, `agents/`; `listings-growth` owns `packages/inventory-pipeline`, Property Finder, and ad push. |
| `admin-console` | `admin-console` | `app/admin/`, `components/admin/`, `app/api/admin/`, `lib/admin/`. |
| `client-pages` | `site-frontend` | `app/(site)/`, `app/ar/`, `components/site/`, `components/client/`, `public/`. |
| `outreach` | `whatsapp-channel` | WhatsApp apps/packages, outreach workflows, `whatsapp_queue`, `opt_out`. |
| `memory` | *(roster-only — no dedicated fleet agent)* | Exclusive custodian of `unified_memory`, `doc_chunks`, `packages/memory-engine`, and RAG freshness. Never overlaps `analytics` or `data-core`. |
| `crm` | *(roster-only — no dedicated fleet agent)* | Exclusive custodian of `leads`, `deals`, `followups`, `client_requests`, `client_matches`, and CRM crons (`lead-timers`, `sync-leads`, `client-matches`, `expire-reservations`). Never overlaps `admin-console` or `outreach`. |
| *(none — cross-domain)* | `analytics` (`owner: null`) | Read-only fleet agent sitting above the 7 roster owners; exclusively owns `ops/` and `docs/kpi-reports/` with zero database writes and zero overlap with `memory` or `crm`. |
