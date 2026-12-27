# R16 — the research ladder

What the idle budget is for, where it looks, and what counts as a finding.

Ahmed, 22 Dec 2026, 01:39 EET:

> عايزها قاعده ف ال brain، اي اجنت او بوت بتوكن مجانيه بالذات طلاما مش وراه تاسك
> محدده، يا اما يدور علي وحدات من ملاك ع النت، يا اما يعمل بحث ف اي حاجه تفيد
> شغلنا، سواء عن منافس او طريقة تشغيل او تسويق.

The rule itself is R16 in `RULES.md`. This directory holds the two things a
person needs to check it: the ladder as it actually stands (below, and in
`apps/sierra-estates-realty/lib/server/research/core.ts`, which is the code
that runs), and the runs themselves.

## The ladder, in his order

| # | Target | What a finding is | Verified sources |
|---|---|---|---|
| P1 | Owner units we do not hold | a unit offered directly by its owner, in an area we sell, not in our book | Property Finder (5th Settlement, New Cairo, from owner), Dubizzle (needs a browser) |
| P2 | Competitors | one sentence a competitor states that we do not offer | Savills Egypt (residential agency), Egypt MLS (listing plans); Lina Aqar and Shary need a browser |
| P3 | Operating method | how someone else runs intake, verification, viewings or matching | The Point Property (unit exit) |
| P4 | Marketing | a channel, an angle or a price change worth acting on | **none yet** — the run says so instead of searching blind |

A source earns its place by answering 200 with the content it is here for, on
the date recorded in `core.ts`. Dubizzle answers 401 to a plain server-side
fetch, Lina Aqar and Shary both fail one outright (2026-12-22 03:30Z), so each
is marked `requires_browser` and skipped rather than burning one of the six
fetches every run — and rather than turning the competitors lane permanently
red, which reads exactly like a permanently green one after a week.

## The market benchmark (2026-12-22)

`market-benchmark-2026-12-22.json` in this folder is the price picture the book
has never had: 12 compounds, 52 published buckets, 1,731 listings read from 84
live pages on 2026-12-22, with the sheet and the method beside it in Drive.

Three rules came with the data and the wiring keeps them:

1. **Every number carries its date and its n.** `as_of` and `n` are in every
   row and in every answer the lookup returns.
2. **A thin bucket is never published as an average.** The 42 buckets below the
   minimum sample of 5 sit in `thin`, and `lookupBenchmark` refuses them with
   `thin_bucket` and the sample size rather than quoting a number.
3. **Dubizzle is absent on purpose.** It answers 403 to a plain fetch. Nothing
   fills that gap by inference, and the guard fails if a Dubizzle source appears.

Reading one:

    node --experimental-strip-types scripts/market-benchmark-lookup.mjs Mivida Apartment sale
    Mivida Apartment sale: median 21,250,000 EGP (n=64, as of 2026-12-22, bayut 18, propertyfinder 46).

    node --experimental-strip-types scripts/market-benchmark-lookup.mjs "Al Rehab" Studio rent
    Al Rehab Studio rent has n=4, below the minimum of 5, so no average is published.

In code, `lib/server/research/market-benchmark.ts` is the pure lookup and
`market-benchmark-data.ts` binds it to the file, so a price check calls
`marketBenchmark({ compound, unitType, deal })` and renders
`describeBenchmark(...)`. The guard `r16-idle-research` runs the real lookup
against the real file: every published row must carry its n and its pages, a
published bucket must return its date and its n, a thin bucket must refuse, an
unknown compound must refuse, and Dubizzle must stay absent.

## The five gates, and why each one is checkable

1. **The source was fetched by this run.** Not a search snippet, not a URL the
   model remembered. Compared as origin+path against the pages fetched.
2. **One fact we did not have.** A fingerprint of area+compound+price+size is
   neither in the seen ledger (`unified_memory` key `research_seen`, last
   2,000) nor on the book we already sell.
3. **The area is one we can name** — resolved against `compounds` plus the
   ladder's own areas. A unit with an area we cannot place is dropped, never
   folded into a neighbour. The gate is not to be loosened to make a number look
   better: on 2026-12-22 three findings were dropped as
   `area_not_a_known_compound_or_area`, and that is the compound table being
   thin, not the sweep being wrong.
4. **One owner lane and one action.** A finding no lane can act on is trivia.
5. **A unit carries its compound.** The owner-units lane reads the feed's own
   listing data (`__NEXT_DATA__`) before it asks a model anything, and a listing
   whose page names a street or a district instead of a compound is dropped as
   `unit_without_compound`. A note about an area is not a unit: that is the
   difference between a ledger of leads and a ledger of sentences.
6. **No phone number anywhere in the payload.** This repository is public and
   the ledger is a row a report can print (R2, R14).

Plus the evidence rule: a price or a size must arrive with the exact line it
came from, and that line must appear on the page the run fetched. A number
without a source is the thing R15 was written for.

## Running it

```
# the deployed job (cron, 3-hourly at :25, dedupe 6h)
curl -H "authorization: Bearer $CRON_SECRET" https://sierra-estates.net/api/cron/research-sweep

# the same sweep on a laptop, against the real pages, writing nothing
GEMINI_API_KEY=... pnpm research:preview
GEMINI_API_KEY=... pnpm research:preview -- --targets owner-units --json
```

The preview script imports the same `core.ts` the route runs, so a change to a
gate is proved against the real code before it can reach the ledger. It writes
no production row and sends no message.

## What a run may never do

Write to `listings`, `leads`, `client_requests` or any production row; message
an owner or a client; call a paid provider; publish to Property Finder or
Dubizzle; print a real contact in a committed file or a public log.

## Runs

- `findings/2026-12-22.md` — the first real run: six findings, each with its source.
- `findings/2026-12-27.md` — the owner-units lane reading the feed as data: 31 units, each with a
  compound, a price, a size and its advert; the same run repeated reports zero new, which is the
  dedupe holding.
