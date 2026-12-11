# Unit code scheme: proposal (for owner decision)

Status: PROPOSAL. Nothing is renamed, migrated or deployed by this file.

## The problem today

One unit can carry several codes, and they do not match each other:

| Where it shows up | Example | How it is made |
| --- | --- | --- |
| Broker sheet / harvester | `WA-F0C5C447` | 8 hex chars of a hash of the message |
| Station waiting row and Drive photo folder | `SE-WA-CA64A2CE` | `SE-WA-` + 8 hex chars of a hash (`stationCode()`) |
| Listing pipeline agent | `SE-WA-<last 6 of Date.now()>` | timestamp, can collide |
| PF manifest | `MI-S-3S-48M`, `HY-A-3F-11.5M-D2` | compound-offering-beds-price, so it changes when the price changes |
| Manual | `UNIT-WA-010`, `OLY644`, `BMD255` | typed by hand |

Result: photos in Drive folders cannot be tied to units in the sheet, and the same unit gets a new code each time its message is re-parsed.

## Proposed scheme

`SE-<R|S>-<6-digit sequence>`

- `R` = rent, `S` = sale. Example: `SE-R-000123`, `SE-S-000045`.
- The sequence comes from one database sequence per offering type. It is assigned once and never reused, even if the unit is deleted.
- The code carries no compound, price, size or beds. Those live in fields and change freely. The code never changes.
- Old codes are kept in an `aliases` list on the unit (`WA-F0C5C447`, `SE-WA-CA64A2CE`, `MI-S-3S-48M`, `OLY644`...). Any lookup by an old code finds the unit.
- The PF `reference` field uses the same code.
- Photos: Drive folder name = the code, files `SE-R-000123_01.jpg`, `_02.jpg`...
- Duplicate check stays separate (unit fingerprint: compound + type + size + beds + owner phone). A new message that matches a fingerprint reuses the existing code.

## Why not put details in the code

The PF manifest style (`MI-S-3S-48M`) breaks the first time the price or beds are corrected. A hash cannot be read or typed by a person. A plain sequence is short, easy to say on the phone, and stable.

## Rollout, if approved (each step is a separate PR)

1. Add `aliases text[]` and the sequences. Backfill codes for the 54 broker units first.
2. Make the harvester and station reuse an existing code by alias or fingerprint, and issue a new one only if none matches.
3. Rename the three existing `SE-WA-*` Drive folders and keep the old name as an alias.
4. Switch the PF export and sheet to the new code.

## Decision needed

Approve the `SE-R-000123` format, or name the changes you want. No code is issued until then.
