# Sample briefs

`brief-2026-12-19.txt` is a real run of `ops/brain/daily-brief.mjs`, generated
19 December 2026 00:28 Africa/Cairo against production, and committed unchanged.

What produced it:

- **mode `public`** — no `SUPABASE_SERVICE_ROLE_KEY` was available on the machine
  that ran it, so it read only the live site's unauthenticated endpoints:
  `/api/inventory`, `/api/compounds`, `/api/health`. The header of the brief says
  so on its second line.
- **Section 3 is real production data.** 4,270 sellable units, grouped by area
  through the `compounds` table, plus 31,179 active listings from the health
  endpoint so the publishable subset is not mistaken for the whole book.
- **Sections 1, 2 and 4 print no numbers.** Owner outreach and client demand
  need the canonical tables, which need the service key; the advert section has
  nothing to read because advert performance is not recorded anywhere yet. Each
  says which table it wanted and why it could not have it.
- The snapshot from this run is `ops/brain/snapshots/2026-12-19.json` — the
  baseline the next run will diff against.

To regenerate with the full picture:

```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node ops/brain/daily-brief.mjs --out /tmp/brief-today.txt
```

That run computes sections 1 and 2 as well. Section 4 stays empty until adverts
are instrumented (see the README).
