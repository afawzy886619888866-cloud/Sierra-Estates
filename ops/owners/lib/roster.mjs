/**
 * Sierra Estates, owner fleet: roster reader.
 *
 * The roster is `.github/agents/roster.yml`, and it is the single place that
 * says who owns what. This module is the only reader of it, so the runtime
 * (ops/owners/run.mjs) and the tests see exactly the same picture.
 *
 * WHY A NARROW PARSER
 * The repo has no YAML dependency at the root, and adding one to read a file
 * we author ourselves would mean a lockfile change for a parser. So this reads
 * only the `api_access` block of each owner, the part the runner must act on,
 * with a strict shape:
 *
 *     api_access:
 *       read_only: true
 *       postgrest:
 *         url_env: SUPABASE_URL
 *         key_env: SUPABASE_SERVICE_ROLE_KEY
 *         tables:
 *           - listings
 *       public:
 *         endpoints:
 *           - GET /api/inventory
 *       not_available:
 *         - "A note in quotes."
 *
 * Maps, scalar values and flat lists only. No anchors, no block scalars, no
 * multi-document files. Anything else throws with the line number rather than
 * being half-read, because a roster that is half-read is worse than a roster
 * that refuses to load.
 */

import fs from 'node:fs';
import path from 'node:path';

export const ROSTER_PATH = path.join('.github', 'agents', 'roster.yml');

/** Owners the fleet is defined for. A roster that loses one is broken. */
export const EXPECTED_OWNER_IDS = [
  'engines',
  'memory',
  'inventory',
  'crm',
  'admin-console',
  'client-pages',
  'outreach',
];

/** Auth classes an endpoint can require. Each maps to one env var in api.mjs. */
export const AUTH_CLASSES = ['public', 'internal', 'admin', 'cron', 'postgrest'];

const OWNER_LINE = /^ {2}- id: (\S+)\s*$/;
const OWNERS_KEY = /^owners:\s*$/;
const TOP_LEVEL_KEY = /^[a-z_]+:/;
const API_ACCESS_LINE = /^ {4}api_access:\s*$/;
const ENDPOINT_LINE = /^(GET|POST|PUT|PATCH|DELETE) (\/api\/\S+)$/;

