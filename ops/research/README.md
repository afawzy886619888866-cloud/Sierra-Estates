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
5. **No phone number anywhere in the payload.** This repository is public and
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
