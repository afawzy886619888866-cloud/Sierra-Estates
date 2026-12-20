/**
 * Sierra Estates, inventory owner: the state of the catalogue by source.
 *
 * One job, one question: what is in the catalogue, where did each listing come
 * from, and how much of it can a stranger actually see. Every number it prints
 * carries the request it came from and the field it counts, so any line can be
 * checked by re-running that one request.
 *
 * Two modes, chosen by the environment, exactly like ops/brain:
 *
 *   postgrest  SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set. Reads
 *              public.listings directly and groups by `sync_source`, which is
 *              the true provenance column ('manual', 'property-finder',
 *              'whatsapp', ...). This is the whole book.
 *
 *   public     no service key. Reads the two live endpoints the site serves
 *              without a credential: /api/inventory (publish-gated, so it is a
 *              subset of the book) and /api/health (book size). Groups by the
 *              feed's own `segment`, which is the owner/broker attribution the
 *              map bar uses. Fewer dimensions, same honesty.
 *
 * A failed read is never a zero (AGENTS.md §21). The job says what it could not
 * read and prints no number for it.
 */

import { createOwnerClient, NEEDS_KEY } from '../lib/api.mjs';

export const JOB_ID = 'catalogue-by-source';
export const OWNER_ID = 'inventory';

const INVENTORY_PAGE_LIMIT = 1000;
const INVENTORY_MAX_PAGES = 40;
/** How many source values the page prints. Real books have dozens; the total row counts them all. */
const TOP_SOURCES = 20;
const PUBLIC_FEED_QUERY = { limit: '100000' };

const SOURCE_LABELS = {
  owners_buy: 'Owner, sale',
  owners_rent: 'Owner, rent',
  broker_buy: 'Broker, sale',
  broker_rent: 'Broker, rent',
  unknown: 'Unattributed',
};

function pct(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 10000) / 100;
}

function sourceOf(unit) {
  const segment = String(unit?.segment || '').toLowerCase();
  if (segment === 'owners_buy' || segment === 'owners_rent') return 'owner';
  if (segment === 'broker_buy' || segment === 'broker_rent') return 'broker';
  return 'unattributed';
}