function indentOf(line) {
  return line.length - line.trimStart().length;
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function coerce(value) {
  const bare = stripQuotes(value);
  if (bare === 'true') return true;
  if (bare === 'false') return false;
  if (bare === 'null' || bare === '~') return null;
  if (bare === '[]') return [];
  if (bare === '{}') return {};
  if (/^-?\d+$/.test(bare)) return Number(bare);
  return bare;
}

/**
 * Parse one indentation block into a plain object.
 * @param {{line:number, text:string}[]} lines
 */
function parseBlock(lines) {
  const out = {};
  let i = 0;

  while (i < lines.length) {
    const { text, line } = lines[i];
    const body = text.trim();
    if (!body || body.startsWith('#')) {
      i += 1;
      continue;
    }
    if (body.startsWith('- ')) {
      throw new Error(`roster.yml:${line}: list item where a key was expected`);
    }
    const colon = body.indexOf(':');
    if (colon < 0) {
      throw new Error(`roster.yml:${line}: expected "key: value", got "${body}"`);
    }
    const key = body.slice(0, colon).trim();
    const rest = body.slice(colon + 1).trim();
    const indent = indentOf(text);

    if (rest !== '') {
      out[key] = coerce(rest);
      i += 1;
      continue;
    }

    // Nested block: either a list of items or a map, decided by the first line.
    let j = i + 1;
    const nested = [];
    while (j < lines.length && (lines[j].text.trim() === '' || indentOf(lines[j].text) > indent)) {
      nested.push(lines[j]);
      j += 1;
    }
    if (nested.length === 0) {
      out[key] = {};
      i = j;
      continue;
    }
    const first = nested.find((l) => l.text.trim() !== '');
    if (first && first.text.trim().startsWith('- ')) {
      out[key] = parseList(nested);
    } else {
      out[key] = parseBlock(nested);
    }
    i = j;
  }

  return out;
}

function parseList(lines) {
  const items = [];
  let current = null;
  let currentIndent = 0;

  for (const { text, line } of lines) {
    const body = text.trim();
    if (!body || body.startsWith('#')) continue;
    if (body.startsWith('- ')) {
      if (current !== null) items.push(current);
      current = [body.slice(2).trim()];
      currentIndent = indentOf(text);
      continue;
    }
    if (current === null) {
      throw new Error(`roster.yml:${line}: list continuation before any item`);
    }
    if (indentOf(text) <= currentIndent) {
      throw new Error(`roster.yml:${line}: unexpected indentation inside a list`);
    }
    current.push(body);
  }
  if (current !== null) items.push(current);

  return items.map((parts) => {
    // A flat scalar list is the only shape api_access uses.
    if (parts.length === 1) return coerce(parts[0]);
    throw new Error(`roster.yml: nested list items are not supported (${parts.join(' / ')})`);
  });
}

/** Line range of the top-level `owners:` block, so standing rules are not read as owners. */
function ownerSection(lines) {
  const start = lines.findIndex((line) => OWNERS_KEY.test(line));
  if (start < 0) throw new Error('roster.yml: no top-level "owners:" block');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (TOP_LEVEL_KEY.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

/** Read the raw api_access lines for one owner. */
function apiAccessLinesFor(text, ownerId) {
  const lines = text.split('\n');
  const { start, end } = ownerSection(lines);
  let inOwner = false;
  const collected = [];

  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i];
    const ownerMatch = OWNER_LINE.exec(line);
    if (ownerMatch) {
      inOwner = ownerMatch[1] === ownerId;
      continue;
    }
    if (!inOwner) continue;

    if (API_ACCESS_LINE.test(line)) {
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() !== '' && indentOf(next) <= 4) break;
        collected.push({ line: j + 1, text: next });
        j += 1;
      }
      break;
    }
  }

  return collected;
}

function validateEndpoint(ownerId, entry) {
  if (typeof entry !== 'string') {
    throw new Error(`roster.yml: owner "${ownerId}" has a non-string endpoint entry`);
  }
  const match = ENDPOINT_LINE.exec(entry);
  if (!match) {
    throw new Error(
      `roster.yml: owner "${ownerId}" endpoint "${entry}" is not "<METHOD> /api/..."`,
    );
  }
  return { method: match[1], path: match[2] };
}

/**
 * Load the roster.
 * @param {string} root repository root
 * @returns {{path:string, owners:Map<string, object>, order:string[]}}
 */
export function loadRoster(root = process.cwd()) {
  const file = path.join(root, ROSTER_PATH);
  const text = fs.readFileSync(file, 'utf8');

  const order = [];
  {
    const lines = text.split('\n');
    const { start, end } = ownerSection(lines);
    for (let i = start + 1; i < end; i += 1) {
      const match = OWNER_LINE.exec(lines[i]);
      if (match) order.push(match[1]);
    }
  }

  const missing = EXPECTED_OWNER_IDS.filter((id) => !order.includes(id));
  if (missing.length) {
    throw new Error(`roster.yml: missing owner(s): ${missing.join(', ')}`);
  }

  const owners = new Map();
  for (const id of order) {
    const blockLines = apiAccessLinesFor(text, id);
    if (blockLines.length === 0) {
      throw new Error(`roster.yml: owner "${id}" has no api_access block`);
    }
    const apiAccess = parseBlock(blockLines);

    if (apiAccess.read_only !== true) {
      throw new Error(`roster.yml: owner "${id}" must declare api_access.read_only: true`);
    }
    for (const cls of Object.keys(apiAccess)) {
      if (cls === 'read_only' || cls === 'not_available') continue;
      if (!AUTH_CLASSES.includes(cls)) {
        throw new Error(`roster.yml: owner "${id}" has unknown auth class "${cls}"`);
      }
    }

    const endpoints = [];
    for (const cls of AUTH_CLASSES) {
      const section = apiAccess[cls];
      if (!section) continue;
      const list = cls === 'public' ? section.endpoints : section.endpoints;
      if (list == null) continue;
      if (!Array.isArray(list)) {
        throw new Error(`roster.yml: owner "${id}" ${cls}.endpoints must be a list`);
      }
      for (const raw of list) {
        const { method, path: routePath } = validateEndpoint(id, raw);
        endpoints.push({ auth: cls, method, path: routePath });
      }
    }

    const postgrest = apiAccess.postgrest || {};
    const tables = Array.isArray(postgrest.tables) ? postgrest.tables.map(String) : [];

    owners.set(id, {
      id,
      apiAccess,
      endpoints,
      tables,
      urlEnv: postgrest.url_env || null,
      keyEnv: postgrest.key_env || null,
      notAvailable: Array.isArray(apiAccess.not_available)
        ? apiAccess.not_available.map(String)
        : [],
    });
  }

  return { path: file, owners, order };
}

