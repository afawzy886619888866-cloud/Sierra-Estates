import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import '../console-header.css';
import './whatsapp-lines.css';
import ClientFollowupConsole from '@/components/admin/command-center/ClientFollowupConsole';

export const metadata = {
  title: 'Client Follow-up · Sierra Estates Command Center',
  description: 'كل عميل، وحدة منشورة، رسالة واحدة في الأسبوع — والاعتماد قبل الإرسال.',
};

export const dynamic = 'force-dynamic';

/**
 * CLIENT FOLLOW-UP — the approval desk for the daily client message.
 *
 * The plan itself is built from the database by /api/cron/client-followup (see
 * lib/server/client-followup). This page only decides yes or no: Hermes is
 * served approved rows and nothing else.
 */
export default function ClientFollowupPage() {
  return (
    <>
      <ClientFollowupConsole />
    </>
  );
}
