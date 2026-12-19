/**
 * The guard that keeps test rows out of customer figures and audiences, while
 * leaving the rows themselves alone.
 */
import { countTestLeads, isTestLead, leadName, splitTestLeads } from '@/lib/server/test-leads';

describe('isTestLead', () => {
  it('flags the convention, whatever the case', () => {
    expect(isTestLead({ fullName: 'TEST - Instinct QA' })).toBe(true);
    expect(isTestLead({ fullName: 'test visitor' })).toBe(true);
    expect(isTestLead({ clientName: '  Test - Instinct QA 2 ' })).toBe(true);
  });

  it('leaves real customers alone', () => {
    expect(isTestLead({ fullName: 'Ahmed Fawzy' })).toBe(false);
    expect(isTestLead({ name: 'Sherif Mansour' })).toBe(false);
    expect(isTestLead({ fullName: 'Tester Ibrahim' })).toBe(false);
  });

  it('reads whichever column carries the name', () => {
    expect(isTestLead({ clientName: 'TEST - x' })).toBe(true);
    expect(isTestLead({ full_name: 'TEST - y' })).toBe(true);
    expect(leadName({ visitorName: 'Sara' })).toBe('Sara');
  });

  it('fails closed when it cannot tell', () => {
    expect(isTestLead({})).toBe(true);
    expect(isTestLead(null)).toBe(true);
    expect(isTestLead({ fullName: '   ' })).toBe(true);
    expect(isTestLead({ fullName: 42 })).toBe(true);
  });
});

describe('lists', () => {
  const rows = [
    { fullName: 'TEST - Instinct QA' },
    { fullName: 'Ahmed Fawzy' },
    { fullName: '' },
    { fullName: 'Sherif Mansour' },
  ];

  it('splits without dropping anything', () => {
    const { real, test } = splitTestLeads(rows);
    expect(real).toHaveLength(2);
    expect(test).toHaveLength(2);
    expect(real.length + test.length).toBe(rows.length);
  });

  it('counts the tests', () => {
    expect(countTestLeads(rows)).toBe(2);
  });
});
