import './command-center.css';
import './diagnostic-overview.css';
// One identity: the clay tokens and layer every other admin page already uses,
// then the bridge that maps this shell's own tokens onto them.
import './design/tokens.css';
import './design/clay.css';
import './command-center-clay.css';
import './console-header.css';
import CommandCenterOverview from '@/components/admin/command-center/CommandCenterOverview';

export const metadata = {
  title: 'Sierra Estates · Unified Admin Command Center',
  description:
    'The unified operational hub — deals, leads, inventory freshness, AI agent fleet and recruitment in one console.',
};

export const dynamic = 'force-dynamic';

/**
 * MAIN OVERVIEW DASHBOARD of the Unified Admin Command Center.
 *
 * Route history: /admin used to render the full Intelligence OS portal
 * directly (AdminPortal). The portal moved to /admin/console when the
 * command-center hub landed — this page is now the spec's overview dashboard.
 *
 * The diagnostic overview retains the Admin's established navy and gold
 * palette while remaining live from /api/admin/overview. Every operational
 * surface is one click away:
 *
 *   /admin/pipeline    CRM 10-stage board (Realtime CDC)
 *   /admin/properties  Inventory & freshness control
 *   /admin/leads       Leads & AI matchmaker hub
 *   /admin/bots        AI COO & 10-bot operations desk
 *   /admin/applicants  Recruitment & applicant management
 *   /admin/console     The full legacy Intelligence OS portal
 */
export default function AdminPage() {
  return <CommandCenterOverview />;
}
