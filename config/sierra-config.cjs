'use strict';
/**
 * Sierra Estates configuration — the only place a sheet, tab or project ref is
 * resolved.
 *
 * WHY (2026-12-26). The master sheet id was written into 55 files and the tab
 * gid into about twenty, with three different gids in circulation. One of them
 * belonged to a third, older workbook: on the public gviz CSV path
 * Google ignores an unknown gid and answers with the FIRST tab, so a reader that
 * asked for "the owner tab" silently read whatever tab happened to be first,
 * and on the authenticated Sheets API path it threw "gid not found". Nobody got
 * the rows they asked for, and every run looked green. This module makes that
 * class of mistake impossible to repeat silently: one file names the workbook,
 * the tab and the project, the environment can override them, and a retired
 * identity is refused instead of resolved.
 *
 * Precedence is fixed here and documented in config/README.md. Values are read
 * on every access, not cached at require time, because the workflows load
 * infra/.secrets.env into process.env AFTER their imports run
 * (loadWorkflowEnv in workflows/lib/google-sheets.js).
 *
 *   const { MASTER } = require('../../config/sierra-config.cjs');
 *   MASTER.workbookId  MASTER.tabGid  MASTER.tabName  MASTER.range
 *
 *   const { ownerLane } = require('../../config/sierra-config.cjs');
 *   ownerLane().filter.column / .equals
 *
 *   const { supabase } = require('../../config/sierra-config.cjs');
 *   supabase().url
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CONFIG_PATH = path.join(__dirname, 'sierra.config.json');
const RAW = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

const sha256 = (value) => crypto.createHash('sha256').update(String(value || '')).digest('hex');

const RETIRED_WORKBOOK_HASHES = new Set(RAW.retiredSha256?.workbookIds || []);
const RETIRED_GID_HASHES = new Set(RAW.retiredSha256?.tabGids || []);
const RETIRED_REF_HASHES = new Set(RAW.retiredSha256?.supabaseRefs || []);

/** Workbook id, most specific name first. One order, documented. */
const WORKBOOK_ENV = [
  'MASTER_SHEET_ID',
  'UNITS_SHEET_ID',
  'INVENTORY_SHEET_ID',
  'GOOGLE_SHEET_ID',
  'TELEGRAM_MASTER_SHEET_ID',
];

/** Tab gid, same idea. */
const GID_ENV = [
  'MASTER_SHEET_GID',
  'UNITS_SHEET_GID',
  'OWNERS_SHEET_GID',
  'INVENTORY_SHEET_GID',
  'GOOGLE_SHEET_GID',
];

/** Tab name override (workflow 14 already honours it). */
const TAB_NAME_ENV = ['MASTER_INVENTORY_TAB'];

const SUPABASE_URL_ENV = ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SIERRA_SUPABASE_URL'];

function fromEnv(names) {
  for (const name of names) {
    const raw = process.env[name];
    if (raw && String(raw).trim()) return { value: String(raw).trim(), name };
  }
  return null;
}

function refuse(kind, value, source, fix) {
  return new Error(
    `[sierra-config] ${source} sets a retired ${kind} (${value}). ${fix} ` +
      `See config/sierra.config.json (retired) and config/README.md.`,
  );
}

function resolveWorkbookId() {
  const hit = fromEnv(WORKBOOK_ENV);
  if (!hit) return RAW.master.workbookId;
  if (RETIRED_WORKBOOK_HASHES.has(sha256(hit.value))) {
    throw refuse(
      'workbook id',
      hit.value,
      hit.name,
      `Unset it or point it at ${RAW.master.workbookId} (${RAW.master.workbookTitle}).`,
    );
  }
  if (!/^[A-Za-z0-9_-]{20,}$/.test(hit.value)) {
    throw new Error(`[sierra-config] ${hit.name} is not a spreadsheet id: ${JSON.stringify(hit.value)}`);
  }
  return hit.value;
}

function resolveTabGid() {
  const hit = fromEnv(GID_ENV);
  if (!hit) return String(RAW.master.tabGid);
  if (RETIRED_GID_HASHES.has(sha256(hit.value))) {
    throw refuse(
      'tab gid',
      hit.value,
      hit.name,
      `Unset it or use ${RAW.master.tabGid} (${RAW.master.tabName}).`,
    );
  }
  if (!/^\d+$/.test(hit.value)) {
    throw new Error(`[sierra-config] ${hit.name} is not a tab gid: ${JSON.stringify(hit.value)}`);
  }
  return hit.value;
}

function resolveTabName() {
  const hit = fromEnv(TAB_NAME_ENV);
  return hit ? hit.value : RAW.master.tabName;
}

