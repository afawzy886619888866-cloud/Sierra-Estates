import { describe, it, expect } from 'vitest';
import { sanitizeAdminRedirect } from '../lib/utils/admin-redirect';

describe('sanitizeAdminRedirect', () => {
  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\\\\evil.example',
    'javascript:alert(1)',
  ])('rejects external destinations: %s', (destination) => {
    expect(sanitizeAdminRedirect(destination)).toBe('/admin');
  });

  it('keeps safe same-origin admin destinations and their query string', () => {
    expect(sanitizeAdminRedirect('/admin/properties?view=available')).toBe(
      '/admin/properties?view=available',
    );
    expect(sanitizeAdminRedirect('/admin/login-help')).toBe('/admin/login-help');
  });

  it('falls back to the admin home for missing, relative, or login destinations', () => {
    expect(sanitizeAdminRedirect(null)).toBe('/admin');
    expect(sanitizeAdminRedirect('admin')).toBe('/admin');
    expect(sanitizeAdminRedirect('   ')).toBe('/admin');
    expect(sanitizeAdminRedirect('/admin/login?redirect=/admin')).toBe('/admin');
  });
});
