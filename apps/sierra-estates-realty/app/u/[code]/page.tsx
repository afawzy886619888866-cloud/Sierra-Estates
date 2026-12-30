import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSupabase } from '@sierra-estates/db';
import { SiteConfig, whatsappLink } from '@/lib/config';
import { isClientPublished, PUBLIC_SURFACE_PUBLISH_STATUS, PUBLIC_SURFACE_STATUSES } from '@/lib/inventory/public-surface';

export const dynamic = 'force-dynamic';

/**
 * Public unit shortlink: `https://sierra-estates.net/u/<CODE>`
 *
 * Used inside Master Brochure v3.0 QR codes and 3x3 social posts.
 * NEVER reads or renders private owner contact fields.
 */
export default async function UnitShortlinkPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const cleanCode = decodeURIComponent(code || '').trim();

  if (cleanCode) {
    try {
      const supabase = getSupabase();
      const { data } = await supabase
        .from('listings')
        .select('id, code, status, publish_status, publish_to_client')
        .or(`code.eq.${cleanCode},ref_id.eq.${cleanCode}`)
        .limit(1);
      const row = Array.isArray(data) ? data[0] : null;
      if (
        row?.id &&
        String(row.publish_status ?? '') === PUBLIC_SURFACE_PUBLISH_STATUS &&
        (PUBLIC_SURFACE_STATUSES as readonly string[]).includes(String(row.status ?? '')) &&
        isClientPublished(row)
      ) {
        redirect(`/property/${encodeURIComponent(String(row.id))}`);
      }
    } catch {
      // Fall through to honest unavailable view below
    }
  }

  const waHref = whatsappLink(
    `مرحباً سييرا إستيتس، أود الاستفسار عن الوحدة كود ${cleanCode || '—'}`,
  );

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F7F8F9',
        color: '#004274',
        padding: 24,
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <div
        style={{
          maxWidth: 520,
          width: '100%',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: 16,
          padding: 32,
          textAlign: 'center',
          boxShadow: '0 8px 30px rgba(0, 66, 116, 0.08)',
        }}
      >
        <p style={{ margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', color: '#C49A45' }}>
          SIERRA ESTATES · BEST DECISIONS, AI-DRIVEN.
        </p>
        <h1 style={{ margin: '12px 0 8px', fontSize: 22 }}>
          الوحدة غير متاحة حالياً للعرض العام
        </h1>
        <p style={{ margin: '0 0 20px', fontSize: 14, color: '#475569' }}>
          Unit reference <strong>{cleanCode || '—'}</strong> is currently unavailable or awaiting verification.
          Contact {SiteConfig.leadership[0]?.name ?? 'Ahmed Fawzy'} for live alternatives.
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              background: '#004274',
              color: '#FFFFFF',
              padding: '10px 20px',
              borderRadius: 8,
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            WhatsApp {SiteConfig.contact.whatsappDisplay}
          </a>
          <Link
            href="/properties"
            style={{
              background: '#F7F8F9',
              color: '#004274',
              border: '1px solid #CBD5E1',
              padding: '10px 20px',
              borderRadius: 8,
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            تصفح الوحدات · Browse Units
          </Link>
        </div>
      </div>
    </main>
  );
}
