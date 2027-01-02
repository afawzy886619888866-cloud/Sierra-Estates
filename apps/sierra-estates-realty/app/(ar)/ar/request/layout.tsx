import type { Metadata } from 'next';

/**
 * The Arabic request page is a client component and cannot export metadata, so
 * it inherited the root layout's English title ("Sierra Estates - Luxury Real
 * Estate New Cairo"). This segment layout gives it an Arabic one; the other
 * eleven Arabic URLs already carry their own.
 */
export const metadata: Metadata = {
  title: 'اطلب وحدتك · Sierra Estates',
  description: 'أرسل طلبك وسيتواصل معك مستشار عقاري بسييرا إستيتس بالوحدات المطابقة لاحتياجك.',
  alternates: { canonical: 'https://sierra-estates.net/ar/request' },
};

export default function ArRequestLayout({ children }: { children: React.ReactNode }) {
  return children;
}
