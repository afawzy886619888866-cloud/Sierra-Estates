#!/usr/bin/env node
/**
 * Sierra Estates — Sheets Consolidation Planner (READ-ONLY)
 * ──────────────────────────────────────────────────────────
 * The working spreadsheet grew status-per-tab layouts (owner outreach
 * statuses, old intake tabs, per-role copies). This tool plans their
 * consolidation into the clean structured master layout:
 *
 *   Master_Inventory     unit rows (Unit_Code key)
 *   Owners Master        owner rows (Owner_Phone key) + status column
 *   Client_Requests      client request intake
 *   Careers_Applicants   careers intake
 *   Real_Available_Units verified availability mirror
 *
 * It NEVER writes, renames, or deletes anything — it only reads the tab
 * list (live or from --tabs-from JSON) and emits a plan. Applying the plan
 * is a human/operator decision through audited tooling.
 *
 * Sources:
 *   live    GOOGLE_SERVICE_ACCOUNT_KEY (+ GOOGLE_SHEET_ID alias chain)
 *   mock    --tabs-from <file.json>  ["Tab A", "Tab B", …]
 *
 * Exit codes: 0 ok · 2 not configured / no tabs · 1 error.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MASTER_TABS = [
  'Master_Inventory',
  'Owners Master',
  'Client_Requests',
  'Careers_Applicants',
  'Real_Available_Units',
];

/** Owner-outreach status tabs → their values merge into Owners Master. */
const OWNER_STATUS_TAB_RE = /^(available|negotiating|brokers?|inactive|no[_\s-]?reply|general[_\s-]?reply|owner[_\s-]?(available|rent|resale)|ملاك)/i;

/** Old intake/legacy shapes → rows merge into Master_Inventory. */
const LEGACY_INVENTORY_RE = /^(units?|sheet ?1|inventory(?![-_ ]?os)|listings?|real[_\s-]?units|master(?![_\s-]?inventory))/i;

/** System/infra tabs that must never be touched. */
const PROTECTED_RE = /^(requests|applicants|careers|pipeline|logs?|audit)/i;

function classifyTab(name) {
  const n = String(name || '').trim();
  if (MASTER_TABS.some((m) => n.toLowerCase() === m.toLowerCase())) return { action: 'keep', target: n };
  if (OWNER_STATUS_TAB_RE.test(n)) return { action: 'merge', target: 'Owners Master', note: 'owner status → Status column' };
  if (LEGACY_INVENTORY_RE.test(n)) return { action: 'merge', target: 'Master_Inventory', note: 'unit rows → Unit_Code keyed rows' };
  if (PROTECTED_RE.test(n)) return { action: 'keep', target: n, note: 'protected intake/audit tab' };
  return { action: 'archive', target: 'Archive (operator review)', note: 'unrecognized — never auto-deleted' };
}

function buildPlan(tabNames, { withCounts = false } = {}) {
  const entries = tabNames.map((name, i) => {
    const c = classifyTab(name);
    return {
      tab: name,
      action: c.action,
      target: c.target,
      note: c.note ?? '',
      ...(withCounts ? { rowCount: null } : {}),
      _order: i,
    };
  });
  const summary = {
    tabsTotal: entries.length,
    keep: entries.filter((e) => e.action === 'keep').length,
    merge: entries.filter((e) => e.action === 'merge').length,
    archive: entries.filter((e) => e.action === 'archive').length,
  };
  return {
    generatedAt: new Date().toISOString(),
    mode: 'READ-ONLY plan — nothing is written, renamed or deleted',
    masterLayout: MASTER_TABS,
    summary,
    tabs: entries,
    applyNote: 'Apply manually or via a reviewed admin route; archiving means moving the tab aside, never deletion.',
  };
}

// ── live tab list (read-only metadata fetch) ─────────────────────────────
function parseServiceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  // Raw JSON first, then base64-encoded JSON.
  for (const candidate of [raw, Buffer.from(raw, 'base64').toString('utf8')]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed?.client_email && parsed?.private_key) return parsed;
    } catch { /* try next encoding */ }
  }
  return null;
}

