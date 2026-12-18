# Phase 2 — CRM (contacts · companies · deals · timeline) on the existing Supabase

Status: **plan only, nothing built.** Owner instruction 2026-12-14: bring the
parts of Twenty that are better into the Sierra admin, keep everything that
already works. Phase 1 (the tasks module) is on the same branch; this document
is the mapping and the migration order for phase 2.

---

## 1. What the CRM needs, and what already exists

The rule for every row below: reuse the table that already holds the data, and
add only what is genuinely missing. A second copy of the same fact is how
"my tasks" and "my deals" end up disagreeing.

| Twenty concept | Exists today as | State | Decision |
| --- | --- | --- | --- |
| Person (contact) | `leads` (buyers), `inquiries` (site contacts), `client_requests` (requesters), `owners` (supply side), `viewings.visitor_*` | **Fragmented** — the same human can be a `leads` row, an `inquiries` row and a `client_requests` row with nothing linking them | Add `contacts` as the canonical person, with `contact_id` on each existing table, backfilled by normalised phone + email |
| Company | `owners`, `developers`, `projects`, `compounds` | **Partial** — a developer is a company; an owner is a person or a company; there is no single `companies` row either of them can be attached to | Add `companies` (name, kind: developer/owner/broker/agency, phones, notes) and point `owners.company_id`, `projects.company_id` at it |
| Deal + pipeline stages | `deals` (8 stages via `DEAL_STAGES`) **and** `leads.pipeline_stage` (a second vocabulary) **and** `leads.status` (a derived third) | **Duplicated vocabularies** — this is the biggest correctness problem in the current CRM | Make `deals` the only place a deal's stage lives. `leads.pipeline_stage` becomes a derived projection maintained by one trigger, exactly like `leads.status` already is |
| Activity timeline | `activity_journal` (append-only, migration 060), `activities`, `client_interactions`, `communications`, `followups`, `lead_messages`, `orchestration_history` | **Present but scattered** — six tables, six shapes, no per-contact read | Build one read model: `contact_activity` (a SQL view or a materialised roll-up) that unions the six sources on `contact_id` with a common shape `(contact_id, at, kind, title, detail, actor, ref_table, ref_id)` |
| Tasks | `followups` — extended in phase 1 (migration 065) with `source`, `linked_type`, `linked_id`, reminders | **Done** | Add `contact_id` / `company_id` / `deal_id` FKs so a task hangs off the CRM record instead of a free-text link |

### Two facts that make this cheap
- `client_interactions` already records what a client was shown, rejected and saved — that is the seed of a real timeline.
- `activity_journal` is already append-only and written by sends, replies, scrapes and inventory changes. It needs a `contact_id` column, not a new table.

---

## 2. Migration order (each step ships and is verifiable on its own)

**Step 1 — `contacts` (one table, no changes to existing flows).**
```
contacts(id uuid pk, full_name, phone_e164 unique, email, company_id,
         kind text check (kind in ('buyer','tenant','owner','broker','developer_contact')),
         source_first text, notes, metadata jsonb, created_at, updated_at)
```
Backfill from `leads`, `inquiries`, `client_requests`, `owners` by
`phone_normalized` (the repo already normalises to E.164 in
`lib/server/buyer-demand-request.ts`). Report duplicates rather than merging
them automatically — a wrong merge of two different people with the same phone
is unrecoverable by hand.

**Step 2 — link columns + dual write.**
Add `contact_id` (nullable, FK) to `leads`, `inquiries`, `client_requests`,
`owners`, `viewings`, `followups`, `deals`. Existing write paths keep writing
what they write today and additionally set `contact_id`. Nothing reads it yet,
so a bug here cannot break intake.

**Step 3 — timeline read model.**
Create `contact_activity` as a view over the six sources. Wire it into the
contact page. No writes, no migration of history.

**Step 4 — deals become the only stage owner.**
Pick the canonical stage list (`DEAL_STAGES` is the better one: it matches how
a brokerage actually tracks a deal). Write one trigger that projects
`deals.stage` onto `leads.pipeline_stage` for the lead's most recent open deal,
and retire direct writes to `leads.pipeline_stage`. This is the only step that
touches a flow that works today, so it goes last and behind a flag.

**Step 5 — companies.**
Create `companies`, backfill from `developers` and `owners` where a company name
exists, point `projects.company_id` and `owners.company_id` at it. The unit
inventory does not change.

---

## 3. What changes in the existing leads / client_requests flow

- **Intake** (`/request` → `/api/inquiries` → `processClientRequest`, plus the
  WhatsApp and Property Finder intakes): each continues to create its own row,
  and additionally resolves or creates the `contacts` row by phone. One helper
  (`resolveContact(phone, name, email)`) called from each intake path — not five
  copies of the logic.
- **Leads board**: keeps reading `leads`. It gains a contact link and loses
  nothing. When step 4 lands, the board's stage pill reads the deal projection
  instead of `pipeline_stage`.
- **Client requests console**: unchanged, except the row links to its contact.
- **Sheets mirror**: `Client_Requests` sheet sync is untouched; the sheet stays
  the operator's copy.
- **Partner scoping**: `leadInScope()` / `listingInScope()` continue to filter by
  compound. Contacts must inherit the scope of the records they are linked to,
  or a partner will see a contact whose only link is out of scope — a check to
  add in step 2, not later.

## 4. Risks worth stating up front

1. **Phone as identity.** Two family members can share a number; one person can
   have two numbers. `contacts` must keep a `contact_phones` child table before
   any merge tool is written, or the dedupe will be wrong and permanent.
2. **Three stage vocabularies.** Step 4 is the risky one; it needs a dry-run
   report of how many leads would change stage before anything is switched on.
3. **RLS.** `contacts` holds personal data; it needs the same staff-read /
   service-role-write posture as `leads`, and partners must not get a new read
   path through it.
4. **No destructive migration.** Every step is additive; the old columns stay
   until the new path has run for a while.

## 5. Effort, roughly

| Step | Size | Blocked by |
| --- | --- | --- |
| 1 contacts + backfill report | 1 day | owner OK on the schema |
| 2 link columns + dual write + scope check | 1 day | step 1 |
| 3 timeline view + contact page | 1–2 days | step 2 |
| 4 deals own the stage | 2 days + dry-run review | step 2, owner OK |
| 5 companies | 1 day | step 1 |

Phase 2 needs the owner's approval on the `contacts` schema before step 1 runs
against production. Nothing in this document has been applied.
