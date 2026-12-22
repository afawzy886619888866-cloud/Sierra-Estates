# Migrations

One ordered chain. `deploy-supabase.yml` applies it on every push to `main` that
touches `supabase/**`, and fails the run if a file does not reach the database.
Filename order is apply order. The ledger is `public.schema_migrations`; the
checksum recorded there is sha256 of the file (CRLF-normalised), first 16 hex.

## Do not edit an applied file, even a comment

The applier recomputes the checksum of every file the ledger records. One
mismatch and it refuses the whole chain:

```
Refusing to continue: re-running an edited, already-applied file is not safe.
```

That refusal is correct — the ledger says applied, but the SQL on disk is not
the SQL that ran — and it costs nothing until you notice that every migration
behind it is now frozen too. A comment edit is enough. On 2026-12-22 a
find-and-replace of the old phone number inside a comment in
`20261120_052_listing_waiting_list.sql` blocked the chain for two hours and
silently stopped migrations 103 and 104 from being applied.

So:

- **Fix a mistake with a new migration.** A migration file is a record of what
  ran, not a document to keep current.
- **If the edit was cosmetic and the live database already matches the file**,
  the honest resolution is a line in `.ledger-drift-accepted` with the evidence:
  the recorded checksum, the commit that edited the file, exactly what changed,
  and what the live catalog shows for the objects it creates. Then the test that
  pins the allowlist gets a new expected entry, deliberately.
- **Never overwrite the ledger checksum** to make a run green. That claims the
  edited bytes are what ran. They are not.

See R30 in `RULES.md`.

## Adding a migration

- `YYYYMMDD_NNN_short_name.sql`, next number in the chain, idempotent guards on
  every statement (`if not exists`, `create or replace`, guarded `alter`).
- Verify it reached the database from the database, not from the job log.
