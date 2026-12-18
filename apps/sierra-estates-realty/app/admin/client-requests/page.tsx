import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import ClientRequestsConsole from '@/components/admin/command-center/ClientRequestsConsole';
import AdminThemeSync from '@/components/admin/AdminThemeSync';

export const metadata = {
  title: 'Client Requests · Sierra Estates Command Center',
  description: 'Every property request submitted through the public Request form.',
};

export const dynamic = 'force-dynamic';

/**
 * CLIENT REQUESTS — the admin surface for public.client_requests (the
 * /request form -> /api/inquiries -> processClientRequest pipeline). Read-only:
 * it reads /api/admin/client-requests, which serves Supabase with the
 * Client_Requests sheet as fallback.
 */
export default function ClientRequestsPage() {
  return (
    <>
      <AdminThemeSync />
      <ClientRequestsConsole />
    </>
  );
}
