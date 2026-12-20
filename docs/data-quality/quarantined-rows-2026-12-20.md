# Units withheld from the public feed — 2026-12-20

Five rows in the master sheet carry cells that are not prices. The sync reported
`rowsRejectedByRange: 5` (run 50652813121, 2026-12-20T16:51Z); the raw cells
were read back in run 50653168845 and the owner looked at them.

His decision: these are not listings with a bad price, they are broken cells.
Withhold the units from the feed. No DELETE. Do not touch the price or any other
cell. Record the five codes with the original cell and the reason.

**How they are withheld:** `scripts/inventory/quarantine.mjs` lists the five
codes. The sync still reads each row and still writes every other field, and
forces `publish_status = 'REVIEW_REQUIRED'` — an existing value, the one the
sheet already gets for any unit that is not active. The sheet itself is not
edited. Taking a code off the list restores the unit on the next sync; that is
the whole rollback.

**Where the change is recorded:** `public.listing_change_log` — the trigger
added in migration 073 writes one row per changed field on every write, whoever
the writer is. The run that flips these five leaves five `publish_status` rows
there (`PUBLISHABLE` → `REVIEW_REQUIRED`).

| Unit code | Compound | Type | Area | Price cell (exactly as stored in the sheet) | Reason |
|---|---|---|---|---|---|
| NC-S-2258 | new-cairo | *(empty)* | 285 | `2562500026650000` | خلية سعر مركّبة + مساحة صفر |
| SHR-S-2259 | ‎El Shorouk City | *(empty)* | 232 | `17,000,000,150,000,000,000,000,000,000,000,000,000,000,000 EGP` | خلية سعر مركّبة + مساحة صفر |
| HP-1295699 | Hyde Park | *(empty)* | 0 | `45000002000000` | خلية سعر مركّبة + مساحة صفر |
| HP-5444387 | Hyde Park | *(empty)* | 0 | `78000002500000` | خلية سعر مركّبة + مساحة صفر |
| TC-2711886 | The Capitalway | *(empty)* | 0 | `47080002311000` | خلية سعر مركّبة + مساحة صفر |

## What the cells look like

Four of the five hold two numbers run together in one cell:

- `45000002000000` = 4,500,000 + 2,000,000
- `78000002500000` = 7,800,000 + 2,500,000
- `47080002311000` = 4,708,000 + 2,311,000
- `2562500026650000` = 2,562,500 + 0,2665,000 (16 digits, one side zero-padded)

The fifth, `SHR-S-2259`, is text stuck to text: a formatted number with
thousands separators and the currency written into the same cell, past 10^50.

`type` is empty on all five. Three have `area = 0`. `SHR-S-2259`'s compound cell
begins with an invisible left-to-right mark, so it will not string-match
`El Shorouk City` anywhere else in the system.

## Effect on the public number

`/api/listings/count` counts `status IN ('active','available') AND
publish_status = 'PUBLISHABLE'`. Withholding five units takes the number from
14,781 to 14,776. That is the honest number: five of those units were never
sellable.
