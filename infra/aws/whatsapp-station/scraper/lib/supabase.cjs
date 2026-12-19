'use strict';
/**
 * Sierra Estates · read-only Supabase client for the station scraper.
 * File: infra/aws/whatsapp-station/scraper/lib/supabase.cjs
 *
 * Read-only by construction: this module only issues GET requests. The scraper
 * never sends a WhatsApp message and never writes to the database, so the
 * service-role key it holds cannot be used to move inventory by accident.
 */

const SELECT = [
  'id',
  'code',
  'compound',
  'zone',
  'city',
  'property_type',
  'deal_type',
  'price',
  'price_currency',
  'bedrooms',
  'bathrooms',
  'area_sqm',
  'finishing_type',
  'owner_name',
  'owner_phone',
  'owner_type',
  'sync_source',
  'raw_data',
  'created_at',
].join(',');

function config(env = process.env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '');
  return { url, key };
}

function buildListingsUrl({ since, offset, limit, sourceFilter }, env = process.env) {
  const { url } = config(env);
  const params = new URLSearchParams();
  params.set('select', SELECT);
  params.set('order', 'created_at.asc');
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  if (since) params.set('created_at', `gt.${since}`);
  if (sourceFilter) params.set('sync_source', sourceFilter);
  return `${url}/rest/v1/listings?${params.toString()}`;
}

async function fetchPage({ since, offset, limit, sourceFilter }, env = process.env) {
  const { url, key } = config(env);
  if (!url || !key) {
    const err = new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set');
    err.code = 'unconfigured';
    throw err;
  }
  const res = await fetch(buildListingsUrl({ since, offset, limit, sourceFilter }, env), {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Supabase responded ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

/** Page through the listings until `maxRows` or the end of the result set. */
async function fetchListings({ since, sourceFilter, maxRows = 200, pageSize = 200 }, env = process.env) {
  const rows = [];
  let offset = 0;
  const size = Math.min(pageSize, maxRows);
  while (rows.length < maxRows) {
    const page = await fetchPage({ since, offset, limit: size, sourceFilter }, env);
    if (!Array.isArray(page) || page.length === 0) break;
    rows.push(...page);
    if (page.length < size) break;
    offset += size;
  }
  return rows.slice(0, maxRows);
}

module.exports = { SELECT, config, buildListingsUrl, fetchPage, fetchListings };
