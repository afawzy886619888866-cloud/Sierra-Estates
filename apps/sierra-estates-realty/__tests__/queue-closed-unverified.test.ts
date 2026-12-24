/**
 * Tests: a row closed because the report stopped is not a row that finished
 * (2026-12-24).
 *
 * The failure this pins down, read off production at 09:31:01Z: cron:research-sweep
 * was closed as `finished` with the evidence "automation_runs stopped reporting
 * cron:research-sweep as a repeated failure" while research-sweep was still
 * broken. The finished number then read as progress.
 */
import { decide, laneForReason, REASON_LABELS } from '@/lib/server/work-queue';

describe('closed_unverified', () => {
    it('closes a row as closed_unverified, never as finished', () => {
        const d = decide({
            source: 'cron',
            sourceRef: 'cron:research-sweep',
            title: 'research-sweep failed twice in a row',
            stopReason: 'closed_unverified',
            stopNote: 'Closed because the ledger stopped reporting it. Nothing re-checked the condition.',
        });
        expect(d.status).toBe('done');
        expect(d.stopReason).toBe('closed_unverified');
        expect(d.stopReason).not.toBe('finished');
        expect(d.eligible).toBe(false);
    });

    it('supplies a sentence when none was given, so the row still says why', () => {
        const d = decide({ source: 'cron', sourceRef: 'x', title: 'x', stopReason: 'closed_unverified' });
        expect(d.stopNote && d.stopNote.length).toBeGreaterThan(0);
        expect(d.stopNote).toContain('nothing re-checked');
    });

    it('keeps it out of the finished lane', () => {
        expect(laneForReason('closed_unverified')).toBe('closed_unverified');
        expect(laneForReason('finished')).toBe('finished');
    });

    it('has a label in both languages', () => {
        expect(REASON_LABELS.closed_unverified.en).toBe('Closed without proof');
        expect(REASON_LABELS.closed_unverified.ar).toBe('اتقفل من غير دليل');
    });

    it('still refuses to finish without evidence', () => {
        const d = decide({ source: 'cron', sourceRef: 'y', title: 'y', stopReason: 'finished' });
        expect(d.status).not.toBe('done');
        expect(d.stopReason).toBe('no_next_action');
    });
});
