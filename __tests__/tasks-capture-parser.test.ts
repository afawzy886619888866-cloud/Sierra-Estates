/**
 * The note-capture parser is the part of the tasks module a person will judge
 * in one second ("I wrote Sunday at 5 — did it get Sunday at 5?"), and it is
 * the part where a wrong answer is silently wrong. These tests pin the readings
 * that matter, including the assumption the UI is required to show.
 *
 * "Now" is fixed to Monday 14 December 2026, 02:55 Cairo (UTC+2).
 */

import { describe, expect, it } from 'vitest';
import { parseTaskNotes } from '@/lib/tasks/capture-parser';
import { cairoParts, cairoWallClockToUtc, cairoDateKey } from '@/lib/tasks/cairo-time';

const NOW = new Date('2026-12-14T00:55:00Z');

function first(text: string) {
  const proposals = parseTaskNotes(text, NOW);
  expect(proposals.length).toBeGreaterThan(0);
  return proposals[0];
}

/** Cairo wall-clock of an ISO instant, as "YYYY-MM-DD HH:MM". */
function cairoWall(iso: string | null): string {
  if (!iso) return 'none';
  const p = cairoParts(new Date(iso));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

describe('parseTaskNotes — the owner’s own example', () => {
  it('reads "معاينة مع العميل يوم الأحد الساعة ٥" as next Sunday at 17:00', () => {
    const proposal = first('معاينة مع العميل يوم الأحد الساعة ٥');
    expect(proposal.type).toBe('viewing');
    expect(proposal.title).toBe('معاينة مع العميل');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-20 17:00');
    // The PM reading is an assumption and must be surfaced, not hidden.
    expect(proposal.assumptions.join(' ')).toContain('افترضنا بعد الظهر');
    expect(proposal.evidence).toContain('الأحد');
  });
});

describe('parseTaskNotes — dates', () => {
  it('understands بكرة with a morning hour', () => {
    const proposal = first('اتصل بأحمد بكرة الصبح ١٠');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-15 10:00');
    expect(proposal.type).toBe('call');
    expect(proposal.hasTime).toBe(true);
  });

  it('understands بعد بكرة', () => {
    const proposal = first('اجتماع مع المالك بعد بكرة الساعة ١٢ الظهر');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-16 12:00');
    expect(proposal.type).toBe('meeting');
  });

  it('understands an explicit day/month', () => {
    const proposal = first('متابعة العقد 15/12 الساعة ٣:٣٠');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-15 15:30');
  });

  it('falls back to 10:00 and says so when only a day is given', () => {
    const proposal = first('معاينة يوم السبت');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-19 10:00');
    expect(proposal.hasTime).toBe(false);
    expect(proposal.assumptions.join(' ')).toContain('١٠ الصبح');
  });
});

describe('parseTaskNotes — clock readings', () => {
  it('reads "٥ ونص بالليل" as 17:30', () => {
    expect(cairoWall(first('معاينة ٥ ونص بالليل').dueAt)).toBe('2026-12-14 17:30');
  });

  it('reads "١١ إلا ربع" as 10:45 and keeps it out of the title', () => {
    const proposal = first('تسليم وحدة يوم السبت الساعة ١١ إلا ربع');
    expect(cairoWall(proposal.dueAt)).toBe('2026-12-19 10:45');
    expect(proposal.title).toBe('تسليم وحدة');
  });

  it('honours an explicit pm marker', () => {
    expect(cairoWall(first('عايزين نكلم عميل بكرة الساعة 2 pm').dueAt)).toBe('2026-12-15 14:00');
  });

  it('reads a bare 24-hour clock', () => {
    expect(cairoWall(first('مكالمة مع المالك 17:00').dueAt)).toBe('2026-12-14 17:00');
  });
});

describe('parseTaskNotes — titles, priority, honesty', () => {
  it('drops the urgency word from the title and keeps the priority', () => {
    const proposal = first('دفع الشيك عاجل');
    expect(proposal.title).toBe('دفع الشيك');
    expect(proposal.priority).toBe('urgent');
    expect(proposal.dueAt).toBeNull();
    expect(proposal.confidence).toBeLessThan(0.5);
  });

  it('splits a multi-line note into separate proposals', () => {
    const proposals = parseTaskNotes('معاينة يوم الأحد الساعة ٥\nاتصال بالعميل بكرة الساعة ١١', NOW);
    expect(proposals).toHaveLength(2);
    expect(proposals[0].type).toBe('viewing');
    expect(proposals[1].type).toBe('call');
  });

  it('returns nothing for empty text', () => {
    expect(parseTaskNotes('   ', NOW)).toEqual([]);
  });
});

describe('cairo-time', () => {
  it('resolves a Cairo wall clock to the right UTC instant in winter (UTC+2)', () => {
    const instant = cairoWallClockToUtc(2026, 12, 20, 17, 0);
    expect(instant.toISOString()).toBe('2026-12-20T15:00:00.000Z');
  });

  it('resolves a Cairo wall clock to the right UTC instant in summer (UTC+3, Egypt DST)', () => {
    const instant = cairoWallClockToUtc(2027, 7, 20, 17, 0);
    expect(instant.toISOString()).toBe('2027-07-20T14:00:00.000Z');
  });

  it('keeps the Cairo calendar day across a late-evening instant', () => {
    expect(cairoDateKey(new Date('2026-12-14T22:30:00Z'))).toBe('2026-12-15');
  });
});
