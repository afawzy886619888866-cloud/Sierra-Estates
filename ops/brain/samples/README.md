# Sample briefs

## `brief-2026-12-20.txt` — the first run with the ledger, and with a key

A real run of `ops/brain/daily-brief.mjs`, generated 20 December 2026 09:12
Africa/Cairo **against production, in `supabase` mode** (the header says
`canonical tables (service-role read)`), run by the repository's own workflow on
a GitHub runner where the project key exists. Nothing in it is a fixture.

- **Phone numbers and the phone inside each record link are masked**
  (`BRAIN_REDACT_PHONES=1`), because this file is committed. A live run prints
  them in full and says nothing about masking. The brief states the masking in
  its own notes, so nobody reads a masked number as a broken one.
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

Add `BRAIN_REDACT_PHONES=1` when the output is going into git.
