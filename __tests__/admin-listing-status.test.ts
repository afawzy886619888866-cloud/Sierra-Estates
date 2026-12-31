/**
 * The availability control, second layer.
 *
 * WHY (2026-12-31). The control offers five words. The mapper knew four other
 * ones and clamped everything it did not know to 'active', so selecting Rented
 * wrote 'active', the update succeeded, updated_at moved, and the screen said
 * Rented. A silent wrong write is worse than the broken write it replaced.
 *
 * The rule these tests pin: a control that cannot honour the value it displays
 * must refuse, not clamp.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  CONSOLE_STATUS_LABELS,
  STORABLE_STATUSES,
  statusForLabel,
} from '../apps/sierra-estates-realty/lib/admin/listing-status';
import { mapSpaToListingPatch } from '../apps/sierra-estates-realty/lib/server/admin-spa-mappers';

const ROOT = path.resolve(__dirname, '..');
const APP = path.join(ROOT, 'apps/sierra-estates-realty');
const VIEW = path.join(APP, 'app/(en)/admin/views/InventoryCommandView.tsx');
const ROUTE = path.join(APP, 'app/(en)/api/admin/listings/[id]/route.ts');

describe('what each word the control shows means in the table', () => {
  it('Available means active', () => {
    expect(statusForLabel('Available')).toMatchObject({ ok: true, status: 'active' });
  });

  it('Under Offer means pending', () => {
    expect(statusForLabel('Under Offer')).toMatchObject({ ok: true, status: 'pending' });
  });

  it('Sold means sold', () => {
    expect(statusForLabel('Sold')).toMatchObject({ ok: true, status: 'sold' });
  });

  it('Rented means rented — the value that used to land as active', () => {
    const decision = statusForLabel('Rented');
    expect(decision).toMatchObject({ ok: true, status: 'rented' });
    expect(decision).not.toMatchObject({ status: 'active' });
  });

  it('accepts a status the table already stores, so a column-speaking caller is not forced through the labels', () => {
    for (const status of STORABLE_STATUSES) {
      expect(statusForLabel(status)).toMatchObject({ ok: true, status });
    }
  });
});

describe('what it refuses, and what the refusal says', () => {
  it('refuses On Hold and names every value the control can set', () => {
    const decision = statusForLabel('On Hold');
    expect(decision.ok).toBe(false);
    if (!decision.ok) {
      expect(decision.reason).toContain('On Hold');
      for (const label of CONSOLE_STATUS_LABELS) {
        expect(decision.reason).toContain(label);
      }
    }
  });

  it('refuses a word it does not know instead of clamping it to active', () => {
    const decision = statusForLabel('Probably Gone');
    expect(decision.ok).toBe(false);
  });

  it('refuses an empty or non-string value', () => {
    expect(statusForLabel('').ok).toBe(false);
    expect(statusForLabel('   ').ok).toBe(false);
    expect(statusForLabel(undefined).ok).toBe(false);
    expect(statusForLabel(42).ok).toBe(false);
  });
});

describe('both callers refuse before they write', () => {
  it('the row control checks the value before it posts', () => {
    const source = fs.readFileSync(VIEW, 'utf8');
    const handler = source.slice(source.indexOf('const applyStatus'), source.indexOf('const showNotice'));
    const guard = handler.indexOf('statusForLabel(nextLabel)');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(handler.indexOf('fetch('));
  });

  it('the route answers 400 before updateRecord, rather than letting the mapper clamp', () => {
    const source = fs.readFileSync(ROUTE, 'utf8');
    const guard = source.indexOf("statusForLabel(patchSource.status)");
    expect(guard).toBeGreaterThan(-1);
    expect(source).toContain("error: 'status_not_settable'");
    expect(guard).toBeLessThan(source.indexOf("updateRecord('listings', id"));
  });
});

describe('the route applies the decision instead of letting the mapper clamp', () => {
  it('the mapper alone still clamps Rented to active, which is why the route must override', () => {
    // The clamp is not a bug in the mapper: it exists so an unknown value cannot
    // violate the status constraint. It becomes a lie only when it is the last
    // word on a value a person chose.
    expect(mapSpaToListingPatch({ status: 'Rented' }).status).toBe('active');
    expect(statusForLabel('Rented')).toMatchObject({ ok: true, status: 'rented' });
  });

  it('the route assigns the decided status to the patch it writes', () => {
    const source = fs.readFileSync(ROUTE, 'utf8');
    expect(source).toContain('patch.status = statusDecision.status');
  });
});
