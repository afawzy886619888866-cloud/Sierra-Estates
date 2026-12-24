# The daily brief (`ops/brain`)

One job, every morning, one brief: owner outreach, client demand, inventory
against demand by area, and adverts — with the source of every number printed
next to it.

```bash
node ops/brain/daily-brief.mjs            # or: pnpm brain:brief
node ops/brain/daily-brief.mjs --json     # machine-readable
node ops/brain/daily-brief.mjs --trace    # every read it performed, in order
node ops/brain/daily-brief.mjs --date 2026-12-20 --out /tmp/brief.txt
```

## Two shapes, one run (2026-12-22)

The run produces two files from the same numbers:

| File | What it is | Who sees it |
| --- | --- | --- |
| `--short-out FILE` (one screen) | Four numbers (units received, people contacted, replied, what is stuck), each still carrying its source in a footer line keyed to the row, one line for a section that could not be computed, and one link to the detail. | The owner, as a Telegram message. |
| `--out FILE` (the full report) | Every section, every metric, every row, and the audit of every read. | Nobody by default. The workflow's `full_report` input sends it as a document when it is wanted. |

Why: on 2026-12-22 the owner read the 526-line, 67 KB file and said it was "not
a brief, it is a dump". The numbers in it were right; the shape was wrong. The
rows were not deleted. They moved behind the link, which is where a record is
actually checked. `ops/brain/short-brief.mjs` holds the shape; the sections still
own every number, and the short brief is rendered from the same run, so the two
files cannot disagree.

The honesty contract is unchanged and applies to the short shape too: a number
the run could not compute prints "not computed this run" in its row, never a 0.

Every run ends with an **audit block**: each GET and COUNT the run issued, with
its filter and what it returned, and the record-link templates. `--trace` prints
the same list again in a terser form; the audit is always on, because a report
whose numbers cannot be re-run is a report nobody can check.

**It never writes to a production table.** The only write is its own snapshot
file (`ops/brain/snapshots/<date>.json`, on the `brain-snapshots` branch). `lib/sources.mjs` can only issue GET
requests — `assertReadOnly` throws if any other method is ever introduced.

## Data modes

| Environment | Mode | What it reads |
| --- | --- | --- |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` set | `supabase` | The canonical tables, through the Supabase REST API. This is the nightly job's mode. |
| neither set | `public` | Only the public read-only endpoints: `/api/inventory`, `/api/compounds`, `/api/health`. Every table read returns "needs a key", so those sections say *not computed* instead of printing a number. |
| neither set, since 2026-12-21 | `public` | Supply by area is **not computed** either: `/api/inventory` stopped answering with a compound→count map of the book and now serves a curated selection (108 units from a 306-unit photographed pool, `selection.rule` on the response), so the same request that summed to 4,270 on 19 Dec sums to 0. The brief says that instead of printing 0, which would be a fabricated number. `/api/health` still gives the whole-book count (all statuses). |

The header of every brief states which mode produced it. A `public`-mode run is
a real report over the publish-gated inventory feed, not a simulation — but its
owner, lead and advert sections will be empty by design.

Exit codes match `scripts/generate-daily-briefing.ts`: `0` OK (every section
complete), `2` DEGRADED (some sections computed, some named as missing),
`1` BLOCKED (no section produced a number). A runner should gate on this, not on
the process merely exiting.

## Where every number comes from

Each printed number carries its `table.column` and filter in `[brackets]` on the
same line. This is the full list.

### 0. The ledger — every person we contacted, every unit that arrived — `sections/ledger.mjs`

The owner asked for this one directly (2026-12-20, 9:02am): not a summary of
numbers, but a report where every claim can be opened and checked — one row per
person contacted, one row per unit that arrived, a link that opens the record
behind each row, four totals that are each a count of the rows printed below
them, and the queries and tables at the bottom so a bot can produce it and a
human can audit it.

| Number | Source |
| --- | --- |
| People contacted (a message left the building), 24h | `owner_outreach_log` (`dry_run=false`) **plus** `whatsapp_queue` outbound rows carrying `sent_at` or `status='sent'` |
| Of those, who have replied | `owner_outreach_status.reply_state='replied'` for the same phone |
| Units received into the book, 24h | `listings`, `created_at >= 24h` |
| Of those, with no person recorded as the source | the same rows: `owner_phone` and `owner_name` empty, and no `owner_listing_intakes` row pointing at the unit |

Three more lines are printed but are not contacts and not units, so they are
counted on their own: `ledger.queued_not_sent_24h` (`whatsapp_queue` rows with no
`sent_at` — queued, not sent), `ledger.offers_24h` (`broker_listings` messages:
group messages, not units yet), and `ledger.contacted_all_time`
(`owner_outreach_claims`, one row per phone ever claimed for outreach).

**The rows.** Table 1 is one row per message — a person contacted twice is two
rows, so the fact is not lost. Table 2 is one row per unit. Each row carries the
identifier needed to find it again (the phone, the unit code) and its record link
on the next line:

- a person: `https://admin.sierra-estates.net/api/admin/owner-outreach?q=<phone>`
- a unit: `https://admin.sierra-estates.net/api/admin/properties?q=<code>&limit=1000`

