#!/usr/bin/env node
/**
 * build-compound-catalog.mjs — regenerate the /request compound list from real data.
 *
 * Sources (all real, nothing invented):
 *   1. public.compounds          — the curated compound table the site already reads.
 *   2. public.listings.compound  — the live inventory's own compound strings, canonicalised
 *                                  through workflows/lib/compound-canonical.js (the shared
 *                                  gazetteer the intake bots already use), so "east town",
 *                                  "mevida", "rehab", "sodic" collapse onto one row each.
 *   3. lib/site/data.ts HZDATA   — developer + zone labels for the compounds it carries.
 *
 * Writes apps/sierra-estates-realty/lib/site/compound-catalog.ts
 *
 * Run:  SUPABASE_DB_PASSWORD=... node scripts/build-compound-catalog.mjs
 * (host/user are the Supabase pooler; see docs/operations.)
 */
import { Client } from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveCanonicalCompound, COMPOUND_GAZETTEER } = require('../workflows/lib/compound-canonical.js');

const OUT = 'apps/sierra-estates-realty/lib/site/compound-catalog.ts';
const DATA_TS = 'apps/sierra-estates-realty/lib/site/data.ts';

// Area-only / non-compound canonicals that must never be a dropdown row.
const AREA_ONLY = new Set([
  'New Cairo (General)', 'New Cairo', 'Unknown', 'Other', '5th Settlement',
  'Sheikh Zayed', '6th Of October', '6th of October', 'Dubai (General)',
  'New-Capital', 'Mostasmerin Gnobeya', 'Second District Villas', 'Al Koronfel', 'Mokattam',
]);

// The inventory spells the same compound several ways. These are duplicate
// spellings of one place, folded onto the name the site already uses.
const SPELLING_MERGE = new Map([
  ['Al Banafseg', 'Al Banafsaj'],
  ['Al Narges (New Cairo)', 'Al Narges'],
  ['Swan Lake', 'Swan Lake Residence'],
  ['South Academy (New Cairo)', 'South Academy'],
  ['North 90 (New Cairo)', 'North 90th'],
  ['Beit El Watan', 'Beit Al Watan'],
  ['El Shorouk', 'El Shorouk City'],
  ['Hacienda Bay, North Coast', 'Hacienda Bay'],
  ['Azzar New Cairo', 'Azzar'],
]);
// Junk that the inventory's free-text column produces.
const JUNK = /(\$|!!!|\?\?|https?:|@|^\d{4}-\d{2}-\d{2}|for delicate|broker|وسيط|other|unknown|your studio|banfcg|top view)/i;

function loadHz() {
  const src = readFileSync(DATA_TS, 'utf8');
  const map = new Map();
  for (const m of src.matchAll(/\{ id: \d+, n: '([^']+)'[^}]*\}/g)) {
    const obj = m[0];
    const z = /\bz:\s*'([^']+)'/.exec(obj);
    const d = /\bdev:\s*'([^']+)'/.exec(obj);
    map.set(m[1], { z: z ? z[1] : undefined, d: d ? d[1] : undefined });
  }
  return map;
}

function aliasMap() {
  const out = new Map();
  for (const [alias, canonical] of Object.entries(COMPOUND_GAZETTEER)) {
    if (!out.has(canonical)) out.set(canonical, new Set());
    out.get(canonical).add(alias);
  }
  return out;
}

