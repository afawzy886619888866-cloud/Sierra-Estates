import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = path.join(
  ROOT,
  'apps',
  'sierra-estates-realty',
  'data',
  'sierra-estates-inventory.xlsx',
);
const WORKBOOK_SHEET = 'All Listings';
const REQUIRED_COLUMNS = ['Compound', 'Property Type', 'Deal Type', 'Price (EGP)', 'Area (sqm)'];

function loadEnv() {
  for (const file of ['.env.local', '.env']) {
    const envPath = path.join(ROOT, file);
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  const command = args[0] || 'pull';
  const options = { command, file: DEFAULT_FILE, dryRun: false };
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--file') options.file = path.resolve(ROOT, args[++index]);
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--sheet') options.sheet = args[++index];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!['pull', 'push'].includes(options.command)) {
    throw new Error('Usage: sync-inventory-excel-supabase.mjs <pull|push> [--file path] [--dry-run]');
  }
  return options;
}

function requireSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}


/**
 * A listing row id, in the shape Postgres gives it.
 *
 * Why this exists (2026-12-22). The export wrote `listing.id` into the
 * Reference Code column whenever a row had no reference of its own, and the
 * import read that column straight back as `code`. So a workbook round trip
 * turned every unreferenced row into a second row whose `code` was the FIRST
 * row's id: 1,837 listings, 27 Sep to 19 Oct, all of them `excel_import` or
 * `Direct Owner`, none of them visible as a duplicate to anything that matched
 * on code. Export and import are the same file, which is why it round-tripped
 * so cleanly and why it stopped when the campaign stopped.
 *
 * An id is never a reference. This refuses one in either direction.
 */
export function isRowIdShaped(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value == null ? '' : value).trim(),
  );
}

/** A code from a sheet cell, or null when the cell carries a row id. */
export function safeCode(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || isRowIdShaped(raw)) return null;
  return raw;
}

function value(row, ...names) {
  for (const name of names) {
    const result = row[name];
    if (result !== undefined && result !== null && String(result).trim() !== '') return result;
  }
  return '';
}

function numberValue(input) {
  const cleaned = String(input ?? '').replace(/,/g, '').replace(/[^\d.-]/g, '');
  const result = Number(cleaned);
  return Number.isFinite(result) ? result : 0;
}

function stableReference(row) {
  // A row id is not a reference, even when a workbook puts one in this column.
  const explicit = String(value(row, 'Reference Code', 'reference_code', 'Code', 'code', 'Unit Code', 'UnitCode', 'Record ID', 'RecordID')).trim();
  const explicitIsAnId = isRowIdShaped(explicit);
  if (explicit && !explicitIsAnId && explicit.length > 2 && !['NADA', 'NULL', 'UNDEFINED'].includes(explicit.toUpperCase())) {
    return explicit.toUpperCase();
  }
  const fingerprint = [
    value(row, 'Compound', 'compound', 'Compound / Project', 'compound / project'),
    value(row, 'Property Type', 'property_type', 'PropertyType', 'Unit Type'),
    value(row, 'Deal Type', 'deal_type', 'DealType', 'Operation (Deal Type)'),
    value(row, 'Area (sqm)', 'area_sqm', 'Area', 'space_m2'),
    value(row, 'Price (EGP)', 'price', 'Price', 'price_egp'),
    value(row, 'Owner Phone', 'owner_phone', 'Phone', 'Contact Phone', 'mobile'),
  ].map((item) => String(item).trim().toLowerCase()).join('|');
  return `XLS-${createHash('sha256').update(fingerprint).digest('hex').slice(0, 16).toUpperCase()}`;
}

function toWorkbookRow(listing) {
  return {
    // Never a row id: a reference is a reference. See isRowIdShaped.
    'Reference Code': listing.ref_id || listing.reference_code || listing.code || listing.unit_code || '',
    Compound: listing.compound || '',
    'Zone / Area': listing.location_area || listing.city || '',
    'Property Type': listing.property_type || '',
    'Deal Type': listing.deal_type || '',
    'Price (EGP)': listing.price ?? 0,
    Currency: listing.price_currency || 'EGP',
    'Area (sqm)': listing.area_sqm ?? 0,
    Bedrooms: listing.bedrooms ?? 0,
    Bathrooms: listing.bathrooms ?? 0,
    Furnishing: listing.finishing_type || listing.furnishing_status || '',
    Status: listing.status || '',
    Verified: Boolean(listing.verified_at),
    'Publish to Client': Boolean(listing.published_at),
    'Owner / Contact Name': listing.owner_name || listing.broker_name || '',
    'Owner Phone': listing.owner_phone || listing.broker_phone || '',
    'Source Channel': listing.source_channel || listing.sync_source || '',
    'Property Finder Ref': listing.pf_reference_number || '',
    'Last Updated': listing.updated_at || listing.created_at || '',
    Notes: listing.description || '',
    'Supabase ID': listing.id,
  };
}

