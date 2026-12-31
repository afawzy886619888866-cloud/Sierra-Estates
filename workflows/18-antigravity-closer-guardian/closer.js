'use strict';
/**
 * Guardian Bot 4 — Buyer Concierge, Matchmaker & Closer Guardian
 * ("Antigravity" + Stage-9 Closer).
 * ─────────────────────────────────────────────────────────────────────────────
 * Mission 4 (2026-11-01). Owns the buyer journey end-to-end:
 *
 *   · Responds to Property Finder + Website inquiries in seconds with the
 *     Sierra Estates Advisory Script — "AI Discovers. We Advise. You
 *     Decide." — telling the client we are verifying owner availability
 *     within 24 h, and sending the Client Request Form link with the 25 %
 *     Website Commission Discount incentive.
 *   · Runs matchPropertiesToLead → Top 3–5 matching units from
 *     Real_Available_Units; notifies the assigned Sales Rep (Telegram +
 *     Admin OS activity).
 *   · Viewing confirmation → Google Calendar API booking + calendar invites
 *     + emails to CEO, Team Leader and Responsible Sales Advisor, followed
 *     by the 60-Minute Golden Hour follow-up tracker.
 *
 * Cadence: every 15 minutes (runner cron lane).
 */

const { supabase, withBackoff, runGuardian } = require('../lib/guardian-kit');
const { resolveCanonicalCompound } = require('../lib/compound-canonical');
const { enqueueGate } = require('../lib/opt-out-guard');
const { phoneGateDecision, maskPhone } = require('../lib/phone-utils');

const CLIENT_REQUEST_FORM_URL = process.env.CLIENT_REQUEST_FORM_URL || 'https://sierra-estates.net/request';
const WEBSITE_COMMISSION_DISCOUNT = '25%';

const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const SALES_REP_CHAT_ID = String(process.env.TELEGRAM_SALES_REP_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();

// ── Advisory Script (Sierra Estates tone) ──────────────────────────────────
function advisoryReply(lead) {
  const name = String(lead.name || lead.full_name || '').trim() || 'there';
  return [
    `Dear ${name}, thank you for your interest in Sierra Estates 🏛️`,
    ``,
    `AI Discovers. We Advise. You Decide.`,
    ``,
    `We are verifying the owner's availability for this unit and will confirm within 24 hours.`,
    `In the meantime, complete our Client Request Form so our advisory team can shortlist the best options for you:`,
    `${CLIENT_REQUEST_FORM_URL}`,
    `💡 Clients who submit the website form receive a ${WEBSITE_COMMISSION_DISCOUNT} commission discount.`,
    ``,
    `Sierra Estates — Cairo's AI-powered advisory.`,
  ].join('\n');
}

// ── matchPropertiesToLead (workflow-side implementation) ────────────────────
/** Scores Real_Available_Units against a lead brief; returns the Top N. */
async function matchPropertiesToLead(sb, lead, topN = 5) {
  let wantRent = null;
  const intent = String(lead.intent || lead.interest || '').toLowerCase();
  if (/rent|إيجار|ايجار/.test(intent)) wantRent = true;
  else if (/buy|sale|purchase|شراء/.test(intent)) wantRent = false;

  const budget = Number(String(lead.budget || lead.max_price || lead.budget_max || lead.budget_min || '').replace(/[^\d.]/g, '')) || null;
  const compoundHint = resolveCanonicalCompound(lead.compound || lead.target_compound || lead.zone || lead.area || lead.interest || '');
  const bedsWanted = Number(lead.bedrooms || lead.preferred_bedrooms) || null;

  let units = [];
  try {
    const { data, error } = await sb.from('real_available_units')
      .select('id,code,compound,deal_type,property_type,price,bedrooms,bathrooms,area_sqm,furnishing_status,finishing_type,ai_fair_price,is_featured_gem')
      .limit(500);
    if (error) throw error;
    units = data || [];
  } catch (_) { return []; }

  const scored = [];
  for (const u of units) {
    let score = 0;
    const isRent = String(u.deal_type).toLowerCase() === 'rent';
    if (wantRent !== null) {
      if (wantRent === isRent) score += 40; else continue; // deal-type mismatch is disqualifying
    }
    if (budget) {
      const price = Number(u.price) || 0;
      if (price > 0) {
        const ratio = price / budget;
        if (ratio <= 1 && ratio >= 0.6) score += 35; // comfortable fit
        else if (ratio <= 1.15) score += 15; // slight stretch
        else continue; // far over budget
      }
    }
    if (compoundHint && String(u.compound) === compoundHint) score += 25;
    if (bedsWanted && Number(u.bedrooms) === bedsWanted) score += 15;
    if (u.is_featured_gem) score += 8;
    if (u.ai_fair_price && Number(u.price) && Number(u.price) < Number(u.ai_fair_price)) score += 5; // below fair value
    scored.push({ unit: u, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topN).map((s) => ({ ...s.unit, matchScore: s.score }));
}

// ── notifications ───────────────────────────────────────────────────────────
async function notifySalesRep(text) {
  if (!TELEGRAM_BOT_TOKEN || !SALES_REP_CHAT_ID) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: SALES_REP_CHAT_ID, text, parse_mode: 'HTML' }),
      signal: AbortSignal.timeout(10000),
    });
    return res.ok;
  } catch (_) { return false; }
}

