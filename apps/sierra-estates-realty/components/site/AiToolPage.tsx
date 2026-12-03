'use client';

import React from 'react';
import Link from 'next/link';
import SiteShell from './SiteShell';
import { useSite } from '@/lib/site/SiteContext';

export default function AiToolPage({
  crumb,
  title,
  sub,
  children,
}: {
  crumb: string;
  title: string;
  sub: string;
  children: React.ReactNode;
}) {
  const { t } = useSite();

  return (
    <SiteShell active="tools">
      <header className="page-hero">
        <div className="wrap">
          <div className="crumbs">
            <Link href="/">{t('crumbHome')}</Link>
            <span className="sep">/</span>
            <Link href="/ai-engine">{t('navTools')}</Link>
            <span className="sep">/</span>
            <span>{crumb}</span>
          </div>
          <h1>{title}</h1>
          <p className="sub">{sub}</p>
        </div>
      </header>
      {children}
    </SiteShell>
  );
}
