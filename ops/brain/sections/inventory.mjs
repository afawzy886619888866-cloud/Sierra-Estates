/**
 * Section: Inventory by area, against demand.
 *
 * SUPPLY — what we can actually sell, grouped by area.
 *   supabase mode: public.listings rows whose status is available/active,
 *                  paged 1,000 at a time, grouped here by compound → zone.
 *   public mode:   /api/inventory's compoundSheetCounts, which is the live
 *                  publish-gated feed (listings that passed the publish gate).
 *                  The response names its own source and is labelled as such.
 *   The two are different denominators and the brief says which one it used,
 *   in words: 4,270 — the figure quoted from 19 December 2026 on — was the
 *   feed, a subset of the book. The whole book, read from listings with the
 *   service key, was 18,713 on 21 December. A subset of the business is never
 *   printed as the size of the business.
 *   A row whose compound string resolves to no known area is counted in an
 *   explicit "unresolved" row — never folded into a nearby area.
 *
 * DEMAND — what clients asked for, last 30 days.
 *   leads.target_compound (falling back to leads.zone) and
 *   client_requests.compound_zone, resolved through the same area index.
 *   Requires the service-role key; without it the supply table still prints and
 *   the demand half says it was not computed.
 *
 * SHORTAGE — demand minus supply per area. Only areas where demand exceeds
 * supply are listed, highest gap first. It is a count gap, not a value gap:
 * nothing here prices a missing unit.
 */

const PAGE = 1000;
const MAX_PAGES = 40; // 40k rows; enough for the whole listings table today
const SELLABLE = 'available,active';

function isoDaysAgo(now, days) {
  return new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();
}

/** Count rows per raw compound string from the live listings table. */
async function supplyFromSupabase(reader) {
  const counts = new Map();
  let fetched = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await reader.rows('listings', {
      select: 'compound',
      filter: `status=in.(${SELLABLE})`,
      limit: PAGE,
      offset: page * PAGE,
    });
    if (!res.ok) return { ok: false, error: res.error };
    for (const row of res.rows) {
      const key = String(row.compound || '').trim() || '(blank compound)';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    fetched += res.rows.length;
    if (res.rows.length < PAGE) return { ok: true, counts, total: fetched, truncated: false };
    if (page === MAX_PAGES - 1) truncated = true;
  }
  return { ok: true, counts, total: fetched, truncated };
}

/** Count rows per compound from the publish-gated public inventory feed. */
/**
 * What /api/inventory answered, in its own words — for the "why" line.
 * The probe is `?limit=1`, so `count` is the probe's own count and says nothing
 * about the book: it is deliberately not printed.
 */
function describeFeedShape(body) {
  const bits = [];
  if (body && body.source) bits.push(`source=${body.source}`);
  const rule = body && body.selection && body.selection.rule;
  if (rule) bits.push(`selection.rule="${rule}"`);
  return bits.length ? bits.join(', ') : 'no shape reported';
}

async function supplyFromPublicFeed(reader) {
  const res = await reader.publicJson('/api/inventory?limit=1');
  if (!res.ok) return { ok: false, error: res.error };
  const body = res.data || {};
  const sheet = body.compoundSheetCounts;
  // 2026-12-21: this endpoint stopped answering with a compound -> count map of
  // the whole publish-gated book. It now serves a curated selection (108 units
  // out of a 306-unit photographed pool, with `selection.rule` on the response),
  // so the same request that summed to 4,270 on 19 Dec sums to 0 today. Zero
  // would be a fabricated number — the book is not empty, this endpoint just no
  // longer counts it — so the section says what changed and prints no figure.
  if (!sheet || typeof sheet !== 'object' || Object.keys(sheet).length === 0) {
    return {
      ok: false,
      error:
        '/api/inventory no longer carries a compoundSheetCounts map of the book ' +
        `(probed with ?limit=1, ${describeFeedShape(body)}); supply has to be read ` +
        'from the listings table, which needs SUPABASE_SERVICE_ROLE_KEY',
    };
  }
  const counts = new Map();
  let total = 0;
  for (const [raw, n] of Object.entries(sheet)) {
    const key = String(raw || '').trim() || '(blank compound)';
    counts.set(key, (counts.get(key) || 0) + Number(n || 0));
    total += Number(n || 0);
  }
  return { ok: true, counts, total, truncated: false, feedSource: res.data.source };
}

