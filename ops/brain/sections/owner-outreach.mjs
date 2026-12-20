/**
 * Section: Owner outreach — who we contacted, who answered, what came in.
 *
 * Every number is one query against one table; the filter is printed next to
 * the number so it can be re-run by hand. No phone numbers are printed — the
 * brief is counts only, so an owner's contact detail never travels in a report.
 *
 * What each number means (and does not mean):
 *   sends            owner_outreach_log, dry_run=false. Migration 033 writes a
 *                    row only for a real dispatch, so this is sends-only by
 *                    construction, not a queued or attempted count.
 *   contacted total  owner_outreach_claims: one row per phone ever contacted
 *                    (migration 045 primary key), so it cannot double count.
 *   replies          an inbound WhatsApp message from a phone that is in the
 *                    outreach claims table, within the window. That is the
 *                    strongest link the data supports: the gateway records
 *                    inbound messages in owner_inbound_events, and the claims
 *                    table is what proves we had contacted that number.
 *                    It counts owners who wrote back, not "positive" replies —
 *                    nothing in the system classifies an owner reply's intent.
 *   units came in    owner_listing_intakes rows created in the window: an owner
 *                    offered a unit. Split by state so "came in" is not
 *                    confused with "is live".
 */

function isoHoursAgo(now, hours) {
  return new Date(now.getTime() - hours * 3600 * 1000).toISOString();
}

/** PostgREST in-list for phone lookups, chunked so the URL stays sane. */
function inList(values, size = 40) {
  const chunks = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}

