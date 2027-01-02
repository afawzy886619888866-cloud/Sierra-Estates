import type { Metadata } from 'next';
import WhatsAppShell from './WhatsAppShell';
// The console's dark palette lives in the shared clay tokens. This route only
// imported itqane-console.css, so the dark block was never in its CSS graph and
// the page stayed light no matter what data-theme said. Verified on the live
// page: zero rules mentioning data-clay were loaded before this import.
import '../design/clay.css';
// The station in the console's navy and gold. Page-scoped on purpose: five other
// routes read itqane-console.css and three of them are next in line for their own
// pass. See the header of that file.
import './whatsapp-identity.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'WhatsApp Command Center · Sierra Estates Admin',
  description: '8-line WhatsApp gateway control — live SIM wall, QR pairing, composer, and outbox.',
};

/**
 * /admin/whatsapp — standalone ITQANE-style control console.
 * Auth is enforced by app/(en)/admin/layout.tsx (server-gated session cookie),
 * and every data route re-verifies admin permissions independently.
 */
export default function WhatsAppControlPage() {
  return (
    <>
      <WhatsAppShell />
    </>
  );
}
