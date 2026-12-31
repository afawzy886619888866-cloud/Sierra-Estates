import type { Metadata } from 'next';

/** Arabic title for a client-rendered page that cannot export metadata itself. */
export const metadata: Metadata = {
  title: 'فريق سييرا إستيتس · Sierra Estates',
  description: 'تعرّف على فريق سييرا إستيتس ومسارات العمل والوظائف المتاحة في الشركة.',
  alternates: { canonical: 'https://sierra-estates.net/ar/employees' },
};

export default function ArEmployeesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
