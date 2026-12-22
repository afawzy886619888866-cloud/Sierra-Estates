/**
 * Phase-2 contract (2026-12-04): the owner-approved EXACT first reply for
 * incoming client leads (Property Finder inquiries + direct WhatsApp
 * inquiries).
 *
 * The copy is compliance-sensitive (20% service discount claim, 300-agency /
 * 300-freelancer network claim, request-form URL). It is asserted
 * character-for-character so any accidental drift — including a URL change —
 * fails CI. Only an explicit owner instruction may change it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  APPROVED_FIRST_REPLY_AR,
  REQUEST_FORM_URL,
  approvedFirstReply,
} from '@/lib/server/approved-first-reply';

/** The approved text, verbatim from the owner (2026-12-04 brief). */
const OWNER_APPROVED_COPY = `مساء الخير يا فندم، شكراً لتواصلك مع Sierra Estates.
تم التواصل مع المالك بالفعل للتأكيد على إتاحة الوحدة وتنسيق أقرب ميعاد للمعاينة يناسب حضرتك، وهيتم الرد على حضرتك في أسرع وقت.

وحتى نضمن لحضرتك أفضل نتيجة، بنستأذنك تسجل تفاصيل طلبك بالكامل معانا على الرابط ده: https://sierra-estates.net/request
وبتسجيلك ده هتحصل فوراً على خصم 20% على أي خدمة تُقدَّم من خلالنا.

الخطوة دي بتساعدنا نوفر لحضرتك الأفضل، لأننا بنعتمد على الذكاء الاصطناعي (AI) وشبكة تعاون بتضم أكتر من 300 شركة تسويق عقاري و300 فري لانس بروكر، وده بيخلينا نمتلك أكبر مخزون (Inventory) للإيجار والريسيل في التجمع الخامس بالكامل، وبتطلّعاتنا لحضرتك إنك تحصل على أفضل وحدة بأفضل قيمة وفق احتياج حضرتك وفي أسرع وقت.`;

describe('approved-first-reply — exact owner copy', () => {
  it('matches the owner-approved text character-for-character', () => {
    expect(APPROVED_FIRST_REPLY_AR).toBe(OWNER_APPROVED_COPY);
  });

  it('carries the verified request-form URL and the approved claims', () => {
    expect(REQUEST_FORM_URL).toBe('https://sierra-estates.net/request');
    expect(APPROVED_FIRST_REPLY_AR).toContain(REQUEST_FORM_URL);
    expect(APPROVED_FIRST_REPLY_AR).toContain('تم التواصل مع المالك بالفعل');
    expect(APPROVED_FIRST_REPLY_AR).toContain('خصم 20%');
    expect(APPROVED_FIRST_REPLY_AR).toContain('300 شركة تسويق عقاري');
    expect(APPROVED_FIRST_REPLY_AR).toContain('التجمع الخامس');
    // The approved copy is plain text: no markdown emphasis characters that
    // WhatsApp would render, and no placeholder brackets left behind.
    expect(APPROVED_FIRST_REPLY_AR).not.toMatch(/[*_[\]{}]/);
  });

  it('routes Arabic leads to the approved copy and leaves other languages on the brand greeting', () => {
    expect(approvedFirstReply('ar')).toBe(APPROVED_FIRST_REPLY_AR);
    expect(approvedFirstReply('en')).toBeNull();
  });
});

describe('Laila intake (direct WhatsApp inquiries) uses the approved greeting', () => {
  it('the Arabic intake greeting is the approved first reply', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'lib', 'services', 'LailaLeadIntakeService.ts'),
      'utf8',
    );
    expect(source).toContain("ar: APPROVED_FIRST_REPLY_AR");
    expect(source).toContain("from '@/lib/server/approved-first-reply'");
  });
});

// ── PF webhook wiring: Arabic leads enqueue the approved copy verbatim ──────