/** Group served units by party (owner / broker / unattributed) and mode. */
export function groupServedUnits(units) {
  const rows = {
    owner: { source: 'owner', units: 0, sale: 0, rent: 0, segments: {} },
    broker: { source: 'broker', units: 0, sale: 0, rent: 0, segments: {} },
    unattributed: { source: 'unattributed', units: 0, sale: 0, rent: 0, segments: {} },
  };
  const tiers = new Map();
  const compounds = new Map();

  for (const unit of units) {
    const row = rows[sourceOf(unit)];
    row.units += 1;
    const mode = String(unit?.mode || '').toLowerCase();
    if (mode === 'sale') row.sale += 1;
    else if (mode === 'rent') row.rent += 1;
    const segment = String(unit?.segment || 'unknown');
    row.segments[segment] = (row.segments[segment] || 0) + 1;

    const tier = unit?.tier == null ? 'none' : String(unit.tier);
    tiers.set(tier, (tiers.get(tier) || 0) + 1);

    const compound = String(unit?.compound || unit?.location || 'Unknown');
    compounds.set(compound, (compounds.get(compound) || 0) + 1);
  }

  return {
    rows: Object.values(rows),
    total: units.length,
    tiers: [...tiers.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    compounds: [...compounds.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** Group whole-table rows by `sync_source`, the provenance column. */
export function groupBySyncSource(rows) {
  const counts = new Map();
  const published = new Map();

  for (const row of rows) {
    const key = String(row?.sync_source || '(null)');
    counts.set(key, (counts.get(key) || 0) + 1);
    if (row?.publish_status === 'PUBLISHABLE') {
      published.set(key, (published.get(key) || 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([source, total]) => ({
      source,
      total,
      publishable: published.get(source) || 0,
      share: pct(published.get(source) || 0, total),
    }))
    .sort((a, b) => b.total - a.total);
}

function fmt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : String(n);
}

function pad(text, width) {
  const value = String(text);
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function padStart(text, width) {
  const value = String(text);
  return value.length >= width ? value : ' '.repeat(width - value.length) + value;
}

/** Longest cell a table will print before it is cut, so one bad value cannot wreck the page. */
const MAX_CELL = 44;

function cap(value) {
  const text = String(value ?? '');
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text;
}

/**
 * The request a number came from, shortened for the page: the id cursor of a
 * paged read is noise to a reader and enormous to print. The full request is
 * still what ran; this is the part that identifies it.
 */
function shortRequest(request) {
  return String(request).replace(/&?id=gt\.[^&]*/, '').replace(/\?&/, '?');
}

/**
 * Run the job.
 * @param {{root?:string, env?:object, fetchImpl?:Function, now?:Date, owner?:object}} ctx
 */
export async function run(ctx) {
  const { owner, env = process.env, fetchImpl, now = new Date() } = ctx;
  const client = createOwnerClient(owner, env, { fetchImpl });
  const notes = [];
  const metrics = [];
  const tables = [];

  if (client.mode === 'postgrest') {
    await runWholeTable({ client, metrics, tables, notes });
  } else {
    await runPublicFeed({ client, metrics, tables, notes });
  }

  const status = metrics.length === 0 ? 'unavailable' : notes.some((n) => n.blocked) ? 'partial' : 'ok';
  return {
    job: JOB_ID,
    owner: OWNER_ID,
    status,
    mode: client.mode,
    generatedAt: now.toISOString(),
    metrics,
    tables,
    notes,
    trace: client.trace,
  };
}

async function runPublicFeed({ client, metrics, tables, notes }) {
  const feed = await client.get('/api/inventory', { query: PUBLIC_FEED_QUERY });
  const health = await client.get('/api/health');

  if (!feed.ok) {
    notes.push({
      blocked: true,
      text: `The public catalogue could not be read: ${feed.error}. No number is printed for it.`,
    });
    return;
  }

  const units = Array.isArray(feed.data?.units) ? feed.data.units : [];
  const served = groupServedUnits(units);
  const feedRequest = feed.request;

  metrics.push({
    key: 'catalogue.served_units',
    label: 'Units the public feed serves',
    value: served.total,
    source: `${feedRequest} → count`,
  });

  let bookSize = null;
  if (health.ok) {
    const active = health.data?.telemetry?.activeProperties;
    if (typeof active === 'number') {
      bookSize = active;
      metrics.push({
        key: 'catalogue.book_size',
        label: 'Listings in the book, all statuses',
        value: active,
        source: `${health.request} → telemetry.activeProperties`,
      });
      metrics.push({
        key: 'catalogue.publish_gate_share',
        label: 'Share of the book the publish gate lets through',
        value: pct(served.total, active),
        unit: '%',
        source: `${served.total} / ${active}, both lines above`,
      });
    } else {
      notes.push({
        blocked: true,
        text: `${health.request} answered without telemetry.activeProperties, so the book size is not printed.`,
      });
    }
  } else {
    notes.push({
      blocked: true,
      text: `The book size could not be read: ${health.error}. No number is printed for it.`,
    });
  }

  tables.push({
    title: 'The served catalogue by source',
    source: `${feedRequest} → units[].segment, units[].mode`,
    columns: ['Source', 'Units', 'Sale', 'Rent'],
    align: ['left', 'right', 'right', 'right'],
    rows: served.rows.map((row) => [row.source, fmt(row.units), fmt(row.sale), fmt(row.rent)]),
    footer: ['total', fmt(served.total), '', ''],
  });

  tables.push({
    title: 'By ingest tier',
    source: `${feedRequest} → units[].tier`,
    columns: ['Tier', 'Units'],
    align: ['left', 'right'],
    rows: served.tiers.map(([tier, count]) => [`tier ${tier}`, fmt(count)]),
  });

  tables.push({
    title: 'Biggest compounds in the served catalogue',
    source: `${feedRequest} → units[].compound`,
    columns: ['Compound', 'Units'],
    align: ['left', 'right'],
    rows: served.compounds.slice(0, 8).map(([compound, count]) => [compound, fmt(count)]),
  });

  // The endpoint publishes its own segment bar. Ours is counted from the rows.
  // When they disagree, the bar and the pins are telling two different stories.
  const declared = feed.data?.segments;
  if (declared && typeof declared === 'object') {
    const computed = {};
    for (const row of served.rows) {
      for (const [segment, count] of Object.entries(row.segments)) {
        computed[segment] = (computed[segment] || 0) + count;
      }
    }
    const drift = [];
    for (const segment of ['owners_buy', 'owners_rent', 'broker_buy', 'broker_rent', 'unknown']) {
      const a = Number(declared[segment] ?? 0);
      const b = Number(computed[segment] ?? 0);
      if (a !== b) drift.push(`${segment}: bar ${a}, rows ${b}`);
    }
    if (drift.length) {
      notes.push({
        blocked: false,
        text:
          `The endpoint's own segment bar disagrees with its own units (${drift.join('; ')}). ` +
          `The table above is counted from the units, so it matches the pins, not the bar.`,
      });
    }
  }

  if (feed.data?.complete !== true) {
    notes.push({
      blocked: true,
      text: `${feedRequest} reported complete: ${String(feed.data?.complete)}. Treat the total as a page, not the catalogue.`,
    });
  }

  notes.push({
    blocked: false,
    text:
      'This run reads the publish-gated feed, so it cannot group by sync_source ' +
      '(manual, property-finder, whatsapp). That grouping reads public.listings ' +
      'directly and ' + `${NEEDS_KEY('SUPABASE_SERVICE_ROLE_KEY')}.`,
  });
  if (bookSize != null) {
    notes.push({
      blocked: false,
      text:
        `The gap between ${fmt(bookSize)} in the book and ${fmt(served.total)} served is the publish gate, ` +
        'not missing data. Closing it is a production write and needs his yes.',
    });
  }
}

async function runWholeTable({ client, metrics, tables, notes }) {
  // Only columns that exist on public.listings. `tier` is not one of them: the
  // feed's tier is computed in lib/inventory/priority.ts, and the table column
  // is `source_tier` (migration 20261214_070). A 42703 from PostgREST drops the
  // named column, says so, and retries, so a future rename cannot make this job
  // print nothing without saying which column broke it.
  let columns = ['id', 'sync_source', 'source_channel', 'status', 'publish_status', 'source_tier'];
  const rows = [];
  let request = '';
  let complete = false;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    rows.length = 0;
    let failed = null;

    for (let page = 0; page < INVENTORY_MAX_PAGES; page += 1) {
      const res = await client.table('listings', {
        select: columns.join(','),
        order: 'id.asc',
        limit: INVENTORY_PAGE_LIMIT,
        filter: page === 0 ? '' : `id=gt.${rows[rows.length - 1]?.id ?? ''}`,
      });
      request = res.request;
      if (!res.ok) {
        failed = res;
        break;
      }
      rows.push(...res.rows);
      if (res.rows.length < INVENTORY_PAGE_LIMIT) {
        complete = true;
        break;
      }
    }

    if (!failed) break;

    const missing = /column (?:[a-z_]+\.)?([a-z_]+) does not exist/i.exec(failed.error || '');
    if (missing && columns.includes(missing[1])) {
      columns = columns.filter((column) => column !== missing[1]);
      complete = false;
      notes.push({
        blocked: true,
        text:
          `public.listings has no column \`${missing[1]}\`, so this run dropped it and read again. ` +
          'The roster and this job name the columns they expect; the table has moved.',
      });
      continue;
    }

    notes.push({
      blocked: true,
      text: `public.listings could not be read: ${failed.error}. No number is printed for it.`,
    });
    return;
  }

  if (!complete) {
    notes.push({
      blocked: true,
      text: `Stopped after ${INVENTORY_MAX_PAGES} pages; the totals below cover only the rows read.`,
    });
  }

  const bySource = groupBySyncSource(rows);
  const publishable = rows.filter((row) => row.publish_status === 'PUBLISHABLE').length;

  metrics.push({
    key: 'catalogue.listings',
    label: 'Listings read from public.listings',
    value: rows.length,
    source: `${shortRequest(request)} (paged, ${INVENTORY_PAGE_LIMIT} rows a page)`,
  });
  metrics.push({
    key: 'catalogue.publishable',
    label: 'Of those, publishable',
    value: publishable,
    source: `${shortRequest(request)} → listings[].publish_status = PUBLISHABLE`,
  });
  metrics.push({
    key: 'catalogue.publish_gate_share',
    label: 'Share of the book the publish gate lets through',
    value: pct(publishable, rows.length),
    unit: '%',
    source: `${publishable} / ${rows.length}, both lines above`,
  });

  // Checked over every source, not only the ones the page prints: a 3,000
  // character sync_source is a data problem whether or not it is in the top 20.
  const longestSource = bySource.reduce((max, row) => Math.max(max, row.source.length), 0);
  if (longestSource > MAX_CELL) {
    notes.push({
      blocked: false,
      text:
        `The longest sync_source value is ${longestSource} characters. A source column should hold a name, ` +
        'not a paragraph, so this is a data problem in public.listings rather than a display one.',
    });
  }

  const shownSources = bySource.slice(0, TOP_SOURCES);
  if (bySource.length > shownSources.length) {
    notes.push({
      blocked: false,
      text:
        `Showing the ${TOP_SOURCES} largest of ${bySource.length} sync_source values. ` +
        `The other ${bySource.length - shownSources.length} are smaller, and the total row counts every listing.`,
    });
  }

  tables.push({
    title: 'The catalogue by source',
    source: `${shortRequest(request)} → listings[].sync_source, listings[].publish_status`,
    columns: ['sync_source', 'Listings', 'Publishable', 'Share'],
    align: ['left', 'right', 'right', 'right'],
    rows: shownSources.map((row) => [
      row.source,
      fmt(row.total),
      fmt(row.publishable),
      row.share == null ? '-' : `${row.share}%`,
    ]),
    footer: ['total', fmt(rows.length), fmt(publishable), pct(publishable, rows.length) == null ? '-' : `${pct(publishable, rows.length)}%`],
  });

  const byStatus = new Map();
  const byTier = new Map();
  for (const row of rows) {
    const status = String(row.status ?? '(null)');
    byStatus.set(status, (byStatus.get(status) || 0) + 1);
    const tier = String(row.source_tier ?? '(null)');
    byTier.set(tier, (byTier.get(tier) || 0) + 1);
  }

  tables.push({
    title: 'By status',
    source: `${shortRequest(request)} → listings[].status`,
    columns: ['status', 'Listings'],
    align: ['left', 'right'],
    rows: [...byStatus.entries()].sort((a, b) => b[1] - a[1]).map(([status, count]) => [status, fmt(count)]),
  });

  tables.push({
    title: 'By ingest tier',
    source: `${shortRequest(request)} → listings[].source_tier`,
    columns: ['source_tier', 'Listings'],
    align: ['left', 'right'],
    rows: [...byTier.entries()].sort((a, b) => b[1] - a[1]).map(([tier, count]) => [tier, fmt(count)]),
  });
}

/** Render a result as the plain-text report. */
export function render(result, { date = new Date() } = {}) {
  const line = '═'.repeat(78);
  const out = [];
  const when = date.toLocaleString('en-GB', { timeZone: 'Africa/Cairo' });
  out.push(line);
  out.push(' SIERRA ESTATES · INVENTORY OWNER · CATALOGUE BY SOURCE');
  out.push(` ${when} Africa/Cairo · mode: ${result.mode}`);
  out.push(line);
  out.push(' every number carries the request it came from in [brackets]; a value');
  out.push(' that could not be read is named and printed as no number at all.');
  out.push('');

  if (result.status === 'unavailable') {
    out.push('NOT COMPUTED. Nothing in this job could be read.');
    out.push('');
  }

  let section = 0;
  if (result.metrics.length) {
    section += 1;
    out.push(`── ${section}. THE HEADLINE`);
    for (const metric of result.metrics) {
      const unit = metric.unit || '';
      out.push(`   ${metric.label}: ${fmt(metric.value)}${unit}`);
      out.push(`   [${metric.source}]`);
    }
    out.push('');
  }

  for (const table of result.tables) {
    section += 1;
    out.push(`── ${section}. ${table.title.toUpperCase()}`);
    out.push(`   source: ${table.source}`);
    const allRows = table.footer ? [...table.rows, table.footer] : table.rows;
    const widths = table.columns.map((column, index) =>
      Math.min(
        MAX_CELL,
        Math.max(
          column.length,
          ...allRows.map((row) => String(row[index] ?? '').length),
        ),
      ),
    );
    const cut = table.rows.some((row) =>
      row.some((cell, index) => String(cell ?? '').length > widths[index]),
    );
    if (cut) {
      const longest = Math.max(...table.rows.flatMap((row) => row.map((cell) => String(cell ?? '').length)));
      out.push(
        `   (this table cut a value to ${MAX_CELL} characters; the longest printed value was ${longest}.)`,
      );
    }
    const renderRow = (row) =>
      row
        .map((cell, index) => {
          const value = cap(cell);
          return table.align?.[index] === 'right'
            ? padStart(value, widths[index])
            : pad(value, widths[index]);
        })
        .join('  ')
        .trimEnd();
    out.push(`   ${renderRow(table.columns)}`);
    out.push(`   ${widths.map((w) => '-'.repeat(w)).join('  ')}`);
    for (const row of table.rows) out.push(`   ${renderRow(row)}`);
    if (table.footer) out.push(`   ${renderRow(table.footer)}`);
    out.push('');
  }

  const real = result.notes.filter((note) => note.blocked);
  const context = result.notes.filter((note) => !note.blocked);
  if (real.length) {
    section += 1;
    out.push(`── ${section}. WHAT THIS RUN COULD NOT READ`);
    for (const note of real) {
      for (const chunk of wrap(note.text, 74)) out.push(`   ${chunk}`);
    }
    out.push('');
  }
  if (context.length) {
    section += 1;
    out.push(`── ${section}. WHAT THE NUMBERS MEAN`);
    for (const note of context) {
      for (const chunk of wrap(note.text, 74)) out.push(`   ${chunk}`);
    }
    out.push('');
  }

  out.push('── HOW TO CHECK ANY LINE ABOVE');
  out.push('   Re-run the request in brackets. It is a GET with no body and no write.');
  out.push('   The same numbers come back until the catalogue changes.');
  return out.join('\n');
}

function wrap(text, width) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export const meta = {
  id: JOB_ID,
  owner: OWNER_ID,
  title: 'The state of the catalogue by source',
  question: 'What is in the catalogue, where did each listing come from, and how much of it is public?',
  run,
  render,
};