function writeWorkbook(rows, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const workbook = XLSX.utils.book_new();
  const all = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, all, WORKBOOK_SHEET);

  const available = rows.filter((row) => ['active', 'available'].includes(String(row.Status).toLowerCase()));
  const rentals = rows.filter((row) => String(row['Deal Type']).toLowerCase() === 'rent');
  const sales = rows.filter((row) => ['sale', 'resale', 'primary'].includes(String(row['Deal Type']).toLowerCase()));
  const review = rows.filter((row) => !row.Verified || !row['Publish to Client']);

  for (const [name, data] of [
    ['Available', available],
    ['Rentals', rentals],
    ['Sales', sales],
    ['Needs Review', review],
  ]) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data), name);
  }

  const readme = [
    ['Workbook', 'Sierra Estates inventory sync'],
    ['Source', 'Supabase public.listings'],
    ['Write-back', 'Use pnpm inventory:excel:push -- --file <path> --dry-run'],
    ['Warning', 'Do not add service-role keys to this workbook or commit them to git.'],
    ['Generated', new Date().toISOString()],
  ];
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(readme), 'README');
  XLSX.writeFile(workbook, file);
}

async function pull(options) {
  const supabase = requireSupabase();
  const PAGE_SIZE = 1000;
  let allListings = [];
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('listings')
      .select('id, reference_code, code, unit_code, compound, location_area, city, property_type, deal_type, price, price_currency, area_sqm, bedrooms, bathrooms, finishing_type, furnishing_status, status, verified_at, published_at, owner_name, owner_phone, broker_name, broker_phone, source_channel, sync_source, pf_reference_number, description, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .range(from, to);
    if (error) throw new Error(`Supabase listings pull failed at range ${from}-${to}: ${error.message}`);
    if (!data || data.length === 0) break;
    allListings.push(...data);
    console.log(`Fetched ${allListings.length} listings from Supabase...`);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  writeWorkbook(allListings.map(toWorkbookRow), options.file);
  console.log(`Wrote ${allListings.length} listings to ${options.file}`);
}

function readRows(file, sheetName) {
  if (!fs.existsSync(file)) throw new Error(`Workbook not found: ${file}`);
  const workbook = XLSX.readFile(file, { cellDates: true });
  const sheet = sheetName
    || (workbook.SheetNames.includes(WORKBOOK_SHEET) ? WORKBOOK_SHEET
      : workbook.SheetNames.includes('All_Units') ? 'All_Units'
        : workbook.SheetNames.includes('All Listings') ? 'All Listings'
          : workbook.SheetNames[0]);
  if (!workbook.Sheets[sheet]) throw new Error(`Worksheet not found: ${sheet}`);
  return XLSX.utils.sheet_to_json(workbook.Sheets[sheet], { defval: '' });
}

export function toListing(row) {
  // Compound: keep whatever we have; 'Unknown' placeholder so NOT NULL is satisfied — never drop the row
  const compound = String(value(row, 'Compound', 'compound', 'Compound / Project', 'compound / project', 'Project')).trim() || 'Unknown';
  const propertyType = String(value(row, 'Property Type', 'property_type', 'PropertyType', 'propertytype', 'Unit Type', 'unit_type', 'Type')).trim() || 'Unknown';
  let dealType = String(value(row, 'Deal Type', 'deal_type', 'DealType', 'dealtype', 'Operation (Deal Type)', 'Operation', 'deal')).trim().toLowerCase();
  if (dealType.includes('rent') || dealType.includes('ايجار') || dealType.includes('إيجار')) dealType = 'rent';
  else if (dealType.includes('resale') || dealType.includes('re-sale')) dealType = 'resale';
  else if (dealType.includes('sale') || dealType.includes('بيع') || dealType.includes('primary')) dealType = 'sale';
  else dealType = 'rent'; // sensible default — never reject a row over this

  let price = numberValue(value(row, 'Price (EGP)', 'Monthly Rent (EGP)', 'Price (EGP)', 'price', 'price_egp', 'Price', 'total price', 'Price Display'));
  if (price > 500000000 || price < 0) {
    const notePrice = numberValue(value(row, 'Notes', 'Description / Notes', 'description', 'notes'));
    if (notePrice > 0 && notePrice <= 500000000) {
      price = notePrice;
    } else {
      price = 0;
    }
  }
  price = Math.round(price * 100) / 100;

  let area = numberValue(value(row, 'Area (sqm)', 'area_sqm', 'Area', 'space_m2', 'space'));
  if (area > 100000 || area < 0) {
    area = 0;
  }
  area = Math.round(area * 100) / 100;

  const isVerified = String(value(row, 'Verified', 'verified', 'Listing Status')).toLowerCase().includes('verified');

  const ref = stableReference(row);
  const code = safeCode(value(row, 'Code', 'code', 'Reference Code', 'reference_code', 'Unit Code', 'UnitCode'));
  const unitCode = String(value(row, 'Unit Code', 'UnitCode', 'unit_code')).trim() || null;
  const title = String(value(row, 'Title', 'title')).trim() || `${propertyType} in ${compound} (${code || unitCode || ref})`;

  const rawStatus = String(value(row, 'Status', 'status', 'Listing Status')).trim().toLowerCase();
  let status = 'available';
  if (['archived', 'archive'].includes(rawStatus)) status = 'archived';
  else if (['reserved', 'pending'].includes(rawStatus)) status = 'reserved';
  else if (['sold', 'rented'].includes(rawStatus)) status = 'sold';
  else if (['active', 'available'].includes(rawStatus)) status = 'available';
  else status = 'available';

  let ownerPhone = String(value(row, 'Owner Phone', 'Contact Phone', 'Phone', 'owner_phone', 'mobile')).trim() || null;
  if (!ownerPhone) {
    const avail = String(value(row, 'Availability', 'availability')).trim();
    if (avail.replace(/\D/g, '').length >= 10) {
      ownerPhone = avail;
    }
  }

  return {
    ref_id: ref,
    reference_code: ref,
    title,
    code,
    unit_code: unitCode,
    compound,
    location_area: String(value(row, 'Zone / Area', 'zone', 'location_area', 'Location', 'Zone / District')).trim() || 'New Cairo',
    city: 'Cairo',
    property_type: propertyType,
    deal_type: dealType,
    price,
    price_currency: String(value(row, 'Currency', 'price_currency')).trim() || 'EGP',
    area_sqm: area,
    bedrooms: Math.max(0, Math.trunc(numberValue(value(row, 'Bedrooms', 'bedrooms', 'rooms', 'beds')))),
    bathrooms: Math.max(0, Math.trunc(numberValue(value(row, 'Bathrooms', 'bathrooms', 'baths')))),
    finishing_type: String(value(row, 'Furnishing', 'Furnishing Status', 'Finishing', 'finishing_type', 'finishing')).trim() || null,
    status,
    verified_at: isVerified ? new Date().toISOString() : null,
    // published_at is NOT written here (2027-01-01).
    //
    // It used to be `isPublish ? new Date().toISOString() : null`, which made the
    // column mean "the moment this file was imported" for every row the push
    // touched, and erased the date on any row the sheet did not read as
    // publishable. The date a card prints is not an import timestamp: it is the
    // moment the unit first became client-visible, and the publish gate stamps it
    // once, when publish_to_client goes false to true
    // (public.listings_auto_publish, `new.published_at := coalesce(new.published_at, now())`).
    // An import that can overwrite or null that is a second, quieter author of the
    // same fact. Omitting the column leaves the gate's value alone on update, and
    // lets the gate set it on insert.
    owner_name: String(value(row, 'Owner / Contact Name', 'Contact Name', 'ContactName', 'owner_name', 'name')).trim() || null,
    owner_phone: ownerPhone,
    source_channel: String(value(row, 'Source Channel', 'source_channel', 'SourceFile')).trim() || 'excel_import',
    pf_reference_number: String(value(row, 'Property Finder Ref', 'pf_reference_number')).trim() || null,
    description: String(value(row, 'Notes', 'Description / Notes', 'description', 'notes', 'Listing Description / Notes')).trim() || null,
    sync_source: 'excel_import',
    updated_at: new Date().toISOString(),
  };
}

async function push(options) {
  const rows = readRows(options.file, options.sheet);
  const valid = rows.map(toListing); // every row converts — nulls written, nothing dropped

  // Deduplicate by ref_id so Postgres ON CONFLICT never sees the same key twice in one statement
  const dedupedMap = new Map();
  for (const item of valid) {
    dedupedMap.set(item.ref_id, item);
  }
  const listings = Array.from(dedupedMap.values());

  if (options.dryRun) {
    console.log(`Dry run: ${listings.length} listing(s) would be upserted (${rows.length - listings.length} duplicate ref_ids merged).`);
    return;
  }
  const supabase = requireSupabase();
  const BATCH_SIZE = 250;
  let totalUpserted = 0;
  // Strip `status` from the upsert so existing archived/reserved records in Supabase
  // are not silently re-activated by the default 'available' fallback.
  const safeListings = listings.map(({ status, ...rest }) => rest);
  for (let i = 0; i < safeListings.length; i += BATCH_SIZE) {
    const chunk = safeListings.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from('listings').upsert(chunk, { onConflict: 'ref_id' });
    if (error) throw new Error(`Supabase listings push failed at batch ${Math.floor(i / BATCH_SIZE) + 1}: ${error.message}`);
    totalUpserted += chunk.length;
    console.log(`Upserted ${totalUpserted}/${safeListings.length} listings...`);
  }
  console.log(`Successfully upserted ${totalUpserted} listing(s) into Supabase.`);
}

async function main() {
  loadEnv();
  const options = parseArgs();
  await (options.command === 'pull' ? pull(options) : push(options));
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('sync-inventory-excel-supabase.mjs');
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Inventory Excel sync failed: ${error.message}`);
    process.exitCode = 1;
  });
}
