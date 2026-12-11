const REDIRECT_ORIGIN = 'https://admin-redirect.invalid';

export function sanitizeAdminRedirect(raw: string | null): string {
  if (!raw) return '/admin';

  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/admin';

  try {
    const destination = new URL(trimmed, REDIRECT_ORIGIN);
    const isLoginPath =
      destination.pathname === '/admin/login' ||
      destination.pathname.startsWith('/admin/login/');
    if (
      destination.origin !== REDIRECT_ORIGIN ||
      isLoginPath
    ) {
      return '/admin';
    }

    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return '/admin';
  }
}
