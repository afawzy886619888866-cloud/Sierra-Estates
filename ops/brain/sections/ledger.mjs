/**
 * Section: the ledger — every person we contacted, every unit that arrived.
 *
 * The owner asked for a daily report he can check with his own eyes rather than
 * a summary of numbers (2026-12-20, 9:02am): one row per person we contacted,
 * one row per unit that arrived, a link that opens the record behind each row,
 * four totals that are each a count of the rows printed below them, and the
 * queries and tables at the bottom so a bot can re-run it and a human can audit
 * it.
 *
 * WHAT COUNTS AS WHAT — the definitions matter more than the layout:
 *
 *   contacted     a message that left the building: a row in
 *                 owner_outreach_log (dry_run=false) or a whatsapp_queue row
 *                 that carries sent_at or status='sent'. A queued row is NOT a
 *                 contact; it is printed in the same table, marked queued, and
 *                 counted on its own line.
 *   reply         owner_outreach_status.reply_state for that number. That is
 *                 the only place a reply is recorded: owner_inbound_events, the
 *                 live inbound ledger the gateway writes, is empty, so a reply
 *                 that arrived after the status table was imported cannot show
 *                 up here. The section says so instead of implying "no replies".
 *   unit arrived  a row in public.listings created inside the window. That is
 *                 the book. Raw group offers (broker_listings) are printed
 *                 separately: they are messages, not units yet.
 *   source        the person behind a unit: listings.owner_phone/owner_name,
 *                 else the owner intake that points at the unit, else
 *                 "source not recorded". Never guessed, never blank.
 *
 * Nothing here writes. Every read goes through lib/sources.mjs, which can only
 * issue GET.
 */

const PAGE = 1000;
const MAX_PAGES = 4;

/**
 * A run whose output is committed carries no real number. `BRAIN_FIXTURE_PHONES=1`
 * replaces every number with one from the reserved placeholder range
 * 0100 000 00NN, varied per distinct number so rows stay distinguishable and
 * cannot be confused with each other. That range is not an assigned line, so a
 * number in the file can never reach a person, and the same value is what the
 * rules guard (`scripts/guards/r02-contact-literals.mjs`) accepts as a reserved
 * placeholder without a declaration.
 */
const FIXTURE = String(process.env.BRAIN_FIXTURE_PHONES || '') === '1';
const fixtureNumbers = new Map();
const fixtureNames = new Map();

/**
 * A name next to a unit and a price identifies the person as surely as a number
 * does, so a fixture run replaces names as well: Person 01, Person 02, ... in
 * order of first appearance, stable for the run.
 */
export function fixtureName(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s || s === 'name not recorded') return 'name not recorded';
  if (!fixtureNames.has(s)) {
    fixtureNames.set(s, `Person ${String(fixtureNames.size + 1).padStart(2, '0')}`);
  }
  return fixtureNames.get(s);
}

/** The reserved number that stands in for one real number, in this run. */
export function fixtureNumber(raw) {
  const key = String(phoneKey(raw) || raw || 'unknown');
  if (!fixtureNumbers.has(key)) {
    const n = String(fixtureNumbers.size + 1).padStart(2, '0');
    fixtureNumbers.set(key, `010000000${n}`);
  }
  return fixtureNumbers.get(key);
}

/** Where a row's record lives, so one click opens it. */
export const ADMIN_BASE = 'https://admin.sierra-estates.net';
export const RECORD_LINK = {
  person: `${ADMIN_BASE}/api/admin/owner-outreach?q=`,
  unit: `${ADMIN_BASE}/api/admin/properties?q=`,
};

function isoHoursAgo(now, hours) {
  return new Date(now.getTime() - hours * 3600 * 1000).toISOString();
}

/** Egyptian mobile to one key ('20XXXXXXXXXX'), so tables can be joined. */
export function phoneKey(raw) {
  const digits = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('20') && digits.length === 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits.length >= 8 ? digits : null;
}