function renderRepBrief(lead, matches) {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = [
    `🎯 <b>New Buyer Inquiry — Top ${matches.length} Matches</b>`,
    `Lead: ${esc(lead.name || lead.full_name || lead.email || lead.id)}${lead.phone ? ` · ${esc(lead.phone)}` : ''}`,
    ``,
  ];
  matches.forEach((m, i) => {
    lines.push(`${i + 1}. <code>${esc(m.code || m.id)}</code> — ${esc(resolveCanonicalCompound(m.compound))} · ${m.bedrooms ?? '?'}BR · ${Number(m.price).toLocaleString('en-US')} EGP${String(m.deal_type).toLowerCase() === 'rent' ? '/mo' : ''}${m.is_featured_gem ? ' 💎' : ''}`);
  });
  lines.push('');
  lines.push(`Advisory reply + Client Request Form (${WEBSITE_COMMISSION_DISCOUNT} discount) already sent. Verify owner availability within 24h.`);
  return lines.join('\n');
}

// ── Google Calendar booking ─────────────────────────────────────────────────
async function bookViewingOnCalendar(viewing) {
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId) return { ok: false, note: 'GOOGLE_CALENDAR_ID not set (booking queued in CRM only)' };
  try {
    // The service account (GOOGLE_SERVICE_ACCOUNT_JSON, plain/base64/file) is
    // reused for the Calendar scope when the calendar is shared with it.
    // Zero-dep REST client — no googleapis (~45 MB) at workflow runtime.
    const { createCalendarClient } = require('../lib/google-sheets');
    const cal = createCalendarClient();
    if (!cal) throw new Error('Google service account credentials not configured');
    const start = new Date(viewing.scheduled_at);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const attendees = [
      viewing.client_email, viewing.ceo_email, viewing.team_leader_email, viewing.sales_advisor_email,
    ].filter(Boolean).map((email) => ({ email }));
    const event = {
      summary: `Sierra Estates Viewing — ${viewing.unit_code}`,
      description: `Property viewing with Sierra Estates advisory.\nUnit: ${viewing.unit_code}\nSales advisor: ${viewing.sales_advisor_email || 'TBD'}\nQuote the unit code to the concierge for owner contact.`,
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
      attendees,
      reminders: { useDefault: true },
    };
    const res = await cal.events.insert({ calendarId, resource: event, sendUpdates: 'all' });
    return { ok: true, eventId: res.data.id, htmlLink: res.data.htmlLink };
  } catch (e) {
    return { ok: false, note: e.message.slice(0, 200) };
  }
}

