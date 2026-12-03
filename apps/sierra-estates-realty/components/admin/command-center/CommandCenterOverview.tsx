'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  LayoutDashboard,
  Kanban,
  Building2,
  Users,
  MessageSquare,
  Bot,
  Briefcase,
  Monitor,
  RefreshCw,
} from 'lucide-react';

interface OverviewMetrics {
  listingsCount: number;
  leadsCount: number;
  dealsCount: number;
  applicantsCount: number;
  activeBots: number;
  pipelineValueEgp: number;
}

const NAV_LINKS = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboard },
  { href: '/admin/pipeline', label: 'CRM Pipeline', icon: Kanban },
  { href: '/admin/properties', label: 'Properties Inventory', icon: Building2 },
  { href: '/admin/leads', label: 'Leads & Matchmaker', icon: Users },
  { href: '/admin/whatsapp', label: 'WhatsApp Station', icon: MessageSquare },
  { href: '/admin/bots', label: 'AI COO & Bots', icon: Bot },
  { href: '/admin/applicants', label: 'Applicants', icon: Briefcase },
  { href: '/admin/console', label: 'Full Intelligence OS', icon: Monitor },
];

export default function CommandCenterOverview() {
  const [metrics, setMetrics] = useState<OverviewMetrics>({
    listingsCount: 28,
    leadsCount: 14,
    dealsCount: 9,
    applicantsCount: 6,
    activeBots: 10,
    pipelineValueEgp: 245000000,
  });
  const [loading, setLoading] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.metrics) setMetrics(json.metrics);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  return (
    <div className="dg-root">
      <aside className="dg-side">
        <div className="dg-brand">
          <div className="dg-brand-ring">
            <span style={{ fontWeight: 900, color: '#f1c40f' }}>S</span>
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>SIERRA ESTATES</div>
            <div style={{ fontSize: 11, color: '#a0b0c0' }}>Command Center 3.0</div>
          </div>
        </div>

        <nav style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {NAV_LINKS.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/admin';
            return (
              <Link
                key={item.href}
                href={item.href}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: active ? 'rgba(241, 196, 15, 0.14)' : 'transparent',
                  border: active ? '1px solid rgba(241, 196, 15, 0.45)' : '1px solid transparent',
                  color: active ? '#f1c40f' : '#eaf4ff',
                  fontSize: 13.5,
                  fontWeight: active ? 700 : 500,
                }}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <main style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 22 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: '#00d2ff', textTransform: 'uppercase', letterSpacing: '.12em' }}>
              Executive Operations Cockpit
            </div>
            <h1 style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 800 }}>
              Sierra Estates Unified Command Center
            </h1>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="cc-glass"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '9px 14px',
              borderRadius: 12,
              color: '#f5d77f',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Syncing…' : 'Sync Telemetry'}</span>
          </button>
        </header>

        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
          {[
            { label: 'Verified Inventory', value: metrics.listingsCount, accent: '#00d2ff', href: '/admin/properties' },
            { label: 'Active Buyer Leads', value: metrics.leadsCount, accent: '#f1c40f', href: '/admin/leads' },
            { label: 'Pipeline Deals', value: metrics.dealsCount, accent: '#2ecc71', href: '/admin/pipeline' },
            { label: 'AI Fleet Active', value: `${metrics.activeBots} / 10`, accent: '#34d399', href: '/admin/bots' },
            { label: 'Pipeline Volume', value: `${Math.round(metrics.pipelineValueEgp / 1_000_000)}M EGP`, accent: '#e9c176', href: '/admin/pipeline' },
            { label: 'Talent Applicants', value: metrics.applicantsCount, accent: '#60a5fa', href: '/admin/applicants' },
          ].map((card) => (
            <Link key={card.label} href={card.href} className="cc-glass" style={{ padding: 18, display: 'block' }}>
              <div style={{ fontSize: 12, color: '#a0b0c0' }}>{card.label}</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: card.accent, marginTop: 6, fontFamily: 'var(--font-mono)' }}>
                {card.value}
              </div>
            </Link>
          ))}
        </section>

        <section className="cc-glass" style={{ padding: 20 }}>
          <h2 style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 700 }}>Command Modules</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            {NAV_LINKS.slice(1).map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(212,175,55,0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <Icon className="w-5 h-5 text-[#d4af37]" />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{item.label}</div>
                    <div style={{ fontSize: 12, color: '#a0b0c0' }}>Open workspace →</div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