/** +20 100 123 4567, or the raw value when it is not an Egyptian mobile. */
export function phoneDisplay(raw) {
  if (FIXTURE) return fixtureNumber(raw);
  const key = phoneKey(raw);
  if (!key) return String(raw == null ? '' : raw) || '(no number)';
  const n = key.slice(2);
  return `+20 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
}

/**
 * A WhatsApp contact whose display name is its own number is common in this
 * data, so a fixture run replaces the number inside the name too.
 */
export function maskName(name) {
  const s = String(name == null ? '' : name);
  if (!FIXTURE) return s;
  // A contact whose display name is its own number keeps the number's fixture;
  // a real name becomes a person fixture.
  if (/^\+?\d[\d\s\-()]{6,}\d$/.test(s.trim())) return fixtureNumber(s);
  return fixtureName(s);
}

/** The number to put in a record link: a fixture run links a fixture number. */
function phoneForLink(raw) {
  if (FIXTURE) return fixtureNumber(raw);
  const key = phoneKey(raw);
  return key || String(raw == null ? '' : raw);
}

function fmtWhen(iso, tz) {
  if (!iso) return 'time not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(',', '');
}

/** dd/mm/yyyy, for a date that carries no useful time of day. */
function fmtDay(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

function money(value, currency) {
  if (value == null || value === '') return 'price not recorded';
  const n = Number(value);
  if (!Number.isFinite(n)) return `price unreadable (${String(value)})`;
  const cur = currency ? String(currency) : 'EGP';
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${cur}`;
}

/** Cut a value to a fixed width, and remember that it happened. */
function cut(value, width, flag) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (s.length <= width) return s;
  if (flag) flag.cut = Math.max(flag.cut || 0, s.length);
  return `${s.slice(0, width - 1)}…`;
}

/** A short description of what was sent — never the whole message. */
export function describeSend(text) {
  const body = String(text == null ? '' : text);
  const chars = body.length;
  if (!chars) return 'message text not recorded';
  const arabic = /[\u0600-\u06ff]/.test(body);
  const lang = arabic ? 'Arabic' : 'Latin';
  return `outreach message (${lang}, ${chars} ch)`;
}

/** Page a table until it runs short, so a 1,500-row table is read whole. */
async function rowsAll(reader, table, options) {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await reader.rows(table, { ...options, limit: PAGE, offset: page * PAGE });
    if (!res.ok) return { ok: false, error: res.error, rows: out };
    out.push(...res.rows);
    if (res.rows.length < PAGE) return { ok: true, rows: out };
  }
  return { ok: true, rows: out, truncated: true };
}