async function getAccessToken(creds) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = b64({ alg: 'RS256', typ: 'JWT' });
  const claims = b64({
    iss: creds.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(`${header}.${claims}`)
    .sign(creds.private_key)
    .toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  if (!res.ok) throw new Error(`Google token endpoint ${res.status}`);
  const json = await res.json();
  return json.access_token;
}

async function fetchLiveTabs() {
  const creds = parseServiceAccount();
  const spreadsheetId =
    process.env.GOOGLE_SHEET_ID || process.env.TELEGRAM_MASTER_SHEET_ID || process.env.UNITS_SHEET_ID || process.env.MASTER_SHEET_ID;
  if (!creds || !spreadsheetId) return null;
  const token = await getAccessToken(creds);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets(properties(title,gridProperties(rowCount)))`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Sheets metadata ${res.status}`);
  const json = await res.json();
  return (json.sheets || []).map((s) => ({
    name: s.properties?.title ?? '',
    rows: s.properties?.gridProperties?.rowCount ?? null,
  }));
}

// ── self-test ────────────────────────────────────────────────────────────
function selfTest() {
  const mockTabs = [
    'Master_Inventory',
    'Owners Master',
    'Client_Requests',
    'Careers_Applicants',
    'Real_Available_Units',
    'Available',
    'Negotiating',
    'Brokers',
    'No_Reply',
    'General Reply',
    'Inactive',
    'Units',
    'Sheet 1',
    'Owner Rent',
    'Requests',
  ];
  const plan = buildPlan(mockTabs);
  const byName = Object.fromEntries(plan.tabs.map((t) => [t.tab, t]));
  const expectations = [
    ['masters kept', ['Master_Inventory', 'Owners Master', 'Client_Requests', 'Careers_Applicants', 'Real_Available_Units'].every((m) => byName[m]?.action === 'keep')],
    ['owner status tabs → Owners Master', ['Available', 'Negotiating', 'Brokers', 'No_Reply', 'General Reply', 'Inactive', 'Owner Rent'].every((m) => byName[m]?.action === 'merge' && byName[m]?.target === 'Owners Master')],
    ['legacy inventory tabs → Master_Inventory', ['Units', 'Sheet 1'].every((m) => byName[m]?.action === 'merge' && byName[m]?.target === 'Master_Inventory')],
    ['protected intake kept', byName['Requests']?.action === 'keep'],
    ['summary counts', plan.summary.tabsTotal === 15 && plan.summary.keep === 6 && plan.summary.merge === 9],
    ['read-only mode asserted', plan.mode.includes('READ-ONLY')],
  ];
  const failed = expectations.filter(([, ok]) => !ok);
  for (const [name, ok] of expectations) console.log(`${ok ? '✓' : '✗'} ${name}`);
  console.log(`\nself-test: ${expectations.length - failed.length}/${expectations.length} checks passed`);
  if (failed.length) { console.error('FAILED:', failed.map(([n]) => n).join(', ')); process.exit(1); }
}

// ── main ─────────────────────────────────────────────────────────────────
async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) { selfTest(); return; }

  const tabsFromFile = args.indexOf('--tabs-from');
  let tabNames = [];
  let liveCounts = null;

  if (tabsFromFile !== -1) {
    const file = args[tabsFromFile + 1];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    tabNames = Array.isArray(parsed) ? parsed : (parsed?.tabs || []);
  } else {
    const liveTabs = await fetchLiveTabs();
    if (liveTabs === null) {
      console.error('Not configured: set GOOGLE_SERVICE_ACCOUNT_KEY + GOOGLE_SHEET_ID, or pass --tabs-from <mock.json>');
      process.exit(2);
    }
    tabNames = liveTabs.map((t) => t.name);
    liveCounts = new Map(liveTabs.map((t) => [t.name, t.rows]));
  }

  if (!tabNames.length) {
    console.error('No tabs found.');
    process.exit(2);
  }

  const live = liveCounts !== null;
  const plan = buildPlan(tabNames, { withCounts: live });
  if (live) {
    for (const t of plan.tabs) if (liveCounts.has(t.tab)) t.rowCount = liveCounts.get(t.tab);
  }

  const outPath = args[args.indexOf('--out') + 1] || 'data/sheets-consolidation-plan.json';
  fs.mkdirSync(path.dirname(outPath) || '.', { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(plan, null, 2));

  console.log('═'.repeat(60));
  console.log(`Sheets consolidation plan (${live ? 'LIVE read' : 'mock'} · ${tabNames.length} tabs)`);
  console.log(`  keep:    ${plan.summary.keep}`);
  console.log(`  merge:   ${plan.summary.merge}`);
  console.log(`  archive: ${plan.summary.archive}`);
  console.log(`  plan:    ${outPath} (READ-ONLY — nothing written to Sheets)`);
  console.log('═'.repeat(60));
}

main().catch((e) => { console.error(`[sheets-consolidation-plan] ${e.message}`); process.exit(1); });
