# Index of records that are not code

Facts that a person needs months later, and that no code file is the right home
for. One line each, with the date, the table or file it is about, and where the
evidence is.

## Data repairs

| Date | What | Table / file | Count | Evidence |
|---|---|---|---|---|
| 2026-12-20 | Placeholder owner number `01012345678` (and its E.164 spelling `+201012345678`) emptied from contact columns. No row deleted; the contact becomes "unknown". | `public.listings` (`owner_phone`, `broker_phone`), `public.broker_listings` (`sender_phone`, `sender_info`) | not yet counted — the migration has not been applied and this box has no database access | `supabase/migrations/20261220_077_purge_placeholder_owner_phone.sql` (unapplied) |
| 2026-12-20 | Placeholder that arrived as a form submission replaced with the sentinel `+00000000000`. The row, its reference code, notes and history are kept; only the phone column changes, because `phone_normalized` is `NOT NULL` and is the row's identity. The sentinel fails every Egyptian-mobile check the ingest and the senders use, so no matcher or bot will accept it. | `public.client_requests.phone_normalized` | not yet counted — the migration has not been applied and this box has no database access; the migration raises the count when it runs | `supabase/migrations/20261220_078_neutralise_placeholder_client_requests.sql` (unapplied) |

## How to read the counts

The two repairs above are written as migrations and were **not** applied: a
database write on production is Ahmed's decision, not a branch's. The count
column therefore says "not yet counted" rather than a number nobody measured.
When a migration is applied, its `RAISE NOTICE` prints the row count; put that
number in this table in the same commit that marks it applied.

## Where the rest of the record lives

- The rules, and the failure behind each one: `RULES.md`.
- Every mention of the two Supabase project refs, classified:
  `docs/SUPABASE_PROJECT_REFS.md`.
- What changed and when: `docs/CHANGE_LOG.md`.
