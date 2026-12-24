#!/usr/bin/env node
/**
 * recompute-buckets.mjs — the read-only gate for the Arabic normalizer
 * (migration 116, `public.norm_inventory_text` + `normalizeInventoryText`).
 *
 * WHY THIS EXISTS. Changing the normalizer changes `listings.dedupe_bucket`,
 * and that column is every row's identity. A change there can merge two
 * different units into one (a duplicate that hides supply) or split one unit
 * into two (a duplicate that shows the same flat twice). Neither is visible
 * from the code, so it has to be measured on the real rows before it is
 * trusted — and the measurement has to be reproducible, not a number in a
 * comment.
 *
 * WHAT IT ANSWERS, all read-only (GET only; this script writes nothing):
 *
 *   1. Does the live `public.norm_inventory_text` keep Arabic? Asks the
 *      database itself, not the migration file.
 *   2. Is migration 116 recorded in `public.schema_migrations`?
 *   3. Over the real rows — all of them, and over one catalogue source
 *      (`--source`, default `master-owner-sheet`, the 5,829-row sheet):
 *        a. how many rows change bucket under the new normalizer
 *        b. how many pairs of rows newly share a bucket they did not share
 *           before (a new merge), with the pairs themselves when there are few
 *        c. how many Arabic-compound rows become fingerprintable for the
 *           first time (identity, area and price all present)
 *   4. What the research sweep is holding right now (`unified_memory`
 *      `research_latest`): how many findings carry a source URL and a price,
 *      and how many would be fingerprintable once Arabic survives.
 *
 * The three numbers in (3) are the gate. Zero new merges is what makes the
 * change safe; many is a reason to stop and look at the pairs, not to apply.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_SECRET_KEY=... \
 *   node scripts/research/recompute-buckets.mjs [--source master-owner-sheet] [--json]
 *
 * No key, no row and no phone is ever printed: phones are masked to their last
 * three digits and the key is only ever sent in a header.
 */
import { createHash } from 'node:crypto';

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const SOURCE = argOf('source', 'master-owner-sheet');
const AS_JSON = argv.includes('--json');
const PAGE = 1000;

