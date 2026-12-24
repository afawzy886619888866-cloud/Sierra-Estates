import { verification, type RunRow } from '@/lib/server/work-ingest-rules';

/**
 * The rule that replaced the prune block (2026-12-24).
 *
 * The block closed every row whose job was missing from the batch it had just
 * built, wrote "no success row, no live read", and read nothing. Six rows closed
 * that way in one day; two were closed minutes after their own failure with the
 * failure still open on the board. These tests pin the three outcomes, and in
 * particular that only one of them closes anything.
 */
const run = (status: string, startedAt: string, extra: Partial<RunRow> = {}): RunRow => ({
  status,
  started_at: startedAt,
  id: `run-${startedAt}`,
  error: null,
  ...extra,
});

describe('the ingest verifies before it closes a row', () => {
  it('closes only when the newest run is a success, and names the run', () => {
    const verdict = verification([run('success', '2026-12-24T14:32:57Z')], true);
    expect(verdict.kind).toBe('verified');
    if (verdict.kind !== 'verified') throw new Error('expected verified');
    expect(verdict.sentence).toContain('2026-12-24T14:32:57Z');
    expect(verdict.sentence).toContain('run-2026-12-24T14:32:57Z'.slice(0, 12));
  });

  it('keeps a row open when the newest run failed - the case that closed agent-fleet', () => {
    // The real shape: a success resolved the previous failure at 12:12, then a
    // new failure at 14:25:56, and the row was closed at 14:31:09 as if it had
    // recovered. Newest-first, the newest run is the failure.
    const verdict = verification(
      [
        run('failed', '2026-12-24T14:25:56Z', { error: 'the job reported failure with no cause' }),
        run('success', '2026-12-24T12:12:55Z'),
      ],
      true,
    );
    expect(verdict.kind).toBe('unverified');
    if (verdict.kind !== 'unverified') throw new Error('expected unverified');
    expect(verdict.sentence).toContain('2026-12-24T14:25:56Z');
    // The run it found is always named, even though this run is newer than the
    // row rather than after a success: "no success since" alone is unreadable.
    expect(verdict.sentence).toContain('run run-2026');
    expect(verdict.sentence).toContain('has not reported a success since');
  });

  it('keeps a row open when the job has no runs at all - the case that closed cline-automation', () => {
    const verdict = verification([], true);
    expect(verdict.kind).toBe('unverified');
    if (verdict.kind !== 'unverified') throw new Error('expected unverified');
    expect(verdict.run).toBeNull();
    expect(verdict.sentence).toContain('no rows in automation_runs');
  });

  it('keeps a row open when nothing schedules the job any more', () => {
    const verdict = verification([run('success', '2026-12-24T10:00:00Z')], false);
    expect(verdict.kind).toBe('not-scheduled');
    expect(verdict.sentence).toContain('A job that stopped is not a job that recovered');
  });

  it('never returns verified for anything but a success', () => {
    for (const status of ['failed', 'failure', 'skipped', 'in_flight', 'handed_off', 'no_evidence', 'running']) {
      const verdict = verification([run(status, '2026-12-24T10:00:00Z')], true);
      expect(verdict.kind).not.toBe('verified');
    }
  });
});
