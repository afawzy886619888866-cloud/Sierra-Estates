# Index of records that are not code

Facts that a person needs months later, and that no code file is the right home
for. One line each, with the date, the table or file it is about, and where the
evidence is.

## Data repairs

| Date | What | Table / file | Count | Evidence |
|---|---|---|---|---|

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