if (!SUPABASE_URL || !KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY — nothing can be read.');
  process.exit(2);
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function get(path, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}?${qs}`, { headers });
  if (!res.ok) throw new Error(`GET ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function rpc(fn, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`RPC ${fn} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/* ── the two normalizers, as the two implementations spell them ─────────── */

const ACCENT_FROM = 'áàâäãåéèêëíìîïóòôöõúùûüçñÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ';
const ACCENT_TO = 'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn';

const fold = (value) =>
  Array.from(value ?? '')
    .map((ch) => {
      const idx = ACCENT_FROM.indexOf(ch);
      return idx >= 0 ? ACCENT_TO[idx] : ch;
    })
    .join('')
    .toLowerCase();

/** Before migration 116: everything that is not a-z0-9 becomes a space. */
const normOld = (value) => fold(value).replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

/** After migration 116: any letter or digit in any script survives. */
const normNew = (value) => fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** Mirrors public.norm_inventory_phone. */
function normPhone(value) {
  let digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length > 2 && digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 13 && digits.startsWith('20')) digits = digits.slice(2);
  else if (digits.length === 12 && digits.startsWith('20')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('01')) return digits;
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  return digits;
}

const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex');

/**
 * Mirrors public.listing_dedupe_bucket. The phone input is `owner_phone`
 * ALONE, because that is what `maintain_listing_dedupe_bucket` passes — a row
 * with no owner phone is deliberately phoneless, which is what lets a direct
 * owner adopt a Property Finder ad later. `broker_phone` is never part of the
 * bucket; migration 116's own UPDATE passes COALESCE(owner_phone,
 * broker_phone), and this script measures the rows where that differs.
 */
const bucket = (norm, row, phoneOf = (r) => r.owner_phone) =>
  md5(
    [
      norm(row.compound),
      norm(row.property_type),
      String(Math.max(0, Math.round(Number(row.bedrooms ?? 0)))),
      normPhone(phoneOf(row)),
    ].join('|'),
  );

const isArabic = (value) => /[\u0600-\u06FF]/.test(String(value ?? ''));
const maskPhone = (p) => {
  const d = normPhone(p);
  return d ? `***${d.slice(-3)}` : '';
};

/* ── 1 + 2: what the live database actually does ────────────────────────── */

async function liveNormalizer() {
  const fixtures = ['وايت ريزدنس', 'جولدن سكوير', 'النرجس الجديدة', 'Mivida', '  Palm   Hills  ', 'شقة ١٢٠ م'];
  const out = [];
  for (const input of fixtures) {
    const value = await rpc('norm_inventory_text', { p: input });
    out.push({ input, normalizes_to: value, keeps_arabic: isArabic(input) ? String(value ?? '').trim().length > 0 : null });
  }
  return out;
}

async function migrationLedger() {
  try {
    const rows = await get('schema_migrations', {
      select: 'name,checksum,applied_at',
      name: 'like.*116*',
      order: 'applied_at.desc',
      limit: '5',
    });
    return { readable: true, rows };
  } catch (error) {
    return { readable: false, why: String(error.message).slice(0, 200) };
  }
}

/* ── 3: the bucket gate over the real rows ─────────────────────────────── */

async function readListings() {
  const rows = [];
  let lastId = null;
  // 2026-12-24: the gate's one run on main died on `GET listings 500:
  // canceling statement due to statement timeout` (57014) reading a
  // 1,000-row page. The page size is a knob, not a contract: this function
  // only reads, and a smaller page returns exactly the same rows in more
  // steps. So a timed-out page is retried at half the size instead of
  // failing the gate, down to a floor where the answer stops being "too
  // big" and starts being "the table is gone".
  let pageSize = PAGE;
  for (;;) {
    const params = {
      select: 'id,sync_source,compound,property_type,bedrooms,owner_phone,broker_phone,dedupe_bucket,price,area_sqm,status,publish_status,dedupe_exempt,code',
      order: 'id.asc',
      limit: String(pageSize),
    };
    if (lastId !== null) params.id = `gt.${lastId}`;
    let page;
    try {
      page = await get('listings', params);
    } catch (error) {
      const timedOut = /57014|canceling statement due to statement timeout/i.test(String(error.message));
      if (timedOut && pageSize > 50) {
        pageSize = Math.max(50, Math.floor(pageSize / 2));
        console.error(`listings page timed out; retrying at ${pageSize} rows`);
        continue;
      }
      throw error;
    }
    if (page.length === 0) break;
    rows.push(...page);
    lastId = page[page.length - 1].id;
    if (page.length < pageSize) break;
  }
  return rows;
}

function gate(rows, label) {
  const changed = [];
  const drift = [];
  const arabicNewlyIdentified = [];
  const arabicNewlyFingerprintable = [];
  const groups = new Map();

  for (const row of rows) {
    const oldB = bucket(normOld, row);
    const newB = bucket(normNew, row);
    // The variant migration 116's UPDATE actually wrote: phone taken from the
    // owner when present, else the broker.
    const newBWithBrokerFallback = bucket(normNew, row, (r) => r.owner_phone ?? r.broker_phone);
    const stored = String(row.dedupe_bucket ?? '');
    if (oldB !== newB) changed.push({ row, oldB, newB });
    if (stored !== newB) {
      drift.push({ row, stored, newB, oldB, brokerVariant: newBWithBrokerFallback });
    }
    const oldC = normOld(row.compound);
    const newC = normNew(row.compound);
    if (isArabic(row.compound) && !oldC && newC) {
      arabicNewlyIdentified.push(row);
      const area = Number(row.area_sqm);
      const price = Number(row.price);
      if (area > 0 && price > 0) arabicNewlyFingerprintable.push(row);
    }
    if (!groups.has(newB)) groups.set(newB, []);
    groups.get(newB).push({ row, oldB });
  }

  // A new merge is a pair that shares a bucket now and did not share one
  // before. Rows flagged `dedupe_exempt` are left out, because the duplicate
  // probe skips them too: counting them would overstate the risk.
  let newPairs = 0;
  const pairSamples = [];
  const mergedRows = new Set();
  for (const [newB, members] of groups) {
    const live = members.filter((m) => m.row.dedupe_exempt !== true);
    if (live.length < 2) continue;
    const byOld = new Map();
    for (const m of live) {
      if (!byOld.has(m.oldB)) byOld.set(m.oldB, []);
      byOld.get(m.oldB).push(m.row);
    }
    if (byOld.size < 2) continue;
    const buckets = [...byOld.keys()];
    for (let i = 0; i < buckets.length; i += 1) {
      for (let j = i + 1; j < buckets.length; j += 1) {
        newPairs += 1;
        live.forEach((m) => mergedRows.add(m.row.id));
        if (pairSamples.length < 10) {
          pairSamples.push({
            bucket_now: newB.slice(0, 8),
            left: { id: byOld.get(buckets[i])[0].id, compound: byOld.get(buckets[i])[0].compound, type: byOld.get(buckets[i])[0].property_type, beds: byOld.get(buckets[i])[0].bedrooms, phone: maskPhone(byOld.get(buckets[i])[0].owner_phone ?? byOld.get(buckets[i])[0].broker_phone), old_bucket: buckets[i].slice(0, 8) },
            right: { id: byOld.get(buckets[j])[0].id, compound: byOld.get(buckets[j])[0].compound, type: byOld.get(buckets[j])[0].property_type, beds: byOld.get(buckets[j])[0].bedrooms, phone: maskPhone(byOld.get(buckets[j])[0].owner_phone ?? byOld.get(buckets[j])[0].broker_phone), old_bucket: buckets[j].slice(0, 8) },
          });
        }
      }
    }
  }

  const diag = {
    stored_null: rows.filter((r) => r.dedupe_bucket == null).length,
    stored_matches_old_rule: rows.filter((r) => String(r.dedupe_bucket ?? '') === bucket(normOld, r)).length,
    samples: rows.slice(0, 5).map((r) => ({
      compound: r.compound,
      type: r.property_type,
      beds: r.bedrooms,
      phone: maskPhone(r.owner_phone),
      broker_phone: maskPhone(r.broker_phone),
      stored: String(r.dedupe_bucket ?? '').slice(0, 10),
      computed_old: bucket(normOld, r).slice(0, 10),
      computed_new: bucket(normNew, r).slice(0, 10),
    })),
  };

  return {
    label,
    diag,
    rows: rows.length,
    rows_dedupe_exempt: rows.filter((r) => r.dedupe_exempt === true).length,
    rows_change_bucket: changed.length,
    rows_newly_colliding: mergedRows.size,
    new_collision_pairs: newPairs,
    collision_samples: pairSamples,
    arabic_rows_newly_identified: arabicNewlyIdentified.length,
    arabic_rows_newly_fingerprintable: arabicNewlyFingerprintable.length,
    changed_rows_by_source: changed.reduce((acc, c) => {
      const k = String(c.row.sync_source ?? '(null)');
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {}),
    stored_rows_written_with_the_broker_phone_fallback: drift.filter((d) => d.stored === d.brokerVariant && d.stored !== d.newB).length,
    arabic_rows_without_area_or_price: arabicNewlyIdentified.length - arabicNewlyFingerprintable.length,
    stored_bucket_matches_new_rule: drift.length === 0,
    stored_rows_differing_from_new_rule: drift.length,
    stored_rows_matching_old_rule: drift.filter((d) => d.stored === d.oldB).length,
  };
}

/* ── 3e: the sample — how coarse is the bucket next to the banded key ──── */

/**
 * For one compound/type/bedrooms group: how many rows, how many distinct
 * `dedupe_bucket`s, how many distinct units by the banded key, and how big the
 * largest single probe cluster is. A probe cluster is the pipeline's own rule —
 * same bucket, then ±3 % area and ±5 % price against the cluster's first row —
 * approximated greedily so it can be computed without a database round trip.
 */
/** Mirrors public.listing_unit_key (migration 129). */
function unitKey(row) {
  const area = Number(row.area_sqm);
  const price = Number(row.price);
  if (!(area > 0) || !(price > 0)) return `row:${row.id}`;
  return (
    'b:' +
    md5(
      [
        normNew(row.compound),
        normNew(row.property_type),
        String(Math.max(0, Math.round(Number(row.bedrooms ?? 0)))),
        normPhone(row.owner_phone),
        String(Math.round(Math.log(area) / Math.log(1.03))),
        String(Math.round(Math.log(price) / Math.log(1.05))),
      ].join('|'),
    )
  );
}

function sampleGroups(rows) {
  const targets = [
    { compound: 'New Cairo', type: 'Apartment', beds: 3 },
    { compound: 'New Cairo', type: 'Apartment', beds: 0 },
    { compound: 'Mivida', type: 'Apartment', beds: 3 },
    { compound: 'Al Rehab', type: 'Apartment', beds: 3 },
  ];
  return targets.map((t) => {
    const group = rows.filter(
      (r) =>
        normNew(r.compound) === normNew(t.compound) &&
        normNew(r.property_type) === normNew(t.type) &&
        Math.max(0, Math.round(Number(r.bedrooms ?? 0))) === t.beds,
    );
    const buckets = new Set(group.map((r) => String(r.dedupe_bucket ?? '')).filter(Boolean));
    const banded = new Set(group.map(unitKey));
    // Greedy probe clustering: same bucket, then area within 3 % and price
    // within 5 % of the cluster's first row.
    const clusters = [];
    for (const row of [...group].sort((a, b) => Number(a.area_sqm) - Number(b.area_sqm))) {
      const area = Number(row.area_sqm);
      const price = Number(row.price);
      let placed = false;
      for (const c of clusters) {
        if (c.bucket !== String(row.dedupe_bucket ?? '')) continue;
        if (!(area > 0) || !(price > 0)) continue;
        const da = Math.abs(area - c.area) / area;
        const dp = Math.abs(price - c.price) / price;
        if (da <= 0.03 && dp <= 0.05) {
          c.size += 1;
          placed = true;
          break;
        }
      }
      if (!placed) clusters.push({ bucket: String(row.dedupe_bucket ?? ''), area, price, size: 1 });
    }
    const sizes = clusters.map((c) => c.size).sort((a, b) => b - a);
    return {
      group: `${t.compound} / ${t.type} / ${t.beds}bd`,
      rows: group.length,
      distinct_buckets: buckets.size,
      distinct_units_banded: banded.size,
      probe_clusters: clusters.length,
      largest_cluster: sizes[0] ?? 0,
      rows_without_owner_phone: group.filter((r) => !normPhone(r.owner_phone)).length,
    };
  });
}

/* ── 3f: the largest cluster, opened up ─────────────────────────────────── */

/**
 * The count says how many rows one cluster holds; the spread says whether that
 * is a duplicate ad or an over-merging window. Min / median / max of area and
 * price, plus the distinct phones and listing codes, is the difference between
 * "one flat advertised 138 times" and "138 different flats squeezed together".
 */
function clusterDetail(rows, target) {
  const group = rows.filter(
    (r) =>
      normNew(r.compound) === normNew(target.compound) &&
      normNew(r.property_type) === normNew(target.type) &&
      Math.max(0, Math.round(Number(r.bedrooms ?? 0))) === target.beds,
  );
  const clusters = [];
  for (const row of [...group].sort((a, b) => Number(a.area_sqm) - Number(b.area_sqm))) {
    const area = Number(row.area_sqm);
    const price = Number(row.price);
    let placed = false;
    for (const c of clusters) {
      if (c.bucket !== String(row.dedupe_bucket ?? '')) continue;
      if (!(area > 0) || !(price > 0)) continue;
      if (Math.abs(area - c.area) / area <= 0.03 && Math.abs(price - c.price) / price <= 0.05) {
        c.rows.push(row);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push({ bucket: String(row.dedupe_bucket ?? ''), area, price, rows: [row] });
  }
  clusters.sort((a, b) => b.rows.length - a.rows.length);
  const big = clusters[0];
  if (!big) return null;
  const stat = (values) => {
    const v = values.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return { min: Math.round(v[0]), median: Math.round(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2), max: Math.round(v[v.length - 1]) };
  };
  return {
    group: `${target.compound} / ${target.type} / ${target.beds}bd`,
    size: big.rows.length,
    area: stat(big.rows.map((r) => Number(r.area_sqm))),
    price: stat(big.rows.map((r) => Number(r.price))),
    distinct_owner_phones: new Set(big.rows.map((r) => normPhone(r.owner_phone)).filter(Boolean)).size,
    distinct_codes: new Set(big.rows.map((r) => String(r.code ?? '')).filter(Boolean)).size,
    distinct_buckets_inside: new Set(big.rows.map((r) => String(r.dedupe_bucket ?? ''))).size,
    rows_without_area: big.rows.filter((r) => !(Number(r.area_sqm) > 0)).length,
    rows_without_price: big.rows.filter((r) => !(Number(r.price) > 0)).length,
    // Of the duplicates, how many the public would actually see as separate
    // listings: publishable and still available. The rest are invisible to the
    // site, so the banded count is only protecting against these.
    rows_publishable: big.rows.filter(
      (r) =>
        String(r.publish_status ?? '') === 'PUBLISHABLE' &&
        ['active', 'available'].includes(String(r.status ?? '').toLowerCase()),
    ).length,
  };
}

/* ── 3g: the duplicate-ad survey, whole book ───────────────────────────── */

/**
 * One ad entered many times under many codes is a different defect from a
 * coarse bucket: the rows are identical on every field the dedupe uses. This
 * groups by bucket and asks, for each group, how many rows, how many distinct
 * listing codes, how many distinct owner phones, and whether area and price are
 * identical across the group.
 *
 * Nothing here proposes a deletion. It sizes the shape and says where it sits.
 */
function duplicateSurvey(rows) {
  const byBucket = new Map();
  for (const r of rows) {
    const b = String(r.dedupe_bucket ?? '');
    if (!b) continue;
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(r);
  }
  const groups = [];
  for (const [bucket, members] of byBucket) {
    if (members.length < 2) continue;
    const areas = new Set(members.map((r) => Number(r.area_sqm ?? 0)));
    const prices = new Set(members.map((r) => Number(r.price ?? 0)));
    const phones = new Set(members.map((r) => normPhone(r.owner_phone)).filter(Boolean));
    groups.push({
      bucket: bucket.slice(0, 8),
      compound: String(members[0].compound ?? '').slice(0, 36),
      type: String(members[0].property_type ?? '').slice(0, 16),
      beds: members[0].bedrooms ?? null,
      rows: members.length,
      distinct_codes: new Set(members.map((r) => String(r.code ?? '')).filter(Boolean)).size,
      distinct_phones: phones.size,
      identical_area: areas.size === 1,
      identical_price: prices.size === 1,
      area: areas.size === 1 ? [...areas][0] : null,
      price: prices.size === 1 ? [...prices][0] : null,
    });
  }
  // The shape the owner asked about: identical area AND identical price AND no
  // phone anywhere in the group.
  const shaped = groups.filter((g) => g.identical_area && g.identical_price && g.distinct_phones === 0);
  const rowsInShape = shaped.reduce((n, g) => n + g.rows, 0);
  const byCompound = new Map();
  for (const g of shaped) byCompound.set(g.compound, (byCompound.get(g.compound) ?? 0) + g.rows);
  return {
    total_rows: rows.length,
    groups_with_duplicates: groups.length,
    shape_groups: shaped.length,
    shape_rows: rowsInShape,
    shape_share_pct: Number(((rowsInShape / rows.length) * 100).toFixed(2)),
    shape_compounds: byCompound.size,
    worst_compounds: [...byCompound.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    top_groups: groups.sort((a, b) => b.rows - a.rows).slice(0, 20),
  };
}

/* ── 4: what the sweep is holding ──────────────────────────────────────── */

async function sweepState() {
  const rows = await get('unified_memory', {
    select: 'key,value,updated_at',
    agent_id: 'eq.analytics',
    key: 'ilike.research_latest*',
    order: 'updated_at.desc',
    limit: '1',
  }).catch(() => []);
  const value = rows[0]?.value ?? null;
  if (!value) return { present: false };
  const findings = Array.isArray(value.findings) ? value.findings : [];
  const pending = Array.isArray(value.pending) ? value.pending : [];
  const all = [...findings, ...pending];
  const shaped = (f) => ({
    has_url: Boolean(String(f.source_url ?? '').trim()),
    has_price: Number(f.price_egp) > 0,
    has_size: Number(f.size_m2) > 0,
    has_compound: Boolean(String(f.compound ?? '').trim()),
    arabic: isArabic(f.compound),
  });
  const rowsOut = all.map((f) => ({ title: String(f.title ?? '').slice(0, 80), compound: f.compound ?? null, area: f.area ?? null, ...shaped(f) }));
  const enterable = rowsOut.filter((f) => f.has_url && f.has_price && f.has_compound);
  const fingerprintableNow = rowsOut.filter((f) => f.has_url && f.has_price && f.has_compound && f.has_size);
  return {
    present: true,
    run_at: value.run_at ?? rows[0].updated_at ?? null,
    findings: findings.length,
    pending: pending.length,
    rows: rowsOut,
    with_url_and_price_and_compound: enterable.length,
    fingerprintable_with_size: fingerprintableNow.length,
    arabic_compounds: rowsOut.filter((f) => f.arabic).length,
    arabic_enterable: enterable.filter((f) => f.arabic).length,
  };
}

/* ── run ───────────────────────────────────────────────────────────────── */

const out = { read_at: new Date().toISOString(), project: SUPABASE_URL.replace(/^https?:\/\//, '').split('.')[0], source: SOURCE };

out.live_normalizer = await liveNormalizer();
out.migration_116_ledger = await migrationLedger();

const rows = await readListings();
out.all_listings = gate(rows, 'all listings');
out.source_subset = gate(
  rows.filter((r) => String(r.sync_source ?? '') === SOURCE),
  `sync_source = ${SOURCE}`,
);
out.sample = sampleGroups(rows);
out.survey = duplicateSurvey(rows);
out.cluster = clusterDetail(rows, { compound: 'Al Rehab', type: 'Apartment', beds: 3 });
out.sweep = await sweepState();

if (AS_JSON) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const line = (k, v) => console.log(`  ${k.padEnd(52)} ${v}`);
  console.log(`── live normalizer (${out.project}) ──`);
  for (const f of out.live_normalizer) line(`${f.input} →`, JSON.stringify(f.normalizes_to));
  console.log(`── migration 116 in public.schema_migrations ──`);
  line('readable', out.migration_116_ledger.readable);
  if (out.migration_116_ledger.readable) {
    for (const r of out.migration_116_ledger.rows) line(r.name, r.applied_at ?? '(no date)');
  } else line('why', out.migration_116_ledger.why);
  for (const g of [out.all_listings, out.source_subset]) {
    console.log(`── bucket gate: ${g.label} ──`);
    line('rows', g.rows);
    line('rows flagged dedupe_exempt,code', g.rows_dedupe_exempt);
    line('rows that change bucket', g.rows_change_bucket);
    line('rows that newly collide with another row', g.rows_newly_colliding);
    line('new collision pairs', g.new_collision_pairs);
    line('Arabic rows newly identified', g.arabic_rows_newly_identified);
    line('Arabic rows newly fingerprintable', g.arabic_rows_newly_fingerprintable);
    line('Arabic rows still missing area or price', g.arabic_rows_without_area_or_price);
    line('stored bucket already equals the new rule', g.stored_bucket_matches_new_rule);
    line('stored rows differing from the new rule', g.stored_rows_differing_from_new_rule);
    line('  of those, still holding the old rule', g.stored_rows_matching_old_rule);
    line('  of those, written with the broker-phone fallback', g.stored_rows_written_with_the_broker_phone_fallback);
    line('rows that change bucket, by sync_source', JSON.stringify(g.changed_rows_by_source));
    line('diagnostic: stored bucket null', g.diag.stored_null);
    line('diagnostic: stored equals the old rule', g.diag.stored_matches_old_rule);
    for (const s of g.diag.samples) console.log(`    sample ${JSON.stringify(s)}`);
    for (const p of g.collision_samples) {
      console.log(`    pair ${p.bucket_now}: ${p.left.compound} / ${p.left.type} / ${p.left.beds}bd / ${p.left.phone} (${p.left.old_bucket})  ×  ${p.right.compound} / ${p.right.type} / ${p.right.beds}bd / ${p.right.phone} (${p.right.old_bucket})`);
    }
  }
  console.log('── sample: rows, buckets, banded units, largest probe cluster ──');
  for (const g of out.sample) {
    console.log(
      `  ${g.group}: rows=${g.rows} distinct_buckets=${g.distinct_buckets} banded_units=${g.distinct_units_banded} probe_clusters=${g.probe_clusters} largest_cluster=${g.largest_cluster} no_owner_phone=${g.rows_without_owner_phone}`,
    );
  }
  const cl = out.cluster;
  if (cl) {
    console.log(`── largest cluster opened: ${cl.group} — ${cl.size} rows ──`);
    console.log(`   area  min ${cl.area?.min} median ${cl.area?.median} max ${cl.area?.max}`);
    console.log(`   price min ${cl.price?.min} median ${cl.price?.median} max ${cl.price?.max}`);
    console.log(`   distinct owner phones ${cl.distinct_owner_phones} · distinct codes ${cl.distinct_codes} · distinct buckets inside ${cl.distinct_buckets_inside} · no area ${cl.rows_without_area} · no price ${cl.rows_without_price} · publishable ${cl.rows_publishable}`);
  }
  const sv = out.survey;
  console.log('── duplicate survey: top groups by rows ──');
  for (const g of sv.top_groups) {
    console.log(`  ${g.rows}r codes=${g.distinct_codes} phones=${g.distinct_phones} sameArea=${g.identical_area} samePrice=${g.identical_price} ${g.compound} / ${g.type} / ${g.beds}bd`);
  }
  console.log(`── survey totals ──`);
  console.log(`  rows ${sv.total_rows} · groups with duplicates ${sv.groups_with_duplicates} · identical area+price+no phone: groups ${sv.shape_groups}, rows ${sv.shape_rows}, share ${sv.shape_share_pct}% · compounds affected ${sv.shape_compounds}`);
  console.log(`  worst compounds: ${sv.worst_compounds.map(([c, n]) => `${c} ${n}`).join(' | ')}`);
  console.log('── research sweep (unified_memory research_latest) ──');
  if (!out.sweep.present) console.log('  no research_latest value');
  else {
    line('run_at', out.sweep.run_at);
    line('findings / pending', `${out.sweep.findings} / ${out.sweep.pending}`);
    line('rows with url + price + compound', out.sweep.with_url_and_price_and_compound);
    line('rows fingerprintable (also have size)', out.sweep.fingerprintable_with_size);
    line('Arabic compounds', out.sweep.arabic_compounds);
    for (const r of out.sweep.rows) {
      console.log(`    - ${r.compound ?? '(no compound)'} / ${r.area ?? '(no area)'} / url=${r.has_url} price=${r.has_price} size=${r.has_size} arabic=${r.arabic}`);
    }
  }
}
