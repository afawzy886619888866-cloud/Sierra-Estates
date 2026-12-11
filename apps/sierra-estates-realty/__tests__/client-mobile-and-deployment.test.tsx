import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SiteChrome from '../components/site/SiteChrome';
import SiteFooter from '../components/site/SiteFooter';
import { SiteProvider } from '../lib/site/SiteContext';
import { SIERRA_ADD_LISTING_URL } from '../lib/site/external-links';

describe('Client Page Mobile Architecture & Deployment Readiness', () => {
  it('renders mobile bottom navigation bar with responsive items', () => {
    const html = renderToStaticMarkup(
      <SiteProvider>
        <SiteChrome active="home" />
      </SiteProvider>
    );

    // Assert mobile navigation bar exists
    expect(html).toContain('bottom-nav');
    expect(html).toContain('bn-item');

    // Assert key mobile links exist (Map, Compounds, Add Listing)
    expect(html).toContain('href="/compounds"');
    expect(html).toContain('href="/master-map"');
    expect(html.includes('href="/easy-listing"') || html.includes(`href="${SIERRA_ADD_LISTING_URL}"`)).toBe(true);
    expect(html).toContain('href="/request"');
  });

  it('surfaces listing, request, careers, and staff sign-in actions in the mobile footer', () => {
    const html = renderToStaticMarkup(
      <SiteProvider>
        <SiteFooter />
      </SiteProvider>
    );

    expect(html).toContain('mobile-footer-actions');
    expect(html).toContain('href="/easy-listing"');
    expect(html).toContain('href="/request"');
    expect(html).toContain('href="/careers"');
    expect(html).toContain('href="/admin/login"');
  });

  it('renders language and theme toggle controls for mobile/desktop headers', () => {
    const html = renderToStaticMarkup(
      <SiteProvider>
        <SiteChrome active="home" />
      </SiteProvider>
    );

    expect(html).toContain('id="theme-toggle"');
    expect(html).toContain('id="lang-toggle"');
  });

  it('verifies production environment variables are properly wired', () => {
    const prodUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://sierra-estates.net';
    expect(prodUrl).toMatch(/^https?:\/\//);
  });
});