/**
 * Read one flat list block (`owns_paths:`, `owns_tables:`) for one owner.
 *
 * Same narrow contract as apiAccessLinesFor: indentation decides, `[]` means an
 * empty list, and anything else throws rather than being half-read.
 */
function ownerListBlock(text, ownerId, key) {
  const lines = text.split('\n');
  const { start, end } = ownerSection(lines);
  const head = new RegExp(`^ {4}${key}:`);
  let inOwner = false;

  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i];
    const ownerMatch = OWNER_LINE.exec(line);
    if (ownerMatch) {
      inOwner = ownerMatch[1] === ownerId;
      continue;
    }
    if (!inOwner || !head.test(line)) continue;

    const inline = line.slice(line.indexOf(':') + 1).trim();
    if (inline === '[]') return [];
    if (inline !== '') throw new Error(`roster.yml:${i + 1}: ${key} must be a block list`);

    const items = [];
    for (let j = i + 1; j < end; j += 1) {
      const next = lines[j];
      if (next.trim() === '' || next.trim().startsWith('#')) continue;
      if (indentOf(next) <= 4) break;
      const item = /^- (.+)$/.exec(next.trim());
      if (!item) throw new Error(`roster.yml:${j + 1}: ${key} holds a non-list line`);
      items.push(stripQuotes(item[1]));
    }
    return items;
  }

  throw new Error(`roster.yml: owner "${ownerId}" has no ${key} block`);
}

/**
 * Load what each owner declares it owns: the paths it may commit to and the
 * tables it custodies.
 *
 * `loadRoster` answers "what may this owner read" (api_access). This answers
 * "what may this owner write", which is what a path guard needs. Both read the
 * same file, so the roster stays the single list.
 *
 * @param {string} root repository root
 * @returns {{path:string, owners:Map<string, {id:string, ownsPaths:string[], ownsTables:string[]}>, order:string[]}}
 */
export function loadOwnership(root = process.cwd()) {
  const file = path.join(root, ROSTER_PATH);
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const { start, end } = ownerSection(lines);

  const order = [];
  for (let i = start + 1; i < end; i += 1) {
    const match = OWNER_LINE.exec(lines[i]);
    if (match) order.push(match[1]);
  }

  const owners = new Map();
  for (const id of order) {
    owners.set(id, {
      id,
      ownsPaths: ownerListBlock(text, id, 'owns_paths'),
      ownsTables: ownerListBlock(text, id, 'owns_tables'),
    });
  }

  return { path: file, owners, order };
}

/** Which env var an endpoint of a given auth class needs, if any. */
export function keyEnvFor(owner, auth) {
  if (auth === 'public') return null;
  const section = owner.apiAccess[auth];
  if (!section) return null;
  return section.key_env || section.session_env || null;
}
