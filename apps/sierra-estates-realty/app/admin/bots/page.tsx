import '../console-header.css';
import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import BotsDesk from '@/components/admin/command-center/BotsDesk';

export const metadata = {
  title: 'AI COO · Bot Operations · Sierra Estates Command Center',
  description: 'The bot fleet, webhook ledger, raw scrape data and manual agent workflows.',
};

export const dynamic = 'force-dynamic';

/**
 * AI COO & BOT OPERATIONS DESK — fleet heartbeats (system_status), the
 * live webhook ledger (/api/webhooks/whatsapp + /api/telegram/webhook), the
 * raw scrape inspector (raw_feed) and manual Scribe / Curator / Stage-9
 * Closer / Matchmaker execution (/api/admin/bots/run).
 *
 * Pinned LTR on purpose. The console language is stored per browser, and with
 * Arabic selected the whole document turns dir="rtl" while this desk's copy is
 * English-only — which rendered English sentences right-aligned with their full
 * stop at the start of the line and the workflow cards in reverse order. Until
 * the Arabic copy exists, an honest English page beats a half-translated one.
 */
export default function BotsPage() {
  return (
    <div dir="ltr" lang="en">
      <BotsDesk />
    </div>
  );
}
