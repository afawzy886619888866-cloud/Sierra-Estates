#!/usr/bin/env node
/**
 * The one-screen brief.
 * -----------------------------------------------------------------------------
 * The owner's verdict on the 2026-12-22 file (67 KB, 526 lines): "it is not a
 * brief, it is a dump". The numbers inside it were right; the shape was wrong.
 * This module is the shape.
 *
 * Four numbers, each still carrying the table and filter behind it, and one
 * link to the detail that used to be printed inline:
 *
 *   1. units received        ledger.units_received_24h
 *   2. people contacted      ledger.people_contacted_24h
 *   3. replied               ledger.replies_24h
 *   4. what is stuck         demand.leads_backlog
 *
 * What stays from the long report, the part that was right:
 *   - every number is a number this run computed, and its source is printed
 *     (compactly, in the footer, keyed to the row);
 *   - a number that could not be computed is never printed as 0. The row says
 *     "not computed this run" and the footer says why;
 *   - a section that cannot be computed gets one line, not a page.
 *
 * What goes: the row-level tables and blocks. The sections still build them and
 * the full report still prints them; they are no longer the brief.
 *
 * The brief is plain text because that is what Telegram shows: no table
 * alignment to break on a phone, one line per fact, readable by a person who
 * has not slept.
 */

export const DETAIL_LINK = 'https://admin.sierra-estates.net/admin';

const TZ_DEFAULT = 'Africa/Cairo';

function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/** "Tue 22 Dec · 08:06", and the header says which clock it is. */
export function shortStamp(date, tz = TZ_DEFAULT) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return `${get('weekday')} ${get('day')} ${get('month')} · ${get('hour')}:${get('minute')}`;
}

/** Every numeric metric this run computed, by its stable key. */
export function metricMap(sections) {
  const map = new Map();
  for (const section of sections || []) {
    for (const metric of section.metrics || []) {
      if (typeof metric.value === 'number') map.set(metric.key, metric);
    }
  }
  return map;
}

/**
 * The four rows, in the owner's own order. `label` is what he asked for; the
 * source string is the table.column that proves it, shortened from the one the
 * long report prints in [brackets].
 */
export const ROWS = [
  { key: 'ledger.units_received_24h', label: 'units received', source: 'listings.created_at, last 24h' },
  {
    key: 'ledger.people_contacted_24h',
    label: 'people contacted',
    source: 'owner_outreach_log + whatsapp_queue, last 24h',
  },
  {
    key: 'ledger.replies_24h',
    label: 'replied',
    caveat: 'only recorded replies',
    source: 'owner_outreach_status.reply_state',
  },
  {
    key: 'demand.leads_backlog',
    label: 'leads still unanswered',
    source: "leads.status = 'new', any age",
  },
];

/**
 * The one thing that needs him, if anything does.
 *
 * Priority, and why: a client who asked and got no answer is money walking, so
 * that leads; then work of ours sitting unsent; then units whose source nobody
 * recorded, which is a hole in the book that gets worse with time. If none of
 * those is true the brief says so in four words instead of inventing a concern.
 */
export function pickHeadline(m) {
  // Nothing computed at all is not "nothing to report": the brief must not tell
  // him the day is quiet when the reads are what failed.
  if (!ROWS.some((row) => m.has(row.key))) {
    return 'The brief could not be computed this morning.';
  }
  const waiting = m.get('demand.leads_waiting_24h');
  const inbound = m.get('demand.leads_in_24h');
  const queued = m.get('ledger.queued_not_sent_24h');
  const contacted = m.get('ledger.people_contacted_24h');
  const unsourced = m.get('ledger.units_source_unknown_24h');

  if (waiting && waiting.value > 0) {
    const ofTotal = inbound && inbound.value > waiting.value ? ` of the ${num(inbound.value)}` : '';
    const verb = waiting.value === 1 ? 'is' : 'are';
    return `${num(waiting.value)}${ofTotal} leads that came in during the last 24h ${verb} still unanswered.`;
  }
  if (queued && queued.value > 0 && contacted && contacted.value === 0) {
    const plural = queued.value === 1 ? '' : 's';
    return `${num(queued.value)} owner message${plural} queued and unsent, and nothing went out in the last 24h.`;
  }
  if (unsourced && unsourced.value > 0) {
    const verb = unsourced.value === 1 ? 'has' : 'have';
    return `${num(unsourced.value)} of the units that arrived ${verb} nobody recorded as the source.`;
  }
  return 'Nothing needs you this morning.';
}

