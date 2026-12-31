import type { Metadata } from 'next';

/** Arabic title for a client-rendered page that cannot export metadata itself. */
export const metadata: Metadata = {
  title: 'أضف طلبك · Sierra Estates',
  description: 'سجّل طلبك في سييرا إستيتس: النوع والمساحة والميزانية والمنطقة، ويصلك ما يطابقها.',
  alternates: { canonical: 'https://sierra-estates.net/ar/add-request' },
};

export default function ArAddRequestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
