import { readWork } from '@/app/(en)/api/cron/dispatch/[job]/route';

describe('a declared work counter that changed shape', () => {
  it('reads a number', () => {
    expect(readWork({ counts: { planned: 3 } }, { counts: ['counts.planned'] })).toEqual({
      kind: 'some',
      total: 3,
      detail: 'counts.planned=3',
    });
  });

  it('reads a boolean as one', () => {
    expect(readWork({ ran: true }, { counts: ['ran'] })).toEqual({
      kind: 'some',
      total: 1,
      detail: 'ran=1',
    });
  });

  it('calls an object counter a contract violation, with the field name', () => {
    // This is what marked client-followup failed twice an hour: `considered`
    // became {leads, requests, units} and the registry still declared a count.
    const reading = readWork({ considered: { leads: 4, requests: 1, units: 2 } }, { counts: ['considered'] });
    expect(reading).toEqual({ kind: 'contract', fields: ['considered'] });
    expect(reading.kind).not.toBe('unreadable');
  });

  it('calls an array counter a contract violation too', () => {
    expect(readWork({ planned: [1, 2, 3] }, { counts: ['planned'] })).toEqual({
      kind: 'contract',
      fields: ['planned'],
    });
  });

  it('still reports a missing field as unreadable, which is a different fault', () => {
    expect(readWork({}, { counts: ['counts.planned'] })).toEqual({
      kind: 'unreadable',
      missing: ['counts.planned'],
    });
  });

  it('leaves an undeclared counter alone', () => {
    expect(readWork({}, undefined)).toEqual({ kind: 'undeclared' });
  });
});