Both are admin API routes on the console host, so the caller has to be signed in;
they answer with the one record. The screens behind them are
`/admin/owners_outreach` and `/admin/properties`, where the same phone or code can
be typed into the search box — those screens do not take a filter in the URL
today, which is why the link points at the route that does.

**Numbers and names in a committed file.** A run whose output is committed
carries no real contact at all: `BRAIN_FIXTURE_PHONES=1` replaces every number
with one from the reserved placeholder range `0100 000 00NN`, varied per distinct
number, replaces every person's name with `Person 01`, `Person 02`, … in order of
first appearance, and builds the record link from the same placeholder. That range is not an assigned
line, so a number in the file cannot reach a person, and it is the form the rules
guard (`scripts/guards/r02-contact-literals.mjs`) accepts as a reserved
placeholder without a declaration. A name goes too, because a name beside a unit
and a price identifies the person as surely as a number does. The sample in
`samples/` was made this way and says so in its own notes; a live run prints the
real numbers and names.

**What it cannot say, and says instead.**

- A reply is only known where `owner_outreach_status` says so. `owner_inbound_events`,
  the ledger the WhatsApp gateway writes on every inbound message, holds no rows
  at all, so a reply that arrived after the status table was imported cannot
  appear. The report prints that sentence rather than "nobody replied".
- A unit that arrived through the WhatsApp group harvest has no person on it.
  `listings.owner_phone` is empty on 55 of the 56 listings created in the week to
  2026-12-20, and the one value present is a placeholder rather than a real
  owner's line; `broker_listings.sender_info` is the group JID (`...@g.us`), not
  the sender, and `extracted_data` carries no sender field. Nothing anywhere
  records who posted the message, so `source not recorded` is the answer, not a
  lookup that failed. The ingest change that starts recording it (sender phone and
  name on the raw row, and the raw row linked to the unit it became) makes this
  column fill itself; until then the section prints what the data can prove.
- The `whatsapp_numbers` rows that name the lines carry placeholder numbers from
  the reserved range, so a line is identified by its label, not by a number that
  could be called.

### 1. Owner outreach — `sections/owner-outreach.mjs`

| Number | Source |
| --- | --- |
| Owners contacted, last 24h | `owner_outreach_log` count, `dry_run=false`, `sent_at >= 24h` |
| Owners contacted, all time | `owner_outreach_claims` count (one row per phone ever contacted) |
| Distinct owners contacted, 7d | `owner_outreach_log` distinct `phone`, `dry_run=false`, 7d |
| Owners who wrote back, 7d | `owner_inbound_events` distinct `sender` (`source=whatsapp`, 7d) ∩ `owner_outreach_claims.phone` |
| Reply rate, 7d | the two numbers above, divided |
| Units offered by owners, 24h | `owner_listing_intakes` count, `created_at >= 24h` |
| Owner units that went live, 7d | `owner_listing_intakes`, `state='PUBLISHED'`, `updated_at >= 7d` |
| Owner units still open, 7d | `owner_listing_intakes`, `state in (NEEDS_INFORMATION, NEEDS_CODE, REVIEW_REQUIRED)` |

`owner_outreach_log` is written only for a real dispatch (migration 033), so the
send count is sends-only by construction. A "reply" is any inbound WhatsApp
message from a number we had contacted — nothing classifies an owner reply's
intent, and the brief does not pretend otherwise. No phone numbers are printed.

### 2. Client demand — `sections/client-demand.mjs`

| Number | Source |
| --- | --- |
| Leads in, last 24h | `leads` count, `created_at >= 24h` |
| Leads answered, 24h | `leads`, `status <> 'new'` |
| Leads still on "new", 24h | `leads`, `status = 'new'` |
| Unanswered lead backlog | `leads`, `status = 'new'`, any age |
| Requests in, 24h | `client_requests`, `created_at >= 24h` |
| Requests still on "New" | `client_requests`, `status = 'New'` |
| Legacy inquiries, 24h | `inquiries`, `created_at >= 24h` |

`leads`, `client_requests` and `inquiries` are three separate intake tables and
are **never added together** — the same client can appear in more than one, so a
combined total would be a number nobody could check. "Answered" is the row's own
status column, not an inference.

