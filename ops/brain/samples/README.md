# Sample briefs

## `brief-2026-12-20.txt` — the first run with the ledger, and with a key

A real run of `ops/brain/daily-brief.mjs`, generated 20 December 2026 09:12
Africa/Cairo **against production, in `supabase` mode** (the header says
`canonical tables (service-role read)`), run by the repository's own workflow on
a GitHub runner where the project key exists. Nothing in it is a fixture.

- **Every number and every name is a fixture** (`BRAIN_FIXTURE_PHONES=1`),
  because this file is committed: a number is a reserved placeholder in the
  `0100 000 00NN` range, which is not an assigned line, a name is `Person 01`,
  `Person 02`, … in order of first appearance, and each record link is built from
  the placeholder. No real contact is in this file, in any form: a name beside a
  unit and a price identifies the person as surely as a number does. A live run
  prints the real numbers and names; this file says so in its own notes.
- **Every read it performed is printed at the bottom** with its filter and what
  it returned, so a number in this file can be re-run against the same project.
- **The ledger is section 1**: 0 people contacted (no message left the building
  in the window), 52 queued and not sent, 0 units into the book, 364 raw group
  offers. The queue rows and the offer counts are printed separately from the
  four totals, because a queued message is not a contact and a group message is
  not a unit.
- **What the zeroes mean.** The last dispatch recorded in `owner_outreach_log`
  was 30 November, and the last unit entered the book at 19 December 00:30. The
  report prints both, so a zero is not mistaken for "nothing ever happens".

## `brief-2026-12-19.txt` — the first run, no key

Generated 19 December 2026 00:28 Africa/Cairo, in `public` mode: no service key
was available on the machine that ran it, so it read only the live site's
unauthenticated endpoints (`/api/inventory`, `/api/compounds`, `/api/health`).
Sections 1, 2 and 4 print no numbers and say which table each one wanted; section
3 is real production data. Its snapshot is `ops/brain/snapshots/2026-12-19.json`,
the baseline the next run diffs against.

To regenerate either with the full picture:

```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node ops/brain/daily-brief.mjs --out /tmp/brief-today.txt
```

Add `BRAIN_FIXTURE_PHONES=1` when the output is going into git.
