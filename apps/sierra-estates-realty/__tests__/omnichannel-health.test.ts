/**
 * @file omnichannel-health.test.ts
 * @description Integration test verifying Omnichannel Health Dashboard and Telemetry
 * under MCD Milestone M14 (card_c4c33a1434).
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HealthView from '../app/admin/views/HealthView';
import { GET as getHealth } from '../app/api/health/route';

// Mock Supabase admin
jest.mock('@/lib/supabase', () => ({
  getSupabaseAdmin: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn().mockResolvedValue({
        count: 42,
        error: null,
      }),
    })),
  })),
}));

// Mock Memory Engine
jest.mock('@sierra-estates/memory-engine', () => ({
  brainRAG: {
    getActiveGoal: jest.fn().mockReturnValue('Operational'),
    vaultCache: new Map([['doc1', {}], ['doc2', {}]]),
  },
}));

describe('Omnichannel Health & Telemetry Integration', () => {
  describe('1. HealthView Omnichannel UI Components', () => {
    it('renders WhatsApp, Telegram, and Master Excel subsystems in English', () => {
      const html = renderToStaticMarkup(React.createElement(HealthView, { lang: 'en' }));

      // Subsystems render, but claim nothing they have not measured.
      expect(html).toContain('WhatsApp Cloud Gateway');
      expect(html).toContain('Telegram Agent Relay');
      expect(html).toContain('Master Excel 2-Way Sync Engine');
      expect(html).toContain('UNPROBED');
      expect(html).not.toContain('August Owners &amp; Concierge Ingest verified');
      expect(html).not.toContain('Cache Hit Ratio');

      // Working features under PropTech Agent Fleet
      expect(html).toContain('August Owners WhatsApp Group Ingestion &amp; Slot-Filling');
      expect(html).toContain('Telegram Lead Bot &amp; Instant Deal Notification Relay');
      expect(html).toContain('Master Excel 2-Way Sync Engine with Synced Inventory');
    });

    it('renders cleanly in Arabic without throwing', () => {
      const html = renderToStaticMarkup(React.createElement(HealthView, { lang: 'ar' }));
      expect(html).toContain('حالة وصحة النظام');
      expect(html).toContain('التطبيقات والخدمات العاملة');
      expect(html).toContain('البنية التحتية والشبكات');
    });
  });

  describe('2. /api/health Omnichannel Telemetry Endpoint', () => {
    it('returns omnichannel status and component telemetry', async () => {
      const response = await getHealth();
      expect(response.status).toBe(200);

      const data = await response.json();
      // `ready` is the narrow claim (the site is serving and the DB answered).
      // `status` is the broad one and must be allowed to say degraded.
      expect(data.ready).toBe(true);
      expect(['healthy', 'degraded']).toContain(data.status);
      expect(data.components).toBeDefined();

      const { omnichannel } = data.components;
      expect(omnichannel).toBeDefined();
      expect(['healthy', 'degraded', 'not_configured']).toContain(omnichannel.status);

      // WhatsApp telemetry is derived from configuration and a live probe, not
      // hardcoded. With no gateway env in the test process it must say so.
      expect(omnichannel.whatsapp).toBeDefined();
      expect(omnichannel.whatsapp.configured).toBe(false);
      expect(omnichannel.whatsapp.gateway).toBe('not_configured');
      expect(omnichannel.whatsapp.webhookVerified).toBe(false);
      expect(omnichannel.whatsapp.augustOwnersIngest).toBe('inactive');

      // Telegram: configured flag is real; the relay is never claimed as active
      // without a probe.
      expect(omnichannel.telegram).toBeDefined();
      expect(omnichannel.telegram.channelRelay).not.toBe('active');

      // Master Excel Sync Telemetry follows the env, not a constant.
      expect(omnichannel.excelSync).toBeDefined();
      expect(omnichannel.excelSync.mode).toBe('two-way-sync');
      expect(omnichannel.excelSync.status).toBe(
        omnichannel.excelSync.configured ? 'ready' : 'not_configured',
      );

      // The overall status must degrade when the messaging lane is not
      // configured, instead of reporting everything green.
      expect(data.status).toBe('degraded');
    });
  });
});
