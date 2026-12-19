'use client';

/** Wraps a ported page in the shared nav/footer chrome and scroll effects. */
import React from 'react';
import SiteChrome, { type ActiveNav } from './SiteChrome';
import SiteFooter from './SiteFooter';
import WhatsAppConciergeFloating from './WhatsAppConciergeFloating';
import { useReveal, useCounters } from '@/lib/site/useReveal';

export default function SiteShell({
  active = null,
  className,
  children,
}: {
  active?: ActiveNav;
  className?: string;
  children: React.ReactNode;
}) {
  useReveal([]);
  useCounters([]);

  return (
    <div className={className ? `se-site ${className}` : 'se-site'}>
      <SiteChrome active={active} />
      {children}
      <WhatsAppConciergeFloating />
      <SiteFooter />
    </div>
  );
}
