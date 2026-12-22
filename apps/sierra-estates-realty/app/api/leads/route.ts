import { NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';
import { COLLECTIONS } from '@/lib/models/schema';
import { sendTelegramMessage, escapeTelegramHtml } from '@/lib/telegram';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { enqueueWhatsAppJob } from '@/lib/server/whatsapp-queue';
import { leadCreateSchema, parseRequestBody, isParseFailure } from '@/lib/server/schemas';
import { logger } from '@/lib/logger';
import { classifyProbeSubmission } from '@/lib/leads/probe-guard';

export async function POST(req: Request) {
  const rateLimitResponse = await applyRateLimit(req, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const parseResult = await parseRequestBody(req, leadCreateSchema);
    if (isParseFailure(parseResult)) return parseResult.errorResponse;

    const { name, email, phone, message, locale, zone, type, budget, intent, source } = parseResult.data;

    // The door. A submission that is our own test traffic is answered here and
    // never written to public.leads: on 2026-12-22 that table held 55 rows of
    // harness output and injection payloads, and every count taken before they
    // were found was wrong. The response says nothing about which rule fired;
    // the log keeps the reason.
    const verdict = classifyProbeSubmission({ name, phone, source });
    if (verdict.reject) {
      logger.warn(`[api/leads] rejected a submission at the door: ${verdict.reason}`);
      return NextResponse.json({ error: 'Invalid submission' }, { status: 400 });
    }

    // Canonical CRM source: the site's home hero form submits the attribution
    // token 'portal_home_inquiry'. Every web-flavored token folds into
    // 'website' so the CRM's Website source pill/filters group them, while
    // the raw token survives in origin_channel for attribution reporting.
    const WEBSITE_SOURCE_TOKENS = ['website', 'web', 'portal_home_inquiry', 'portal-home-inquiry', 'site'];
    const rawSource = (source || '').trim();
    const normalizedSource = WEBSITE_SOURCE_TOKENS.includes(rawSource.toLowerCase())
      ? 'website'
      : rawSource || 'website';

    // Construct structured summary notes
    const structuredPrefix = [
      intent ? `[Intent: ${intent.toUpperCase()}]` : null,
      zone ? `[Preferred Zone: ${zone}]` : null,
      type ? `[Property Type: ${type}]` : null,
      budget ? `[Budget: ${budget} EGP]` : null,
    ].filter(Boolean).join(' | ');

    const formattedNotes = structuredPrefix
      ? `${structuredPrefix}${message ? ` | ${message}` : ''}`
      : message || undefined;

    // 1. Add to Supabase (public.leads; `name` and the free-text message are
    //    stored as full_name / summary_notes, the table's column names).
    const now = new Date().toISOString();
    const lead = await insertRecord<{ id: string }>(COLLECTIONS.stakeholders, {
      fullName: name,
      email: email || undefined,
      phone: phone || undefined,
      summaryNotes: formattedNotes || undefined,
      status: 'new',
      // channel is the normalized intake channel and defaults to 'whatsapp';
      // a web contact form is not that, so it is set explicitly alongside the
      // raw attribution string in `source`.
      channel: 'web',
      mode: intent === 'rent' ? 'rent' : 'sale',
      source: normalizedSource,
      originChannel: rawSource && rawSource !== normalizedSource ? rawSource : undefined,
      zone: zone || locale || undefined,
      phase: 'acquisition',
      priority: 'warm',
      via: 'Website',
      interest: type || 'General Inquiry',
      capitalAllocation: budget || 'To be determined',
      locale: locale || undefined,
      aiProfiling: {
        interests: [type || 'General Inquiry'],
        topMatches: [],
        lastAnalyzedAt: now,
      },
      automation: {
        followupReminderEnabled: true,
        interactionFrequency: 'medium',
      },
      createdAt: now,
      updatedAt: now,
    });

    // 2. Send Telegram Notification
    const text = `
<b>🚀 New Inquiry - Sierra Estates Concierge</b>
<b>Name:</b> ${escapeTelegramHtml(name)}
<b>Phone:</b> ${escapeTelegramHtml(phone || 'n/a')}
<b>Email:</b> ${escapeTelegramHtml(email || 'n/a')}
<b>Intent:</b> ${escapeTelegramHtml((intent || 'Inquiry').toUpperCase())}
<b>Zone:</b> ${escapeTelegramHtml(zone || 'Any')}
<b>Type:</b> ${escapeTelegramHtml(type || 'Any')}
<b>Budget:</b> ${escapeTelegramHtml(budget ? `${budget} EGP` : 'Not specified')}
<b>Message:</b> ${escapeTelegramHtml(message || 'n/a')}
    `.trim();

    await sendTelegramMessage(text);

    // 3. Notify the agency owner via WhatsApp (queued, drained by the existing dispatch cron)
    const notifyNumber = process.env.LEAD_NOTIFY_WHATSAPP_NUMBER;
    if (notifyNumber) {
      try {
        await enqueueWhatsAppJob({
          purpose: 'general-outreach',
          toPhone: notifyNumber,
          body: `🚀 New Lead from sierra-estates.net\n👤 Name: ${name}\n📱 Phone: ${phone ?? 'n/a'}\n📧 Email: ${email ?? 'n/a'}\n🎯 Intent: ${(intent || 'Inquiry').toUpperCase()}\n📍 Zone: ${zone || 'Any'}\n🏠 Type: ${type || 'Any'}\n💰 Budget: ${budget ? `${budget} EGP` : 'Not specified'}\n📝 Message: ${message ?? 'n/a'}`,
          leadId: lead.id,
        });
      } catch (error) {
        logger.error('Failed to enqueue lead WhatsApp notification:', error);
      }
    }

    return NextResponse.json({ success: true, id: lead.id });
  } catch (error) {
    logger.error("Lead submission error:", error);
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
  }
}
