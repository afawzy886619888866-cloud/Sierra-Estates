# Listing quarantine, December 2026

Three passes hid implausible prices from the public grid. Every row is reversible
from its marker, every row stays visible to staff in the console's pending
bucket, and no price was ever corrected by guesswork.

## How a row is hidden

`publish_status` moves from `PUBLISHABLE` to `REVIEW_REQUIRED` — the value the
public read paths already exclude and the admin console already lists. The
reason is written twice: into the row's `status_history` jsonb and into
`public.status_history` with the batch actor.

Revert one batch:

```sql
UPDATE listings
   SET publish_status = 'PUBLISHABLE'
 WHERE status_history @> '[{"actor":"instinct-agent:rent-ceiling-20261215"}]'::jsonb;
```

The markers used so far:

| Marker | Rule | Hidden |
|---|---|---|
| `instinct-agent:price-sanity-20261215` | price of 1,000,000,000 or more, or under 1,000 EGP, and above zero | 142 |
| `instinct-agent:rent-ceiling-20261215` | rent above 5,000,000 EGP a month | 283 |
| `instinct-agent:type-hierarchy-20261215` | apartment, chalet, studio or penthouse priced above its compound's highest villa or townhouse | 139 |
| `instinct-agent:type-hierarchy-revert-20261215` | that rule undone where the villa baseline was under 5,000,000 EGP | 77 restored |

`price = 0` means "price on request" in this inventory. It is never a bad price
and must never be swept into a "too cheap" rule: 3,751 publishable rows carry it.

## The lesson: a comparison is only as good as the row it compares to

The type-hierarchy rule was the right shape and it caught 139 real defects, but
it also emptied Sarai: that compound's highest "villa" is 550,000 EGP, which is a
broken row, and nineteen ordinary apartments were hidden for being worth more
than a number that was never true. Five units left on a compound page reads as
"this brokerage has nothing".

So any pass that compares one row to another has to establish that the reference
row is credible **before** it acts, not after. The floor used here was
5,000,000 EGP for a villa or townhouse baseline; below that the baseline is the
error and the units it judged are innocent.

Rules that do not depend on a baseline — the absolute price band and the rent
ceiling — needed no such check and were left exactly as written.

## Known next defects, not fixed here

- Villa rows at 1,500,000 EGP in Mountain View iCity and 302,000 in Eastown make
  every apartment above them look wrong. The villa rows are the error.
- 1,006 publishable rows carry no property type, so no type rule can judge them.
- 6,971 publishable rows have no area, which is why cards show a dash for m².
