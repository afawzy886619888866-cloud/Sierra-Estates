import type { Metadata } from 'next';
import WhatsAppShell from './WhatsAppShell';
import AdminThemeSync from '@/components/admin/AdminThemeSync';
// The console's dark palette lives in the shared clay tokens. This route only
// imported itqane-console.css, so the dark block was never in its CSS graph and
// the page stayed light no matter what data-theme said. Verified on the live
// page: zero rules mentioning data-clay were loaded before this import.
import '../design/clay.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'WhatsApp Command Center · Sierra Estates Admin',
  description: '8-line WhatsApp gateway control — live SIM wall, QR pairing, composer, and outbox.',
};

/**
 * /admin/whatsapp — standalone ITQANE-style control console.
 * Auth is enforced by app/admin/layout.tsx (server-gated session cookie),
 * and every data route re-verifies admin permissions independently.
 */
export default function WhatsAppControlPage() {
  return (
    <>
      {/* The stored theme, mirrored onto <html> — this console had no theme
          wiring at all, so it stayed light while the rest of the admin went
          dark. */}
      <AdminThemeSync />
      <WhatsAppShell />
    </>
  );
}
