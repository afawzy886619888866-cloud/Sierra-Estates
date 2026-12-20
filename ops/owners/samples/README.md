# Captured owner runs

One file per real run, kept so a number in a report can be checked against what
the job actually printed that morning, including the request each number came
from. The job itself is `ops/owners/jobs/`, and the roster is
`.github/agents/roster.yml`.

Rules for what lands here:

- A capture is a real run against production, never a hand-written example. The
  date in the filename is the date it ran, in Africa/Cairo.
- If a run could not read something, the capture keeps the line that says so.
  A capture with a section removed is worse than no capture.
- No credential, header or token is ever part of a capture. The job prints
  requests, not auth.

Re-run and compare:

```
node ops/owners/run.mjs inventory catalogue-by-source
```

## Captures

| File | Mode | Where it ran |
| :--- | :--- | :--- |
| `catalogue-by-source-2026-12-20.txt` | public (no service key) | local run from a clean clone of main |
| `catalogue-by-source-2026-12-20-postgrest.txt` | postgrest (service key present) | fleet workflow run 50573269533, a manual dispatch |
| `catalogue-by-source-2026-12-20-scheduled.txt` | postgrest (service key present) | fleet workflow run 50614393574, the first scheduled run: 07:00 slot, fired 12:38 Cairo |

The postgrest capture is the whole book: 31,187 listings read through
`public.listings`, grouped by `sync_source`.