export default {
  id: 'owner-outreach',
  title: 'Owner outreach',
  needs: ['owner_outreach_log', 'owner_outreach_claims', 'owner_inbound_events', 'owner_listing_intakes'],

  async run(ctx) {
    const { reader, now } = ctx;
    const since24 = isoHoursAgo(now, 24);
    const since7d = isoHoursAgo(now, 24 * 7);
    const metrics = [];
    const notes = [];
    const failed = [];

    // ── sends in the last 24h ────────────────────────────────────────────────
    const sends = await reader.count('owner_outreach_log', {
      filter: `dry_run=is.false&sent_at=gte.${since24}`,
    });
    if (sends.ok) {
      metrics.push({
        key: 'owner.sends_24h',
        label: 'Owners contacted, last 24h',
        value: sends.count,
        prov: 'owner_outreach_log count, dry_run=false, sent_at >= 24h ago',
      });
    } else failed.push(`owner_outreach_log — ${sends.error}`);

    // ── total owners contacted (all time) ────────────────────────────────────
    const claims = await reader.count('owner_outreach_claims', { select: 'phone' });
    if (claims.ok) {
      metrics.push({
        key: 'owner.contacted_total',
        label: 'Owners contacted, all time',
        value: claims.count,
        prov: 'owner_outreach_claims count (one row per phone ever contacted)',
      });
    } else failed.push(`owner_outreach_claims — ${claims.error}`);

    // ── sends and replies over 7 days ────────────────────────────────────────
    const sentRows = await reader.rows('owner_outreach_log', {
      select: 'phone',
      filter: `dry_run=is.false&sent_at=gte.${since7d}`,
      limit: 5000,
    });
    const inboundRows = await reader.rows('owner_inbound_events', {
      select: 'sender',
      filter: `source=eq.whatsapp&received_at=gte.${since7d}`,
      limit: 5000,
    });

    if (sentRows.ok && inboundRows.ok) {
      const contacted = new Set(sentRows.rows.map((r) => String(r.phone || '').trim()).filter(Boolean));
      const senders = [...new Set(inboundRows.rows.map((r) => String(r.sender || '').trim()).filter(Boolean))];

      // Only count a sender as a reply when we had contacted that number.
      let replied = [];
      for (const chunk of inList(senders)) {
        const list = chunk.map((p) => `"${p}"`).join(',');
        const known = await reader.rows('owner_outreach_claims', {
          select: 'phone',
          filter: `phone=in.(${list})`,
          limit: chunk.length,
        });
        if (!known.ok) {
          failed.push(`owner_outreach_claims (reply match) — ${known.error}`);
          break;
        }
        replied = replied.concat(known.rows.map((r) => r.phone));
      }
      replied = [...new Set(replied)];

      metrics.push({
        key: 'owner.contacted_7d',
        label: 'Distinct owners contacted, last 7d',
        value: contacted.size,
        prov: 'owner_outreach_log distinct phone, dry_run=false, sent_at >= 7d ago',
      });
      metrics.push({
        key: 'owner.replied_7d',
        label: 'Owners who wrote back, last 7d',
        value: replied.length,
        prov: 'owner_inbound_events distinct sender (source=whatsapp, 7d) ∩ owner_outreach_claims.phone',
      });
      if (contacted.size > 0) {
        metrics.push({
          key: 'owner.reply_rate_7d',
          label: 'Reply rate, last 7d',
          value: Math.round((replied.length / contacted.size) * 1000) / 10,
          unit: '%',
          prov:
            'owner_inbound_events ∩ owner_outreach_claims ÷ owner_outreach_log distinct phone, both 7d',
        });
      }
      notes.push(
        'A "reply" is any inbound WhatsApp message from a number we had contacted. Nothing classifies an owner reply as interested or not.',
      );
    } else {
      if (!sentRows.ok) failed.push(`owner_outreach_log (7d) — ${sentRows.error}`);
      if (!inboundRows.ok) failed.push(`owner_inbound_events — ${inboundRows.error}`);
    }

    // ── units that came in ───────────────────────────────────────────────────
    const intakes = await reader.count('owner_listing_intakes', {
      filter: `created_at=gte.${since24}`,
    });
    if (intakes.ok) {
      metrics.push({
        key: 'owner.units_in_24h',
        label: 'Units offered by owners, last 24h',
        value: intakes.count,
        prov: 'owner_listing_intakes count, created_at >= 24h ago',
      });
    } else failed.push(`owner_listing_intakes — ${intakes.error}`);

    const published = await reader.count('owner_listing_intakes', {
      filter: `state=eq.PUBLISHED&updated_at=gte.${since7d}`,
    });
    if (published.ok) {
      metrics.push({
        key: 'owner.units_published_7d',
        label: 'Owner units that went live, last 7d',
        value: published.count,
        prov: "owner_listing_intakes count, state='PUBLISHED', updated_at >= 7d ago",
      });
    } else failed.push(`owner_listing_intakes (published) — ${published.error}`);

    const awaiting = await reader.count('owner_listing_intakes', {
      filter: `state=in.(NEEDS_INFORMATION,NEEDS_CODE,REVIEW_REQUIRED)&updated_at=gte.${since7d}`,
    });
    if (awaiting.ok) {
      metrics.push({
        key: 'owner.units_awaiting_7d',
        label: 'Owner units still open (missing info or review), 7d',
        value: awaiting.count,
        prov:
          "owner_listing_intakes count, state in (NEEDS_INFORMATION, NEEDS_CODE, REVIEW_REQUIRED), updated_at >= 7d ago",
      });
    } else failed.push(`owner_listing_intakes (awaiting) — ${awaiting.error}`);

    const status = metrics.length === 0 ? 'unavailable' : failed.length ? 'partial' : 'ok';
    if (status === 'unavailable') {
      const tables = [...new Set(failed.map((f) => f.split(' —')[0].replace(/\s*\(.*\)$/, '')))];
      notes.unshift(
        `NOT COMPUTED — ${failed[0] || 'unknown error'}. Tables it would read: ${tables.join(', ')}.`,
      );
    } else if (failed.length) {
      notes.unshift(`PARTLY COMPUTED — ${failed[0]}`);
    }
    return { status, metrics, tables: [], notes, failed };
  },
};
