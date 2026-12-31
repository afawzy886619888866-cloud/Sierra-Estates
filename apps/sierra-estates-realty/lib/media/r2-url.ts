/**
 * Browser-safe Cloudflare R2 URL & key helpers (zero `node:*` imports).
 * Safe to import from `"use client"` components such as `PropertyCard.tsx`.
 */

export const DEFAULT_R2_PUBLIC_BASE = 'https://media.sierra-estates.net';
export const ACTIVE_SUPABASE_HOST = 'tyubilswpgmyjiaiyogh.supabase.co';

export function sanitizeR2UnitCode(unitCode: string): string {
  const cleaned = String(unitCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) {
    throw new Error('unitCode is required to build an R2 media key');
  }
  return cleaned;
}

export function buildR2UnitKey(unitCode: string, index: number): string {
  const code = sanitizeR2UnitCode(unitCode);
  const idx = Math.max(0, Math.floor(Number(index) || 0));
  return `units/${code}/${idx}.webp`;
}

export function buildR2UnitThumbKey(unitCode: string, index: number): string {
  const code = sanitizeR2UnitCode(unitCode);
  const idx = Math.max(0, Math.floor(Number(index) || 0));
  return `units/${code}/thumb-${idx}.webp`;
}

export function r2PublicUrl(key: string, baseUrl: string = DEFAULT_R2_PUBLIC_BASE): string {
  return `${baseUrl.replace(/\/+$/, '')}/${String(key || '').replace(/^\/+/, '')}`;
}

export function isSupabaseStorageUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    return u.hostname.toLowerCase().endsWith('.supabase.co') && u.pathname.includes('/storage/');
  } catch {
    return false;
  }
}

export function isNonCanonicalSupabaseUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return host.endsWith('.supabase.co') && host !== ACTIVE_SUPABASE_HOST;
  } catch {
    return false;
  }
}

export function rewriteToR2PublicUrl(
  url?: string | null,
  baseUrl: string = DEFAULT_R2_PUBLIC_BASE,
): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  const raw = url.trim();
  if (isNonCanonicalSupabaseUrl(raw)) return null;
  if (isSupabaseStorageUrl(raw)) {
    try {
      const u = new URL(raw);
      const m = /^\/storage\/v1\/object\/(?:public|sign)\/[^/]+\/(.+)$/.exec(u.pathname);
      if (m && m[1]) return r2PublicUrl(m[1], baseUrl);
    } catch {
      return null;
    }
    return null;
  }
  return raw;
}