async function main() {
  const rawHz = loadHz();
  const aliases = aliasMap();

  // Fold duplicate spellings once, up front, so a merged name keeps the
  // developer/zone label from either spelling.
  const hz = new Map();
  for (const [name, info] of rawHz) {
    const key = SPELLING_MERGE.get(name) || name;
    const prev = hz.get(key);
    hz.set(key, {
      z: prev?.z || info.z,
      d: prev?.d || info.d,
    });
  }

  const client = new Client({
    host: process.env.SUPABASE_DB_HOST || 'aws-1-eu-west-1.pooler.supabase.com',
    port: 5432,
    user: process.env.SUPABASE_DB_USER || 'postgres.tyubilswpgmyjiaiyogh',
    password: process.env.SUPABASE_DB_PASSWORD,
    database: 'postgres',
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const tableRows = (await client.query('select name, zone from compounds')).rows;
  const invRows = (await client.query(
    `select compound, count(*)::int n from listings
      where compound is not null and btrim(compound) <> ''
      group by 1`,
  )).rows;
  await client.end();

  /** canonical name → { count, raw: Set } */
  const tally = new Map();
  for (const r of invRows) {
    const resolved = resolveCanonicalCompound(r.compound);
    const canonical = SPELLING_MERGE.get(resolved) || resolved;
    if (!canonical || AREA_ONLY.has(canonical) || JUNK.test(canonical)) continue;
    const cur = tally.get(canonical) || { count: 0, raw: new Set() };
    cur.count += Number(r.n) || 0;
    cur.raw.add(String(r.compound));
    tally.set(canonical, cur);
  }

  const tableZones = new Map();
  for (const r of tableRows) {
    const name = SPELLING_MERGE.get(String(r.name)) || String(r.name);
    if (!tableZones.has(name) || r.zone) tableZones.set(name, r.zone ? String(r.zone) : tableZones.get(name));
  }
  const names = new Set([...tableZones.keys(), ...hz.keys(), ...tally.keys()]);

  const entries = [];
  for (const name of names) {
    if (AREA_ONLY.has(name) || JUNK.test(name)) continue;
    const t = tally.get(name);
    const count = t ? t.count : 0;
    const fromTable = tableZones.has(name);
    const fromHz = hz.has(name);
    // Keep anything the curated table or the site data carries, plus inventory
    // compounds with real stock behind them. Drops one-off free-text noise.
    if (!fromTable && !fromHz && count < 8) continue;
    const zone = tableZones.get(name) || hz.get(name)?.z;
    const dev = hz.get(name)?.d;
    const al = aliases.get(name);
    entries.push({
      n: name,
      ...(zone ? { z: zone } : {}),
      ...(dev ? { d: dev } : {}),
      c: count,
      ...(al ? { a: [...al].filter((x) => x !== name.toLowerCase()).sort() } : {}),
    });
  }

  entries.sort((x, y) => (y.c - x.c) || x.n.localeCompare(y.n));

  const body = entries
    .map((e) => {
      const parts = [`n: ${JSON.stringify(e.n)}`];
      if (e.z) parts.push(`z: ${JSON.stringify(e.z)}`);
      if (e.d) parts.push(`d: ${JSON.stringify(e.d)}`);
      parts.push(`c: ${e.c}`);
      if (e.a) parts.push(`a: ${JSON.stringify(e.a)}`);
      return `  { ${parts.join(', ')} },`;
    })
    .join('\n');

  const file = `/**
 * compound-catalog.ts — GENERATED FILE, do not hand-edit.
 *
 * Regenerate with: SUPABASE_DB_PASSWORD=... node scripts/build-compound-catalog.mjs
 *
 * Every row is real: the compound exists in public.compounds, in the site's
 * own HZDATA, or in live inventory after canonicalisation through
 * workflows/lib/compound-canonical.js. c = live listing count.
 */
export interface CompoundCatalogEntry {
  /** canonical name */
  n: string;
  /** zone label when known */
  z?: string;
  /** developer when known */
  d?: string;
  /** live inventory count */
  c: number;
  /** aliases that resolve to this compound (search only) */
  a?: string[];
}

export const COMPOUND_CATALOG: CompoundCatalogEntry[] = [
${body}
];
`;

  writeFileSync(OUT, file, 'utf8');
  console.log(`wrote ${OUT}: ${entries.length} compounds`);
  const top = entries.slice(0, 12).map((e) => `${e.n}(${e.c})`).join(', ');
  console.log('top:', top);
}

main().catch((e) => { console.error(e); process.exit(1); });