/** "The ledger — who we contacted, and what arrived" is "the ledger" here. */
function shortName(section) {
  const title = String(section.title || section.id || '');
  return title.split(/\s+—\s+|,\s*/)[0].trim().toLowerCase();
}

/** The first clause of a sentence, short enough for one line of a phone. */
function oneClause(text, cap = 90) {
  const first = String(text).split(/\.\s|:\s/)[0].trim();
  const clean = first.replace(/[,;]\s*$/, '');
  if (!clean) return '';
  if (clean.length <= cap) return clean;
  const cut = clean.slice(0, cap - 1).replace(/\s+\S*$/, '');
  // Never leave a bracket open in a line that got cut.
  const open = (cut.match(/\(/g) || []).length;
  const close = (cut.match(/\)/g) || []).length;
  return `${open > close ? cut.slice(0, cut.lastIndexOf('(')).trim() : cut}…`;
}

function deltaFor(deltasByKey, key) {
  const d = deltasByKey.get(key);
  if (!d || d.delta === 0) return '';
  return ` (${d.delta > 0 ? '+' : ''}${num(d.delta)})`;
}

/**
 * One screen, on a phone, at eight in the morning.
 *
 * Nothing here is computed twice: the sections own every number, this only
 * chooses which four to show and how to say them in the fewest lines.
 */
export function renderShortBrief({ generatedAt, tz = TZ_DEFAULT, sections = [], deltas = [], previous = null }) {
  const m = metricMap(sections);
  const deltasByKey = new Map((deltas || []).map((d) => [d.key, d]));
  const out = [];

  out.push(`SIERRA ESTATES · ${shortStamp(generatedAt, tz)}`);
  out.push('');
  out.push(pickHeadline(m));
  out.push('');

  ROWS.forEach((row, i) => {
    const metric = m.get(row.key);
    const n = i + 1;
    if (!metric) {
      out.push(`${n}. ${row.label}: not computed this run`);
      return;
    }
    const delta = deltaFor(deltasByKey, row.key);
    const caveat = row.caveat ? ` (${row.caveat})` : '';
    out.push(`${n}. ${num(metric.value)} ${row.label}${delta}${caveat}`);
  });

  out.push('');
  const against = previous && previous.date ? ` (change is against ${previous.date})` : '';
  out.push(`Every number carries its source${against}:`);
  // One source per line, keyed to the row above it: a paragraph of four
  // sources is unreadable on a phone at eight in the morning.
  for (let i = 0; i < ROWS.length; i += 1) out.push(`${i + 1} ${ROWS[i].source}`);

  // A section that could not be computed says so in one line, never a page:
  // three names at most, and the first reason cut to a clause.
  const missing = (sections || []).filter((s) => s.status === 'unavailable');
  if (missing.length) {
    const names = missing.map(shortName);
    const shown = names.slice(0, 3).join(', ');
    const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
    const firstNote = (missing[0].notes || [])[0] || '';
    const reason = oneClause(firstNote.replace(/^NOT COMPUTED\s*—\s*/i, ''), 60);
    out.push(`Not computed: ${shown}${more}${reason ? ` (${reason})` : ''}`);
  }

  out.push(`Full detail: ${DETAIL_LINK}`);

  return out.join('\n');
}