function supabaseRefOf(url) {
  const m = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url || '').trim());
  return m ? m[1] : '';
}

/**
 * The master workbook, resolved. Getter-backed so a reader that assigns
 * `const SHEET_ID = MASTER.workbookId` after its env load gets the loaded value,
 * exactly as the hand-written `process.env.X || 'literal'` lines did.
 */
const MASTER = Object.freeze({
  get workbookId() {
    return resolveWorkbookId();
  },
  get tabGid() {
    return resolveTabGid();
  },
  get tabName() {
    return resolveTabName();
  },
  get title() {
    return RAW.master.workbookTitle;
  },
  get columnRange() {
    return RAW.master.columnRange;
  },
  /** A1 range for the Sheets API: explicit tab, never "the first tab". */
  get range() {
    const tab = resolveTabName().replace(/'/g, "''");
    return `'${tab}'!${RAW.master.columnRange}`;
  },
  /** Public CSV export of the master tab (no gid needed: export follows the tab in the URL). */
  get csvUrl() {
    return (
      `https://docs.google.com/spreadsheets/d/${resolveWorkbookId()}/export?format=csv` +
      `&gid=${resolveTabGid()}`
    );
  },
  /** gviz CSV of the master tab — the anonymous fallback path. */
  get gvizUrl() {
    return (
      `https://docs.google.com/spreadsheets/d/${resolveWorkbookId()}/gviz/tq?tqx=out:csv` +
      `&gid=${resolveTabGid()}`
    );
  },
});

/** A human-readable view tab (never a code source). */
function view(name) {
  const entry = RAW.views && RAW.views[name];
  if (!entry) throw new Error(`[sierra-config] no view named ${JSON.stringify(name)}`);
  return { tabName: entry.tabName, tabGid: String(entry.tabGid), note: entry.note || '' };
}

/**
 * The owner-outreach lane: the master tab, filtered to the rows that belong to
 * it. Before 2026-12-26 the lane read the whole tab, so brokers received the
 * owner intro. The filter is PROPOSED, not approved: it awaits Ahmed's decision
 * of 2026-12-26 and drops 407 broker numbers from the lane.
 */
function ownerLane() {
  const raw = RAW.ownerLane || {};
  const filter = raw.filter || { column: '', equals: '' };
  // OFF BY DEFAULT (2026-12-26). Turning the filter on drops 407 broker numbers
  // from the lane, and nobody has approved that. So the switch exists and is
  // off: today every reader of this lane reads every row of Master_Inventory,
  // exactly as before this module existed. Switching it on is one environment
  // variable, no code change, and it is documented in config/README.md.
  const flag = String(process.env.SIERRA_OWNER_LANE_FILTER || '').trim().toLowerCase();
  const enabled = raw.enabled === true || flag === '1' || flag === 'true';
  return {
    workbookId: resolveWorkbookId(),
    tabGid: resolveTabGid(),
    tabName: resolveTabName(),
    enabled,
    filter: enabled
      ? { column: filter.column || '', equals: filter.equals || '' }
      : { column: '', equals: '' },
  };
}

/**
 * The Supabase project. `allowDefault: false` is for writers that must fail
 * closed when nobody configured them (workflows 08 and 14 keep their existing
 * "UNCONFIGURED" exit); readers get the canonical project by default.
 */
function supabase(opts = {}) {
  const allowDefault = opts.allowDefault !== false;
  const hit = fromEnv(SUPABASE_URL_ENV);
  if (!hit) {
    return { url: allowDefault ? RAW.supabase.url : '', ref: allowDefault ? RAW.supabase.ref : '', source: allowDefault ? 'default' : 'unset' };
  }
  const url = hit.value.replace(/\/+$/, '');
  const ref = supabaseRefOf(url);
  if (ref && RETIRED_REF_HASHES.has(sha256(ref))) {
    throw refuse(
      'Supabase project ref',
      ref,
      hit.name,
      `Point it at ${RAW.supabase.ref}. See config/sierra-system-manifest.json.`,
    );
  }
  return { url, ref, source: hit.name };
}

/** Everything resolved, for a log line or a support question. */
function describe() {
  let workbookId = '';
  let tabGid = '';
  let error = '';
  try {
    workbookId = resolveWorkbookId();
    tabGid = resolveTabGid();
  } catch (err) {
    error = err.message;
  }
  return {
    configPath: CONFIG_PATH,
    workbookId,
    tabGid,
    tabName: resolveTabName(),
    supabase: supabase({ allowDefault: false }).url,
    error,
  };
}

module.exports = {
  MASTER,
  view,
  ownerLane,
  supabase,
  describe,
  config: RAW,
  configPath: CONFIG_PATH,
};
