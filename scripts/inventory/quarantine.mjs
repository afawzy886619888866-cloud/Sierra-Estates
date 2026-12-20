/**
 * Units that must never be published, whatever the sheet says.
 *
 * 2026-12-20. The inventory sync reported `rowsRejectedByRange: 5` - five sheet
 * rows whose numeric cells a `numeric(15,2)` column cannot hold. The owner
 * looked at the raw cells and decided: these are not prices, they are broken
 * cells (two numbers run together, zero area, empty type), so the units are not
 * publishable at all.
 *
 * His instruction: exclude them from the feed by setting publish_status to a
 * non-publishable state; no DELETE; do not touch the price or any other cell;
 * and record the five codes with the original cell and the reason in a place
 * someone can see.
 *
 * So the sheet stays the owner's file, untouched. This list is the override:
 * the sync still reads the row and still writes every other field, and forces
 * publish_status to REVIEW_REQUIRED so the unit cannot reach the public feed.
 * Removing an entry here puts the unit back on the next sync - that is the
 * whole rollback.
 *
 * The price/area strings below are the sheet cells exactly as stored, kept so
 * the reason is checkable without opening the sheet. They are evidence, not
 * input: nothing here is ever written to a price column.
 */
export const QUARANTINE_REASON = 'خلية سعر مركّبة + مساحة صفر';

export const QUARANTINED_ROWS = [
  {
    code: 'NC-S-2258',
    compound: 'new-cairo',
    type: '',
    area: '285',
    price: '2562500026650000',
    reason: QUARANTINE_REASON,
  },
  {
    code: 'SHR-S-2259',
    compound: '\u200eEl Shorouk City',
    type: '',
    area: '232',
    price: '17,000,000,150,000,000,000,000,000,000,000,000,000,000,000 EGP',
    reason: QUARANTINE_REASON,
  },
  {
    code: 'HP-1295699',
    compound: 'Hyde Park',
    type: '',
    area: '0',
    price: '45000002000000',
    reason: QUARANTINE_REASON,
  },
  {
    code: 'HP-5444387',
    compound: 'Hyde Park',
    type: '',
    area: '0',
    price: '78000002500000',
    reason: QUARANTINE_REASON,
  },
  {
    code: 'TC-2711886',
    compound: 'The Capitalway',
    type: '',
    area: '0',
    price: '47080002311000',
    reason: QUARANTINE_REASON,
  },
];

export const QUARANTINE_BY_CODE = new Map(QUARANTINED_ROWS.map((r) => [r.code, r]));