/** Demand rows from leads + client_requests over the window. */
async function demandRows(reader, since30) {
  const out = { ok: true, items: [], failed: [] };
  const leads = await reader.rows('leads', {
    select: 'target_compound,zone,mode',
    filter: `created_at=gte.${since30}`,
    limit: 5000,
  });
  if (leads.ok) {
    for (const row of leads.rows) {
      out.items.push({
        raw: row.target_compound || row.zone || '',
        mode: row.mode || null,
        from: 'leads',
      });
    }
  } else out.failed.push(`leads — ${leads.error}`);

  const requests = await reader.rows('client_requests', {
    select: 'compound_zone,transaction_type',
    filter: `created_at=gte.${since30}`,
    limit: 5000,
  });
  if (requests.ok) {
    for (const row of requests.rows) {
      out.items.push({
        raw: row.compound_zone || '',
        mode: row.transaction_type || null,
        from: 'client_requests',
      });
    }
  } else out.failed.push(`client_requests — ${requests.error}`);

  out.ok = out.failed.length < 2;
  return out;
}

export default {
  id: 'inventory',
  title: 'Inventory by area, against demand',
  needs: ['listings', 'leads', 'client_requests'],

  async run(ctx) {
    const { reader, areas, now, date } = ctx;
    const metrics = [];
    const tables = [];
    const notes = [];
    const failed = [];

    // ── supply ───────────────────────────────────────────────────────────────
    const supply =
      reader.mode === 'supabase'
        ? await supplyFromSupabase(reader)
        : await supplyFromPublicFeed(reader);

    if (!supply.ok) {
      failed.push(`supply — ${supply.error}`);
      notes.push(`NOT COMPUTED — supply by area: ${supply.error}`);
      // The whole-book figure is still worth printing when the keyless run can
      // get it: it is a different denominator (all statuses), and it is the one
      // number that shows the book is not empty while supply is unreadable.
      if (reader.mode !== 'supabase') {
        const health = await reader.publicJson('/api/health');
        const active = health.ok && health.data && health.data.telemetry
          ? health.data.telemetry.activeProperties
          : null;
        if (typeof active === 'number') {
          metrics.push({
            key: 'inventory.active_listings',
            label: 'Active listings on the book (all statuses)',
            value: active,
            prov: '/api/health telemetry.activeProperties',
          });
        }
      }
      return { status: 'unavailable', metrics, tables, notes, failed };
    }

    const supplyByZone = new Map();
    let unresolved = 0;
    for (const [raw, count] of supply.counts) {
      const placed = areas.resolve(raw);
      if (!placed.zone) {
        unresolved += count;
        continue;
      }
      const bucket = supplyByZone.get(placed.zone) || { zone: placed.zone, units: 0, compounds: new Map() };
      bucket.units += count;
      // Label with the compound when we know one, otherwise with the row's own
      // words ("New Cairo", "5th Settlement") — never with a guess.
      const label = placed.compound || String(raw).trim();
      if (label) bucket.compounds.set(label, (bucket.compounds.get(label) || 0) + count);
      supplyByZone.set(placed.zone, bucket);
    }

    const supplyProv =
      reader.mode === 'supabase'
        ? `listings count grouped by compound, status in (${SELLABLE})`
        : 'public /api/inventory compoundSheetCounts (publish-gated feed, source=' + (supply.feedSource || 'unknown') + ')';

    metrics.push({
      key: 'inventory.sellable_units',
      // The label names the denominator, because the two have already been
      // confused once: the feed is a subset of the book, not the book.
      label:
        reader.mode === 'supabase'
          ? 'Sellable units on the book'
          : 'Sellable units in the publish-gated public feed (a subset of the book)',
      value: supply.total,
      prov: supplyProv,
    });
    // Say which number is which, in words, next to the number. On 19 December
    // this section printed 4,270 as "sellable units on the book"; that figure
    // was /api/inventory's publish-gated feed, and it was read as the size of
    // the business. One line is the difference between a subset and a claim.
    if (reader.mode === 'supabase') {
      notes.push(
        'WHOLE BOOK, NOT THE PUBLIC FEED — 4,270 sellable units (the figure quoted on 19 December 2026 and in every ' +
          'earlier brief) was the publish-gated public feed, /api/inventory compoundSheetCounts: the units that had ' +
          'passed the publish gate, a subset of the book. The number above is the whole book, counted from listings ' +
          `with status in (${SELLABLE}).`,
      );
    } else {
      notes.push(
        'PUBLIC FEED, NOT THE WHOLE BOOK — this run has no service key, so the number above is the publish-gated ' +
          'feed (/api/inventory compoundSheetCounts), a subset of what we can sell. 4,270 was this feed, not the ' +
          'book: the whole book is larger and is only countable from listings with the service key.',
      );
    }
    // In public mode the feed is publish-gated, so it is a subset of the book.
    // Print the whole book next to it so nobody reads 4,270 as all we have.
    if (reader.mode !== 'supabase') {
      const health = await reader.publicJson('/api/health');
      const active = health.ok && health.data && health.data.telemetry
        ? health.data.telemetry.activeProperties
        : null;
      if (typeof active === 'number') {
        metrics.push({
          key: 'inventory.active_listings',
          label: 'Active listings on the book (all statuses)',
          value: active,
          prov: '/api/health telemetry.activeProperties',
        });
      }
    }

    if (unresolved > 0) {
      metrics.push({
        key: 'inventory.unresolved_units',
        label: 'Units whose compound matches no known area',
        value: unresolved,
        prov: 'same rows, compound string resolved to no compounds.name / zone',
      });
    }
    if (supply.truncated) {
      notes.push(
        `Supply was truncated at ${MAX_PAGES * PAGE} rows — the listings table is bigger than this run read.`,
      );
    }

    // ── demand ───────────────────────────────────────────────────────────────
    const since30 = isoDaysAgo(now, 30);
    const demand = await demandRows(reader, since30);
    const demandByZone = new Map();
    let demandTotal = 0;
    for (const item of demand.items) {
      const placed = areas.resolve(item.raw);
      if (!placed.zone) continue;
      const bucket = demandByZone.get(placed.zone) || { zone: placed.zone, asks: 0, sale: 0, rent: 0 };
      bucket.asks += 1;
      if (item.mode === 'rent' || item.mode === 'Rent') bucket.rent += 1;
      else if (item.mode === 'sale' || item.mode === 'Sale' || item.mode === 'Primary') bucket.sale += 1;
      demandByZone.set(placed.zone, bucket);
      demandTotal += 1;
    }

    const demandOk = demand.items.length > 0 || demand.failed.length === 0;
    if (demandOk && demand.failed.length === 0) {
      metrics.push({
        key: 'inventory.demand_30d',
        label: 'Client asks placed in an area, last 30d',
        value: demandTotal,
        prov: 'leads.target_compound/zone + client_requests.compound_zone, created_at >= 30d, resolved to an area',
      });
    } else {
      failed.push(...demand.failed);
      notes.push(
        `DEMAND NOT COMPUTED — ${demand.failed[0] || 'no demand rows'}. The supply numbers above are complete; demand is missing, not zero.`,
      );
    }

    // ── the table ────────────────────────────────────────────────────────────
    const zones = areas.orderedZones();
    const rows = [];
    for (const zone of zones) {
      const s = supplyByZone.get(zone);
      const d = demandByZone.get(zone);
      if (!s && !d) continue;
      rows.push({
        zone,
        supply: s ? s.units : 0,
        demand: demandOk && demand.failed.length === 0 ? (d ? d.asks : 0) : null,
        topCompound: s && s.compounds.size
          ? [...s.compounds.entries()].sort((a, b) => b[1] - a[1])[0][0]
          : '—',
      });
    }

    const hasDemand = demandOk && demand.failed.length === 0;
    tables.push({
      title: `Supply by area${hasDemand ? ' against 30-day demand' : ' (demand not computed)'}`,
      columns: hasDemand
        ? [
            { key: 'zone', label: 'Area' },
            { key: 'supply', label: 'Units', align: 'right' },
            { key: 'demand', label: 'Asks 30d', align: 'right' },
            { key: 'topCompound', label: 'Biggest compound / area' },
          ]
        : [
            { key: 'zone', label: 'Area' },
            { key: 'supply', label: 'Units', align: 'right' },
            { key: 'topCompound', label: 'Biggest compound / area' },
          ],
      rows,
      note: supplyProv,
    });

    // ── shortage ─────────────────────────────────────────────────────────────
    if (hasDemand) {
      const gaps = rows
        .filter((r) => r.demand != null && r.demand > r.supply)
        .map((r) => ({ ...r, gap: r.demand - r.supply }))
        .sort((a, b) => b.gap - a.gap);
      if (gaps.length) {
        tables.push({
          title: 'Shortage — areas where 30-day asks exceed units on the book',
          columns: [
            { key: 'zone', label: 'Area' },
            { key: 'demand', label: 'Asks', align: 'right' },
            { key: 'supply', label: 'Units', align: 'right' },
            { key: 'gap', label: 'Gap', align: 'right' },
          ],
          rows: gaps.slice(0, 8),
          note: 'asks 30d − sellable units; a count gap, not a valuation',
        });
      } else {
        notes.push('No area has more 30-day asks than sellable units.');
      }
    }

    if (unresolved > 0) {
      notes.push(
        `${unresolved} ${unresolved === 1 ? 'unit carries' : 'units carry'} a compound string that matches no entry in the compounds table; ${unresolved === 1 ? 'it is' : 'they are'} counted in ${unresolved === 1 ? 'its' : 'their'} own line above, not assigned to an area.`,
      );
    }

    const status = hasDemand ? (failed.length ? 'partial' : 'ok') : 'partial';
    return { status, metrics, tables, notes, failed };
  },
};