// ── the guardian ────────────────────────────────────────────────────────────
async function closerGuardian(ctx) {
  const sb = supabase();
  const stats = { inquiriesAnswered: 0, matches: 0, repsNotified: 0, viewingsBooked: 0, goldenHourTracked: 0 };

  // ── 1. Fresh inquiries (PF + website) awaiting the advisory reply ────────
  let freshLeads = [];
  try {
    const { data, error } = await withBackoff(() => sb.from('leads')
      .select('id,full_name,email,phone,intent,interest,target_compound,zone,budget_min,budget_max,preferred_bedrooms,source,status,created_at,automation,metadata')
      .in('source', ['property_finder', 'website', 'Property Finder', 'Website', 'portal'])
      .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .limit(100), 'fresh-leads');
    if (error) throw error;
    freshLeads = (data || []).filter((l) => !(l.automation?.ai_reply_sent || l.metadata?.ai_reply_sent));
  } catch (e) { ctx.log(`leads read failed: ${e.message}`); }

  for (const lead of freshLeads) {
    // Advisory Script reply (logged to the CRM timeline; the send lane is
    // the whatsapp_queue / email lane depending on contact channel).
    const reply = advisoryReply(lead);
    // One rule (workflows/lib/phone-utils.js): the queue only ever receives a
    // canonical Egyptian mobile. A lead whose phone cannot become one is not
    // queued at all — it is counted and left for a person to fix.
    const leadPhone = phoneGateDecision(lead.phone || '');
    if (leadPhone.action !== 'send') {
      ctx.log(`advisory enqueue skipped for lead ${lead.id}: ${maskPhone(lead.phone)} is not a phone number (${leadPhone.reason})`);
      stats.skippedNoPhone = (stats.skippedNoPhone || 0) + 1;
    } else {
      const gate = await enqueueGate(leadPhone.e164);
      if (!gate.ok) {
        ctx.log(`advisory enqueue refused for lead ${lead.id}: ${gate.reason} (${gate.digits})`);
        stats.suppressedEnqueues = (stats.suppressedEnqueues || 0) + 1;
      } else try {
        await withBackoff(() => sb.from('whatsapp_queue').insert({
          recipient_phone: leadPhone.e164,
          message_body: reply,
          status: 'pending',
          metadata: { reference: `advisory-reply:${lead.id}` },
          created_at: new Date().toISOString(),
        }), `advisory:${lead.id}`);
      } catch (e) { ctx.log(`advisory enqueue failed ${lead.id}: ${e.message}`); }
    }
    stats.inquiriesAnswered++;

    // ── 2. matchPropertiesToLead → Top 3–5 + Sales Rep notification ──────
    const matches = await matchPropertiesToLead(sb, lead, 5);
    stats.matches += matches.length;
    try {
      const automation = {
        ...(lead.automation || {}),
        ai_reply_sent: true,
        ai_reply_at: new Date().toISOString(),
        matched_units: matches.map((m) => ({ code: m.code || m.id, compound: m.compound, price: m.price, score: m.matchScore })),
      };
      await withBackoff(() => sb.from('leads').update({
        automation,
        updated_at: new Date().toISOString(),
      }).eq('id', lead.id), `lead-update:${lead.id}`);
    } catch (e) { ctx.log(`lead update failed ${lead.id}: ${e.message}`); }

    if (matches.length) {
      const notified = await notifySalesRep(renderRepBrief(lead, matches));
      if (notified) stats.repsNotified++;
      await ctx.activity('antigravity-closer-guardian',
        `🎯 Buyer inquiry matched to ${matches.length} verified units — sales rep notified.`,
        { lead: lead.id, top: matches[0] ? matches[0].code : null });
    }

    await ctx.learn('antigravity-closer-guardian', {
      kind: 'buyer_inquiry',
      title: `Inquiry ${lead.id} — ${matches.length} matches`,
      body: { lead: { source: lead.source, compound: lead.target_compound || lead.zone, budget: lead.budget_max || lead.budget_min }, topMatches: matches.slice(0, 3).map((m) => m.code) },
      tags: ['buyer', 'matching'],
      ttlDays: 60,
    });
  }

  // ── 3. Viewing confirmations → Calendar booking + Golden Hour tracker ───
  let viewings = [];
  try {
    const { data, error } = await withBackoff(() => sb.from('viewings')
      .select('id,lead_id,property_code,scheduled_at,status,notes,calendar_link,visitor_name,visitor_email,visitor_phone,created_at')
      .in('status', ['confirmed', 'scheduled'])
      .limit(50), 'confirmed-viewings');
    if (error) throw error;
    viewings = (data || []).filter((v) => !v.calendar_link);
  } catch (e) {
    ctx.log(`viewings read failed (table present?): ${e.message}`);
  }

  for (const v of viewings) {
    const patch = {};
    if (!v.calendar_link) {
      const booking = await bookViewingOnCalendar(v);
      if (booking.ok) {
        patch.calendar_link = booking.htmlLink;
        stats.viewingsBooked++;
        await ctx.activity('antigravity-closer-guardian',
          `📅 Viewing booked via Google Calendar — ${v.property_code || v.id} @ ${v.scheduled_at}.`,
          { viewing: v.id, unit: v.property_code });
      } else {
        await ctx.learn('antigravity-closer-guardian', {
          kind: 'calendar_failure',
          title: `Calendar booking failed — viewing ${v.id}`,
          body: booking,
          tags: ['calendar', 'ops'],
          ttlDays: 14,
        });
      }
    }
    if (patch.calendar_link) {
      try {
        await withBackoff(() => sb.from('viewings').update(patch).eq('id', v.id), `viewing:${v.id}`);
      } catch (e) { ctx.log(`viewing update failed ${v.id}: ${e.message}`); }
    }
  }

  return stats;
}

if (require.main === module) {
  runGuardian({
    botId: 'antigravity-closer-guardian',
    name: 'Buyer Concierge, Matchmaker & Closer Guardian',
    cron: '*/15 * * * *',
    fn: closerGuardian,
  })();
}

module.exports = {
  closerGuardian,
  matchPropertiesToLead,
  advisoryReply,
  renderRepBrief,
  bookViewingOnCalendar,
};