### 3. Inventory against demand — `sections/inventory.mjs`

| Number | Source |
| --- | --- |
| Sellable units on the book | `supabase`: `listings` grouped by `compound`, `status in (available, active)` — the whole book. `public`: `/api/inventory` `compoundSheetCounts` — the publish-gated feed, a **subset** of it (4,270 on 19 December). |
| Active listings, all statuses | `public` mode only: `/api/health` `telemetry.activeProperties` — so the publishable subset is never mistaken for the whole book |
| Units matching no area | same rows, `compound` resolved to nothing in `compounds` |
| Client asks placed in an area, 30d | `leads.target_compound` (falling back to `leads.zone`) + `client_requests.compound_zone`, `created_at >= 30d`, resolved to an area |
| Shortage | asks − units per area, only where asks exceed units |

**4,270 was the feed, not the book.** The figure quoted from 19 December 2026 —
in this README, in the sample brief and in that date's snapshot — was
`/api/inventory`'s `compoundSheetCounts`: the units that had passed the publish
gate, a subset of what we can sell. Read from `listings` with the service key,
the whole book was **18,713** on 21 December. The brief prints which one it
used, in words, beside the number: a `supabase` run prints the whole book and
says in one line that the 4,270 it may be compared with was the feed; a
`public` run labels its figure as the feed and says it is a subset. Neither is
ever presented as the size of the business on its own.

**Areas come from the `compounds` table** (`name`, `zone`) — the one compound and
area list the public map, the inventory feed and the CRM already share. This job
does not define a second list. Free-text compound strings in listings are resolved
against it with the repo's existing alias gazetteer
(`workflows/lib/compound-canonical.js`), plus slug and containment fallbacks.
Anything that resolves to nothing lands in an explicit *unresolved* line and is
never folded into a nearby area. Fifth Settlement and New Cairo are ordered first
because those are the areas the owner named; they are matched against the zone
values already in the table, so no new vocabulary is introduced.

### 4. Adverts — `sections/adverts.mjs`

Empty on purpose. Nothing in this system records advert performance: no table in
`supabase/schema.sql` or the migrations carries impressions, clicks, spend, reach
or cost-per-lead, and no lead row carries a campaign or creative id. What exists
(`announcement/ad-copies/*.md`, `docs/marketing-reports/*.md`) has no results in
it — the weekly report labels per-listing lead volume "campaign performance",
which cannot answer *which advert did well in which area*.

To make this section exist, four things have to be instrumented:

1. `ad_campaigns(id, platform, area_zone, creative_key, started_at, ended_at, daily_budget_egp)` — the area has to sit on the advert, not be inferred later.
2. `ad_metrics_daily(campaign_id, metric_date, impressions, clicks, spend_egp)` — pulled daily from the ad platform, one row per campaign per day.
3. `leads.ad_campaign_id` and `client_requests.ad_campaign_id` — written at intake from the click id or the adset, so a lead can be traced to the advert that produced it.
4. Then the score is derived, not stored: `leads_attributed ÷ spend_egp` per campaign per area, against that area's baseline cost per lead.

When those exist, the section is a `GROUP BY area_zone, creative_key` — about
twenty lines, no other change to the job.

## Scheduled, and where the output goes (2026-12-21)

`.github/workflows/brain-brief.yml`, dispatched daily at **06:05 UTC = 08:05
Africa/Cairo** by the Cloudflare Cron Trigger router
(`lib/server/cron-dispatch.ts`, slot `06:05` → `brain-brief.yml`, through
`GITHUB_DISPATCH_TOKEN`). It runs in GitHub rather than in the Worker because it
reads the whole `listings` table — the same egress/CPU reason the inventory
snapshot runs there. GitHub's own `schedule` is left commented in the workflow
as the backstop: measured on 18 Dec, GitHub delivered 4 of 96 fires and ran 32 of
34 daily fires about nine hours late, which puts a morning brief in the
afternoon.

What each run does:

1. builds the brief with the service-role key and writes it to a file;
2. sends that file to the owner's Telegram chat as a document (the brief names
   owners and prints their numbers, so it is a private message, not a log line);
3. prints a **second run of the same code against the same data** with
   `BRAIN_FIXTURE_PHONES=1` to the job log and the run summary. That repository
   is public, so the log must not carry a real contact: the fixture replaces
   numbers and names one for one and leaves every count untouched, which is why
   the logged brief and the delivered brief agree on every number;
4. pushes `ops/brain/snapshots/<date>.json`, numbers only and path-guarded, to
   the `brain-snapshots` branch, so tomorrow's run can say what changed. A push
   that fails is recorded as its own ledger row (`brain-brief-snapshot`) and
   does not fail the run: the brief was delivered or it was not, and that is the
   verdict. Exit 1 (BLOCKED) fails the run; exit 2 (DEGRADED) does not, because
   adverts cannot be computed until advert performance is instrumented and every
   run is therefore at best partial.

