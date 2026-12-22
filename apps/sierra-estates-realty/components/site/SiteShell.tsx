'use client';

/** Wraps a ported page in the shared nav/footer chrome and scroll effects. */
import React from 'react';
import SiteChrome, { type ActiveNav } from './SiteChrome';
import SiteFooter from './SiteFooter';
import WhatsAppConciergeFloating from './WhatsAppConciergeFloating';
import { useReveal, useCounters } from '@/lib/site/useReveal';

export default function SiteShell({
  active = null,
  children,
}: {
  active?: ActiveNav;
  children: React.ReactNode;
}) {
  useReveal([]);
  useCounters([]);

  return (
    // The active page is on the wrapper as an explicit class, so a rule can
    // target one page without :has(). The build dropped a :has(.hx) selector
    // here on 2026-12-22 and the rule never reached production (see #655).
    <div className={active ? `se-site se-active-${active}` : 'se-site'}>
      <SiteChrome active={active} />
      {children}
      <WhatsAppConciergeFloating />
      <SiteFooter />
    </div>
  );
}
