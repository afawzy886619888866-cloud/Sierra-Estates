import { hasSystemWarnings } from '@/lib/utils/admin-overview-status';

describe('admin overview operational status', () => {
  it('warns when either the agent fleet or communication channels have errors', () => {
    expect(hasSystemWarnings(1, 0)).toBe(true);
    expect(hasSystemWarnings(0, 1)).toBe(true);
  });

  it('reports healthy only when both the fleet and channels are clear', () => {
    expect(hasSystemWarnings(0, 0)).toBe(false);
  });
});