export default {
  id: 'ledger',
  title: 'The ledger — who we contacted, and what arrived',
  needs: [
    'owner_outreach_log',
    'whatsapp_queue',
    'owner_outreach_status',
    'whatsapp_numbers',
    'listings',
    'owner_listing_intakes',
    'broker_listings',
    'owner_outreach_claims',
  ],

  async run(ctx) {
    const { reader, now, tz } = ctx;
    const since24 = isoHoursAgo(now, 24);
    const metrics = [];
    const notes = [];
    const blocks = [];
    const failed = [];
    const cutFlag = {};

    // ── 1. who we contacted ─────────────────────────────────────────────────
    const sends = await reader.rows('owner_outreach_log', {
      select: 'id,phone,listing_code,session_name,message_text,sent_at',
      filter: `dry_run=is.false&sent_at=gte.${since24}`,
      order: 'sent_at.asc',
      limit: 2000,
    });
    if (!sends.ok) failed.push(`owner_outreach_log — ${sends.error}`);

    const queue = await reader.rows('whatsapp_queue', {
      select:
        'id,recipient_phone,recipient_name,direction,purpose,status,sent_at,created_at,assigned_number_id,message_body',
      filter: `created_at=gte.${since24}&direction=eq.outbound`,
      order: 'created_at.asc',
      limit: 2000,
    });
    if (!queue.ok) failed.push(`whatsapp_queue — ${queue.error}`);

    // Names and reply state: one row per phone, filled from the WhatsApp
    // export. Read whole — the counts have to cover the table, not a page.
    const status = await rowsAll(reader, 'owner_outreach_status', {
      select: 'phone,contact_name,party_type,reply_state,reply_last_at,last_contact_date',
      order: 'phone.asc',
    });
    if (!status.ok) failed.push(`owner_outreach_status — ${status.error}`);

    const lines = await reader.rows('whatsapp_numbers', { select: 'id,label', limit: 100 });
    if (!lines.ok) failed.push(`whatsapp_numbers — ${lines.error}`);

    const lineName = new Map();
    for (const row of lines.ok ? lines.rows : []) lineName.set(String(row.id), String(row.label || row.id));

    const byPhone = new Map();
    for (const row of status.ok ? status.rows : []) {
      const key = phoneKey(row.phone);
      if (!key) continue;
      // One row per phone in the table; if a duplicate appears, keep the one
      // that carries a name, then the most recent reply.
      const existing = byPhone.get(key);
      if (!existing || (!existing.contact_name && row.contact_name)) byPhone.set(key, row);
    }

    const contacts = [];
    for (const row of sends.ok ? sends.rows : []) {
      const key = phoneKey(row.phone);
      contacts.push({
        state: 'sent',
        at: row.sent_at,
        rawPhone: row.phone,
        key,
        what: describeSend(row.message_text),
        line: row.session_name || 'line not recorded',
        listingCode: row.listing_code || null,
        id: `outreach_log:${row.id}`,
      });
    }
    for (const row of queue.ok ? queue.rows : []) {
      const dispatched = Boolean(row.sent_at) || String(row.status || '').toLowerCase() === 'sent';
      const lineId = row.assigned_number_id ? String(row.assigned_number_id) : null;
      contacts.push({
        state: dispatched ? 'sent' : 'queued',
        at: dispatched ? row.sent_at || row.created_at : row.created_at,
        rawPhone: row.recipient_phone,
        key: phoneKey(row.recipient_phone),
        what: `${row.purpose ? String(row.purpose) : 'outreach message'} (${String(row.message_body || '').length} ch)`,
        line: lineId ? lineName.get(lineId) || lineId : 'line not recorded',
        queueName: row.recipient_name || null,
        listingCode: null,
        id: `whatsapp_queue:${row.id}`,
      });
    }
    contacts.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));

    for (const contact of contacts) {
      const person = contact.key ? byPhone.get(contact.key) : null;
      contact.person = maskName((person && person.contact_name) || contact.queueName || 'name not recorded');
      contact.party = (person && person.party_type) || null;
      contact.replyState = person ? String(person.reply_state || '') : '';
      contact.replyAt = person ? person.reply_last_at : null;
      contact.statusPhone = person ? person.phone : null;
    }

    // ── 2. what arrived ─────────────────────────────────────────────────────
    const units = await reader.rows('listings', {
      select:
        'id,code,compound,property_type,price,price_currency,deal_type,created_at,owner_name,owner_phone,sync_source,source_channel,status,publish_status',
      filter: `created_at=gte.${since24}`,
      order: 'created_at.asc',
      limit: 2000,
    });
    if (!units.ok) failed.push(`listings — ${units.error}`);

    const unitRows = units.ok ? units.rows : [];
    // The intake that produced a unit is the only other place a person is
    // recorded, so read the intakes that point at these units in one query.
    const intakesByUnit = new Map();
    if (unitRows.length) {
      const ids = unitRows.map((u) => u.id).filter(Boolean);
      const list = ids.map((id) => `"${id}"`).join(',');
      const intakes = await reader.rows('owner_listing_intakes', {
        select: 'intake_code,sender_phone,unit_id,state,created_at',
        filter: `unit_id=in.(${list})`,
        limit: 2000,
      });
      if (!intakes.ok) failed.push(`owner_listing_intakes — ${intakes.error}`);
      for (const row of intakes.ok ? intakes.rows : []) intakesByUnit.set(String(row.unit_id), row);
    }

    const arrivals = unitRows.map((row) => {
      const intake = intakesByUnit.get(String(row.id)) || null;
      let source;
      let sourceKnown = true;
      if (row.owner_phone || row.owner_name) {
        const who = maskName(row.owner_name || 'name not recorded');
        source = `owner ${who} · ${phoneDisplay(row.owner_phone)}`;
      } else if (intake && intake.sender_phone) {
        source = `owner intake ${intake.intake_code} · ${phoneDisplay(intake.sender_phone)}`;
      } else {
        sourceKnown = false;
        const via = [row.sync_source, row.source_channel].filter(Boolean).join(' / ') || 'channel not recorded';
        source = `source not recorded (${via})`;
      }
      return {
        code: row.code || 'code not recorded',
        id: row.id,
        compound: row.compound || 'compound not recorded',
        type: row.property_type || 'type not recorded',
        price: money(row.price, row.price_currency),
        deal: row.deal_type || 'deal type not recorded',
        status: row.status || 'status not recorded',
        publish: row.publish_status || 'publish status not recorded',
        at: row.created_at,
        source,
        sourceKnown,
      };
    });

    // ── 3. offers that are not units yet ────────────────────────────────────
    const offers = await reader.count('broker_listings', { filter: `created_at=gte.${since24}` });
    if (!offers.ok) failed.push(`broker_listings — ${offers.error}`);
    const offerRows = await reader.rows('broker_listings', {
      select: 'source_group,status',
      filter: `created_at=gte.${since24}`,
      limit: 5000,
    });
    if (!offerRows.ok) failed.push(`broker_listings (groups) — ${offerRows.error}`);
    const byGroup = new Map();
    for (const row of offerRows.ok ? offerRows.rows : []) {
      const group = String(row.source_group || '(group not recorded)');
      const entry = byGroup.get(group) || { group, messages: 0, statuses: new Map() };
      entry.messages += 1;
      const s = String(row.status || '(no status)');
      entry.statuses.set(s, (entry.statuses.get(s) || 0) + 1);
      byGroup.set(group, entry);
    }

    const claims = await reader.count('owner_outreach_claims', { select: 'phone' });
    if (!claims.ok) failed.push(`owner_outreach_claims — ${claims.error}`);

    // The reply note below makes a claim about this table, so read it rather
    // than remembering what it held last time.
    const inbound = await reader.count('owner_inbound_events', { select: 'sender' });
    if (!inbound.ok) failed.push(`owner_inbound_events — ${inbound.error}`);

    // A zero is only meaningful with the last time it was not zero.
    let lastArrival = null;
    if (units.ok && !unitRows.length) {
      const last = await reader.rows('listings', { select: 'created_at', order: 'created_at.desc', limit: 1 });
      if (last.ok && last.rows.length) lastArrival = last.rows[0].created_at;
    }

    // ── 4. the four totals, each a count of the rows below ──────────────────
    const sentContacts = contacts.filter((c) => c.state === 'sent');
    const queuedContacts = contacts.filter((c) => c.state === 'queued');
    const replied = sentContacts.filter((c) => c.replyState === 'replied');
    const unknownSource = arrivals.filter((u) => !u.sourceKnown);

    const contactsRead = sends.ok || queue.ok;
    if (contactsRead) {
      metrics.push({
        key: 'ledger.people_contacted_24h',
        label: 'People contacted (a message left the building), last 24h',
        value: sentContacts.length,
        prov:
          'owner_outreach_log rows (dry_run=false) + whatsapp_queue outbound rows carrying sent_at or status=sent, both sent in the last 24h',
      });
    }
    if (contactsRead && status.ok) {
      metrics.push({
        key: 'ledger.replies_24h',
        label: 'Of those, who have replied',
        value: replied.length,
        prov:
          "owner_outreach_status.reply_state='replied' for the same phone (the only table a reply is recorded in)",
      });
    }
    if (units.ok) {
      metrics.push({
        key: 'ledger.units_received_24h',
        label: 'Units received into the book, last 24h',
        value: arrivals.length,
        prov: 'listings count, created_at >= 24h ago',
      });
      metrics.push({
        key: 'ledger.units_source_unknown_24h',
        label: 'Of those, with no person recorded as the source',
        value: unknownSource.length,
        prov:
          'same rows: owner_phone and owner_name empty on listings, and no owner_listing_intakes row pointing at the unit',
      });
    }
    if (queue.ok) {
      metrics.push({
        key: 'ledger.queued_not_sent_24h',
        label: 'Queued in the last 24h and not sent (not a contact)',
        value: queuedContacts.length,
        prov: 'whatsapp_queue rows, created_at >= 24h ago, outbound, no sent_at and status<>sent',
      });
    }
    if (offers.ok) {
      metrics.push({
        key: 'ledger.offers_24h',
        label: 'Raw group offers received (messages, not units yet)',
        value: Number(offers.count),
        prov: 'broker_listings count, created_at >= 24h ago',
      });
    }
    if (claims.ok) {
      metrics.push({
        key: 'ledger.contacted_all_time',
        label: 'Numbers contacted, all time',
        value: Number(claims.count),
        prov: 'owner_outreach_claims count (one row per phone ever claimed for outreach)',
      });
    }

    // ── 5. the rows ─────────────────────────────────────────────────────────
    const contactLines = [];
    if (!contactsRead) {
      contactLines.push('NOT COMPUTED — neither owner_outreach_log nor whatsapp_queue could be read.');
    } else if (!contacts.length) {
      contactLines.push(
        `No message was sent and nothing was queued in this window (${fmtWhen(since24, tz)} → now, ${tz}).`,
      );
    } else {
      contacts.forEach((c, i) => {
        // For a queued row nothing was sent, so a reply recorded for that
        // number belongs to an earlier message and the row says so.
        const label = c.state === 'sent' ? 'reply' : 'reply to an earlier message';
        const reply =
          c.replyState === 'replied'
            ? `${label}: yes${c.replyAt ? ` (${fmtDay(c.replyAt)})` : ''}`
            : c.replyState === 'no_reply'
              ? `${label}: no`
              : c.replyState === 'invalid_phone'
                ? `${label}: number unusable`
                : `${label}: not recorded`;
        const who = cut(c.person, 28, cutFlag);
        contactLines.push(
          `${String(i + 1).padStart(3)}  ${who} · ${phoneDisplay(c.rawPhone)} · ${cut(c.line, 34, cutFlag)} · ` +
            `${cut(c.what, 34, cutFlag)} · ${fmtWhen(c.at, tz)} · ${c.state === 'sent' ? 'SENT' : 'QUEUED'} · ${reply}`,
        );
        contactLines.push(
          `     ${RECORD_LINK.person}${phoneForLink(c.statusPhone || c.rawPhone)}`,
        );
      });
    }

    blocks.push({
      title:
        `EVERY PERSON WE CONTACTED, last 24h — one row per message ` +
        `(${contacts.length} row${contacts.length === 1 ? '' : 's'}: ${sentContacts.length} sent, ${queuedContacts.length} queued)`,
      lines: contactLines,
      note: contacts.length
        ? 'name from owner_outreach_status.contact_name (else the WhatsApp display name on the queue row); reply from owner_outreach_status.reply_state'
        : null,
    });

    const unitLines = [];
    if (!units.ok) {
      unitLines.push('NOT COMPUTED — listings could not be read.');
    } else if (!arrivals.length) {
      unitLines.push(
        `No unit entered the book in this window (${fmtWhen(since24, tz)} → now, ${tz}).` +
          (lastArrival ? ` The last unit entered at ${fmtWhen(lastArrival, tz)}.` : ''),
      );
    } else {
      arrivals.forEach((u, i) => {
        unitLines.push(
          `${String(i + 1).padStart(3)}  ${cut(u.code, 22, cutFlag)} · ${cut(u.compound, 24, cutFlag)} · ` +
            `${cut(u.type, 22, cutFlag)} · ${u.price} · ${u.deal} · ${u.status}/${u.publish} · ` +
            `${fmtWhen(u.at, tz)} · from ${cut(u.source, 58, cutFlag)}`,
        );
        unitLines.push(`     ${RECORD_LINK.unit}${encodeURIComponent(u.code)}&limit=1000`);
      });
    }

    blocks.push({
      title: `EVERY UNIT THAT ARRIVED, last 24h — one row per unit (${arrivals.length})`,
      lines: unitLines,
      note: arrivals.length
        ? 'code, compound, type and price are the listing row itself; "from" is the person recorded on it, never inferred'
        : null,
    });

    if (offers.ok) {
      const groups = [...byGroup.values()].sort((a, b) => b.messages - a.messages);
      const lines = groups.slice(0, 12).map((g) => {
        const statuses = [...g.statuses.entries()].map(([s, n]) => `${s} ${n}`).join(', ');
        return `${String(g.messages).padStart(4)}  ${cut(g.group, 58, cutFlag)}  ${statuses}`;
      });
      if (groups.length > 12) {
        lines.push(`      … ${groups.length - 12} more groups, each listed by the broker_listings query in the audit`);
      }
      blocks.push({
        title: `OFFERS RECEIVED AND NOT YET UNITS — broker_listings, last 24h (${Number(offers.count)} messages from ${groups.length} groups)`,
        lines,
        note:
          'these are WhatsApp group messages, not units: they carry no code, no price of record and no sender. ' +
          'One row per message in broker_listings, filter printed in the audit below',
      });
    }

    // ── 6. what the reader is looking at ────────────────────────────────────
    notes.push(
      'How the four totals above are counted: people contacted = table 1 rows marked SENT; replies = table 1 rows marked "reply: yes"; ' +
        'units received = table 2 rows; no source = table 2 rows whose "from" says source not recorded. ' +
        'Rows marked QUEUED are printed in table 1 and are not contacts; they have their own line above.',
    );
    const inboundState = inbound.ok
      ? Number(inbound.count) === 0
        ? 'holds no rows at all'
        : `holds ${Number(inbound.count).toLocaleString('en-US')} rows`
      : 'could not be read in this run';
    notes.push(
      `A reply is only known if owner_outreach_status says so. owner_inbound_events — the ledger the WhatsApp gateway writes on every inbound message — ${inboundState}` +
        (inbound.ok
          ? '; replies here come from the status table, so a reply that arrived after that table was imported cannot appear in this report.'
          : '.'),
    );
    if (status.ok) {
      const latestContact = status.rows
        .map((r) => r.last_contact_date)
        .filter(Boolean)
        .sort()
        .pop();
      const latestReply = status.rows
        .map((r) => r.reply_last_at)
        .filter(Boolean)
        .sort()
        .pop();
      notes.push(
        `The status table covers contact up to ${fmtDay(latestContact) || 'no date'} and replies up to ${fmtDay(latestReply) || 'no date'}; ` +
          'a person contacted after that has a row in table 1 with "reply: not recorded", which means nobody has looked, not that they stayed silent.',
      );
    }
    if (FIXTURE) {
      notes.push(
        'EVERY NUMBER AND EVERY NAME IN THIS FILE IS A FIXTURE (BRAIN_FIXTURE_PHONES=1): a number is a reserved ' +
          'placeholder in the 0100 000 00NN range, which is not an assigned line, and a name is Person 01, 02, … in ' +
          'order of first appearance. Neither can reach a person, and the record links point at the placeholders. ' +
          'The rows themselves are a live run.',
      );
    }
    if (cutFlag.cut) {
      notes.push(`A value in this section was cut to fit the line; the longest cut value was ${cutFlag.cut} characters.`);
    }
    if (failed.length) {
      const tables = [...new Set(failed.map((f) => f.split(' —')[0].replace(/\s*\(.*\)$/, '')))];
      notes.unshift(`PARTLY COMPUTED — ${failed[0]}`);
      if (tables.length > 1) notes.push(`also unavailable: ${tables.slice(1).join(', ')}`);
    }

    const sectionStatus = metrics.length === 0 ? 'unavailable' : failed.length ? 'partial' : 'ok';
    if (sectionStatus === 'unavailable') {
      // The contract: a section that cannot be computed prints one line saying
      // why and no number at all — no empty tables, no placeholder rows.
      return {
        status: sectionStatus,
        metrics: [],
        tables: [],
        blocks: [],
        notes: [
          `NOT COMPUTED — ${failed[0] || 'no read succeeded'}. Tables it would read: ${this.needs.join(', ')}.`,
        ],
        failed,
      };
    }

    return { status: sectionStatus, metrics, tables: [], blocks, notes, failed };
  },
};
