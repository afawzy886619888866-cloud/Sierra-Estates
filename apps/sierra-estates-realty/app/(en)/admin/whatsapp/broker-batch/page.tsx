import type { Metadata } from 'next';
import BrokerBatchClient from './BrokerBatchClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Broker batch send · Sierra Estates Admin',
};

/** /admin/whatsapp/broker-batch — auth is enforced by app/(en)/admin/layout.tsx and the API route. */
export default function BrokerBatchPage() {
  return <BrokerBatchClient />;
}
