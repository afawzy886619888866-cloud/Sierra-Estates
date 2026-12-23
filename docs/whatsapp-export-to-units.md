# WhatsApp chat exports → unit rows

An export from the phone ("Export chat", **without media**) is a `.txt`: one
line per message, dated, with the sender's name before a colon. The units buried
in those lines are the ones that never reached the sheet. This reads that file
and writes one row per unit.

```bash
pnpm exec tsx scripts/whatsapp-export-to-units.ts "/downloads/WhatsApp Chat with Brokers.txt"
```

**Where the output lands.** One file and no `--out`: beside the export, same
name with `.units.csv` (`…/WhatsApp Chat with Brokers.txt` →
`…/WhatsApp Chat with Brokers.units.csv`). Several files: `./whatsapp-units.csv`.
`--out <path>` puts it exactly there. `--json <path>` writes the same rows as
JSON plus every block that was **not** turned into a row and why, which is what
to open when a unit looks missing.

The CSV carries a UTF-8 BOM so Excel shows the Arabic. Nothing is written to
Supabase or to the sheet here: this produces the rows.

## Columns

`compound, unit_type, deal, price, price_period, price_per_sqm, size_sqm,
bedrooms, contact_name, contact_phone, confidence, source_file, source_line,
source_text`

`source_file` and `source_line` point at the message that produced the row;
`source_text` is that message, with the lines of a multi-message unit joined by
` | ` so the CSV stays one row per line.

## What counts as a unit

One place, `UNIT_RULE` in
`packages/whatsapp-shared/src/whatsapp-export-units.ts`:

- it names what it is — a unit type (شقة، فيلا، villa, duplex …) or a compound
  from the canonical gazetteer — and it states at least one concrete attribute
  (price, size, bedrooms);
- a **demand** message (مطلوب، عايز، wanted) is a buyer asking, not inventory,
  so it is counted and skipped;
- the deal is emitted only when the message says sale or rent. It is never
  inferred from the price; an empty `deal` is the honest answer;
- an unknown compound stays empty. Nothing is invented.

## What it reads and what it skips

Reads the Android shape (`31/12/2025, 21:41 - Name: text`, and the bracketed
variant) and the iOS shape (`[12/31/25, 9:41:05 PM] Name: text`), including the
invisible characters both carry: U+200E / U+200F around dates and senders,
U+202F before AM/PM, U+00A0, U+200B, and Arabic-Indic digits.

Skips system lines (encryption notice, "You changed the group icon", "X added
Y", "changed the subject to …"), deleted messages, and media placeholders
(`<Media omitted>`, `image omitted`, `<attached: …>`, `….jpg (file attached)`).
A skipped message does not break the unit being described around it: a photo
dropped between the description and the price belongs to that unit.

One unit described over several consecutive messages — description, then size,
then price, then the phone — becomes one row when the messages come from the
same sender inside `joinWindowMinutes`. Two complete units from one sender stay
two rows.

Phones are normalized to E.164 (`+20XXXXXXXXXX`) by
`apps/sierra-estates-realty/lib/utils/phone.ts`. Anything that is not a real
Egyptian mobile — a landline, a short code — is left empty rather than repaired,
and a phone number is never read as a price.

## Where the pieces live

| Piece | File |
| --- | --- |
| reader, `UNIT_RULE`, CSV | `packages/whatsapp-shared/src/whatsapp-export-units.ts` |
| command line | `scripts/whatsapp-export-to-units.ts` |
| tests on synthetic exports | `packages/whatsapp-shared/src/__tests__/whatsapp-export-units.test.ts` |

Deal, price, size, bedrooms and confidence come from `packages/arabic-nlp`
(`preFilterArabicListing`, `exportMode`); compound names from
`workflows/lib/compound-canonical.js`. This module does not re-implement either.