## What changed since yesterday

The brief compares itself with the most recent earlier snapshot. It does not
compare across data modes: a `public` snapshot and a `supabase` snapshot count
different denominators (the publish-gated feed against the whole `listings`
table), so the brief says why it is not comparing rather than printing a delta
between two numbers that are not the same quantity.

**Where yesterday's numbers live:** `ops/brain/snapshots/<YYYY-MM-DD>.json` on
the `brain-snapshots` branch (override the directory with `BRAIN_SNAPSHOT_DIR`).
One file per run, in git, so a run needs no credentials to read it back. It is
not on main: main is protected, and a direct push to it answers GH006
(2026-12-24). The workflow fetches that branch into the working tree before it
builds.

```json
{
  "version": 1,
  "date": "2026-12-19",
  "generated_at": "2026-12-18T22:26:49.000Z",
  "source_mode": "public",
  "metrics": { "inventory.sellable_units": 4270, "inventory.active_listings": 31179 }
}
```

Only numbers the run actually computed are stored. A metric that could not be
computed is **absent**, never `0` — so a missing key means "was not computed",
which is a different thing from "was zero", and the diff skips it rather than
inventing a comparison.

To keep the history in the database instead, apply `ops/brain/sql/brain_brief_snapshots.sql`
(it is deliberately outside `supabase/migrations/`, so no migration runner picks
it up) and write to it from `lib/snapshot.mjs`. The record shape is identical.

## Adding a section

1. Create `ops/brain/sections/<name>.mjs`:

```js
export default {
  id: 'my-section',
  title: 'My section',
  needs: ['some_table'],            // documentation, and what the trace reports
  async run(ctx) {
    const { reader, areas, now, date } = ctx;
    const res = await reader.count('some_table', { filter: 'created_at=gte.2026-12-18' });
    if (!res.ok) {
      // Say why, print no number. This is the rule that matters.
      return { status: 'unavailable', metrics: [], tables: [], notes: [`NOT COMPUTED — ${res.error}`] };
    }
    return {
      status: 'ok',
      metrics: [{
        key: 'my.some_number',       // stable key: this is what the snapshot stores
        label: 'Something that happened',
        value: res.count,
        prov: 'some_table count, created_at >= ...',   // printed in [brackets]
      }],
      tables: [],                    // or: [{ title, columns: [{key,label,align}], rows, note }]
      blocks: [],                    // or: [{ title, lines: [...], note }] — preformatted rows
      notes: [],                     // plain lines, no invented numbers
    };
  },
};
```

2. Add it to `SECTIONS` in `ops/brain/sections/index.mjs`. Nothing else changes:
   the runner renders the metrics, prints the tables, stores every numeric metric
   in the snapshot, and diffs it against yesterday automatically.

The contract a section must keep:

- **A number is printed only with its source.** No `prov`, no metric.
- **Unknown is not zero.** A failed read returns `status: 'unavailable'` and a
  one-line note; it never returns `0`. A successful query that finds nothing is a
  real `0` and the source line proves it.
- **Never write.** Use `reader` only (`rows`, `count`, `publicJson` — all GET).
- **Never invent an area.** Resolve through `ctx.areas.resolve()`; unresolved is
  a real answer.
- **A row a human must check carries what it takes to check it.** In `blocks`,
  every record row prints its own identifiers, and the next line prints the link
  that opens that record. A row without either is a claim the reader cannot
  verify, which is the thing this report exists to avoid.

## Files

```
ops/brain/
  daily-brief.mjs            the job: load areas → run sections → render → snapshot → diff
  short-brief.mjs            the one-screen brief: four numbers, their sources, one link
  lib/sources.mjs            read-only Supabase REST + public-endpoint reader, GET only
  lib/areas.mjs              compounds table + repo gazetteer → area resolution
  lib/snapshot.mjs           yesterday's numbers: write, read back, diff
  sections/index.mjs         the registry
  sections/ledger.mjs        every person contacted, every unit arrived, with links
  sections/owner-outreach.mjs
  sections/client-demand.mjs
  sections/inventory.mjs
  sections/adverts.mjs
  snapshots/                 one JSON per run — the memory
  sql/                       optional snapshot table (not applied)
  samples/                   committed sample briefs
```

This brief is the fleet-wide read. The per-owner half lives in `ops/owners/`:
the same read-only client discipline, one owner's question in depth, and the
roster in `.github/agents/roster.yml` as its permission. A section here that
needs a number this brief cannot compute is the signal to give that owner a job
there rather than to widen this file.