const mockUpsertRecord = jest.fn().mockResolvedValue({ id: 'lead-row-1' });
const mockUpdateRecord = jest.fn().mockResolvedValue({});
const mockListRecords = jest.fn().mockResolvedValue([]);
const mockEnqueueWhatsAppJob = jest.fn().mockResolvedValue('job-77');
const mockClaimEligibleNumber = jest.fn().mockResolvedValue(null);
const mockGenerateLeadGreeting = jest.fn().mockResolvedValue({
  body: 'Welcome to Sierra Estates',
  source: 'template',
});
let greetingLanguage = 'ar';

jest.mock('@sierra-estates/db', () => ({
  upsertRecord: (...a: unknown[]) => mockUpsertRecord(...a),
  updateRecord: (...a: unknown[]) => mockUpdateRecord(...a),
  listRecords: (...a: unknown[]) => mockListRecords(...a),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('@/lib/server/webhook-auth', () => ({
  verifyHmacSignature: () => null,
}));
jest.mock('@/lib/server/whatsapp-queue', () => ({
  enqueueWhatsAppJob: (...a: unknown[]) => mockEnqueueWhatsAppJob(...a),
  claimEligibleNumber: (...a: unknown[]) => mockClaimEligibleNumber(...a),
  DEFAULT_OUTREACH_CONFIG: {},
}));
jest.mock('@/lib/server/twilio-client', () => ({
  sendWhatsApp: jest.fn(),
  getTwilioStatusCallbackUrl: () => undefined,
}));
jest.mock('@/lib/server/pf-lead-greeting', () => ({
  generateLeadGreeting: (...a: unknown[]) => mockGenerateLeadGreeting(...a),
}));
jest.mock('@/lib/server/whatsapp-language', () => ({
  resolveGreetingLanguage: () => greetingLanguage,
}));
jest.mock('@/lib/server/p0-inbound-dispatch', () => ({
  dispatchP0InboundToWorkflowRunner: jest.fn().mockResolvedValue(undefined),
}));

import { POST as pfWebhookPost } from '../app/(en)/api/webhooks/property-finder/route';

function leadCreatedRequest(phone: string) {
  return new NextRequest('https://sierra-estates.net/api/webhooks/property-finder', {
    method: 'POST',
    body: JSON.stringify({
      id: `evt-${phone}`,
      type: 'lead.created',
      timestamp: '2026-12-04T09:00:00Z',
      entity: { id: `pf-lead-${phone}`, type: 'lead' },
      payload: {
        channel: 'whatsapp',
        entityType: 'listing',
        status: 'sent',
        sender: {
          name: 'Omar Hassan',
          contacts: [
            { type: 'phone', value: phone },
            { type: 'email', value: 'omar@example.com' },
          ],
        },
        listing: { id: '01JNT5', reference: 'MI-S-3S-48M' },
      },
    }),
  });
}

describe('POST /api/webhooks/property-finder — approved first reply routing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    greetingLanguage = 'ar';
  });

  it('enqueues the approved copy VERBATIM for Arabic (+20) leads — never AI-regenerated', async () => {
    const res = await pfWebhookPost(leadCreatedRequest('+201012345678'));
    expect(res.status).toBe(200);
    expect(mockEnqueueWhatsAppJob).toHaveBeenCalledTimes(1);
    expect(mockEnqueueWhatsAppJob).toHaveBeenCalledWith(
      expect.objectContaining({
        toPhone: '+201012345678',
        body: APPROVED_FIRST_REPLY_AR,
        metadata: expect.objectContaining({
          priority: 'P0_INBOUND',
          language: 'ar',
          greetingSource: 'approved-template',
        }),
      }),
    );
    // The compliance copy must bypass the AI copywriter entirely.
    expect(mockGenerateLeadGreeting).not.toHaveBeenCalled();
  });

  it('keeps the AI/template greeting path for non-Arabic leads', async () => {
    greetingLanguage = 'en';
    const res = await pfWebhookPost(leadCreatedRequest('+441234567890'));
    expect(res.status).toBe(200);
    expect(mockGenerateLeadGreeting).toHaveBeenCalledTimes(1);
    expect(mockEnqueueWhatsAppJob).toHaveBeenCalledWith(
      expect.objectContaining({
        body: 'Welcome to Sierra Estates',
        metadata: expect.objectContaining({ greetingSource: 'template' }),
      }),
    );
  });
});
