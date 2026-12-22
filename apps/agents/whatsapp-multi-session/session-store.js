'use strict';

/**
 * Sierra Estates — where a WhatsApp line's session lives
 * ──────────────────────────────────────────────────────
 * The engine keeps two things per line: `<line>.data.json` (the credential
 * snapshot it loads at start) and `profile-<line>/` (the persistent Chromium
 * profile). Those two files are the difference between a line that comes back on
 * its own and a line that asks for a QR scan every morning, so this module owns
 * three rules about them:
 *
 *  1. They live in one explicit folder, outside the git working tree and outside
 *     any temp directory, named by WHATSAPP_SESSION_DIR or by a per-user default.
 *     A path under temp is refused: everything in temp is deleted by something,
 *     and a session deleted by a cleanup script reads as "WhatsApp logged us out".
 *  2. Every start, restore, connect and logout is written to a journal next to
 *     the folder. When a session dies, the journal says which of the ways it
 *     died instead of leaving a guess.
 *  3. A confirmed-good session is copied to storage after a successful connect
 *     and restored before the browser opens, but never after an explicit logout:
 *     putting invalidated credentials back is what turns one logout into a QR
 *     scan every time.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { packLine, unpackInto } = require('./session-archive');

/** A data file smaller than this is not a session (wa-automate writes "LOGGED OUT"). */
const MIN_SESSION_BYTES = 1000;
const JOURNAL_MAX_BYTES = 512 * 1024;

/**
 * The session folder. Explicit beats implicit: WHATSAPP_SESSION_DIR, then the
 * platform's per-user application data, never the repo and never temp.
 *
 * @param {{env?: object, platform?: string, home?: string}} [options]
 * @returns {{dir: string, source: string}}
 */
function resolveSessionDir({ env = process.env, platform = process.platform, home } = {}) {
  const platformPath = platform === 'win32' ? path.win32 : path.posix;
  const explicit = String(env.WHATSAPP_SESSION_DIR || '').trim();
  if (explicit) return { dir: platformPath.resolve(explicit), source: 'env:WHATSAPP_SESSION_DIR' };

  const homeDir = home || env.HOME || env.USERPROFILE || os.homedir();
  if (platform === 'win32') {
    const localAppData = String(env.LOCALAPPDATA || env.LocalAppData || '').trim();
    const base = localAppData || platformPath.join(homeDir, 'AppData', 'Local');
    return { dir: platformPath.join(base, 'SierraEstates', 'whatsapp-sessions'), source: 'localappdata' };
  }
  if (platform === 'darwin') {
    return {
      dir: platformPath.join(homeDir, 'Library', 'Application Support', 'SierraEstates', 'whatsapp-sessions'),
      source: 'app-support',
    };
  }
  return { dir: platformPath.join(homeDir, '.sierra', 'whatsapp-sessions'), source: 'home' };
}

/**
 * Refuse a session folder that something else deletes. Temp is the whole point:
 * `%TEMP%` is cleared by scripts, by Windows Storage Sense, and by the station's
 * own old starter script, and a session that disappears looks exactly like a
 * logout.
 *
 * @param {string} dir
 * @param {{platform?: string, env?: object}} [options]
 * @returns {{ok: boolean, reason?: string, message?: string}}
 */
function assertSafeSessionDir(dir, { platform = process.platform, env = process.env } = {}) {
  const resolved = path.resolve(dir);
  const lower = resolved.toLowerCase();
  const tempRoots = [os.tmpdir(), env.TEMP, env.TMP, env.TMPDIR, env.Temp]
    .filter(Boolean)
    .map((value) => path.resolve(String(value)).toLowerCase());
  if (platform !== 'win32') {
    tempRoots.push('/tmp', '/var/tmp');
  }

  for (const root of tempRoots) {
    if (lower === root || lower.startsWith(`${root}${path.sep}`)) {
      return {
        ok: false,
        reason: 'session-dir-in-temp',
        message:
          `The session folder resolves to ${resolved}, which is inside a temp directory (${root}). ` +
          'Temp gets cleared, and a cleared session means a QR scan on the next start. ' +
          'Set WHATSAPP_SESSION_DIR to a permanent folder.',
      };
    }
  }

  const segments = lower.split(/[\\/]/).filter(Boolean);
  const suspicious = segments.find((segment) => segment === '.tmp' || segment === 'tmp' || segment === 'temp');
  if (suspicious) {
    return {
      ok: false,
      reason: 'session-dir-looks-temporary',
      message:
        `The session folder resolves to ${resolved}, and one of its folders is named "${suspicious}". ` +
        'That is a folder someone clears. Set WHATSAPP_SESSION_DIR to a permanent folder.',
    };
  }

  return { ok: true };
}

/** One-time move of sessions from the old in-repo folder, so nobody re-scans. */
function migrateLegacySessions({ legacyDir, dir, exists = fs.existsSync, copy = fs.cpSync } = {}) {
  if (!legacyDir || !dir) return { migrated: false, reason: 'no-paths' };
  const from = path.resolve(legacyDir);
  const to = path.resolve(dir);
  if (from === to || !exists(from)) return { migrated: false, reason: 'nothing-to-migrate' };

  const entries = fs.readdirSync(from).filter((entry) => entry !== '.tmp');
  if (!entries.length) return { migrated: false, reason: 'empty' };

  fs.mkdirSync(to, { recursive: true });
  let moved = 0;
  for (const entry of entries) {
    const target = path.join(to, entry);
    if (exists(target)) continue;
    try {
      copy(path.join(from, entry), target, { recursive: true });
      moved += 1;
    } catch (_) {}
  }
  return { migrated: moved > 0, moved, from, to };
}

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile()) total += fs.statSync(full).size;
      } catch (_) {}
    }
  }
  return total;
}

/**
 * What is on disk for one line, right now. This is the answer to "does this line
 * have a session, and how big is it", used by /api/health and the journal.
 */
function sessionState(dir, line) {
  const root = path.resolve(dir);
  const dataFile = path.join(root, `${line}.data.json`);
  const profileDir = path.join(root, `profile-${line}`);
  let dataBytes = 0;
  let dataMtime = null;
  try {
    const stat = fs.statSync(dataFile);
    dataBytes = stat.size;
    dataMtime = stat.mtime.toISOString();
  } catch (_) {}

  let logoutMarker = false;
  if (dataBytes > 0 && dataBytes < 64) {
    try {
      logoutMarker = /LOGGED OUT/i.test(fs.readFileSync(dataFile, 'utf8'));
    } catch (_) {}
  }

  return {
    line,
    dir: root,
    dataFile,
    dataBytes,
    dataMtime,
    profileDir,
    profileExists: fs.existsSync(profileDir),
    profileBytes: dirSize(profileDir),
    hasSession: dataBytes >= MIN_SESSION_BYTES,
    logoutMarker,
  };
}

function journalPath(dir, line) {
  return path.join(path.resolve(dir), `${line}.journal.jsonl`);
}

/**
 * Append one event to a line's journal. Never throws: a journal that fails must
 * not take the station down with it.
 */
function appendJournal(dir, line, event, fields = {}) {
  const file = journalPath(dir, line);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.statSync(file).size > JOURNAL_MAX_BYTES) fs.renameSync(file, `${file}.1`);
    } catch (_) {}
    const entry = { at: new Date().toISOString(), line, event, ...fields };
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    return true;
  } catch (_) {
    return false;
  }
}

/** The last N events for a line, newest last. */
function readJournal(dir, line, limit = 20) {
  const file = journalPath(dir, line);
  if (!fs.existsSync(file)) return [];
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map((line_) => {
      try {
        return JSON.parse(line_);
      } catch (_) {
        return { raw: line_ };
      }
    });
  } catch (_) {
    return [];
  }
}

/** The last event that matters for "should we restore a backup at all". */
function lastMeaningfulEvent(dir, line) {
  const events = readJournal(dir, line, 50);
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event && typeof event.event === 'string') return event;
  }
  return null;
}

/**
 * Should this line be restored from storage? Only when there is nothing local to
 * use AND the last thing that happened was not an explicit logout. Restoring
 * after a logout puts invalidated credentials back and starts the QR loop.
 */
function shouldRestore(dir, line) {
  const state = sessionState(dir, line);
  if (state.hasSession) return { restore: false, reason: 'local-session-present' };
  if (state.logoutMarker) return { restore: false, reason: 'logged-out-locally' };
  const last = lastMeaningfulEvent(dir, line);
  if (last && (last.event === 'logout' || last.event === 'signed-out')) {
    return { restore: false, reason: `logged-out-${last.at || 'earlier'}` };
  }
  return { restore: true, reason: 'no-local-session' };
}

function backupKey(line) {
  return `${line}/${line}-session.tar.gz`;
}

/**
 * Copy one line's session folder to storage. Called only after a connection has
 * been confirmed, so what is stored is a session that worked.
 *
 * @param {{dir: string, line: string, storage: {put: Function}, log?: Function}} input
 */
async function backupLine({ dir, line, storage, log = () => {} }) {
  if (!storage || typeof storage.put !== 'function') {
    return { ok: false, reason: 'no-storage' };
  }
  const state = sessionState(dir, line);
  if (!state.hasSession) return { ok: false, reason: 'no-session-to-back-up' };

  try {
    const root = path.resolve(dir);
    const archive = packLine(root, line);
    const key = backupKey(line);
    await storage.put(key, archive, { contentType: 'application/gzip' });
    log(`[${line}] session backed up (${archive.length} bytes)`);
    appendJournal(dir, line, 'backup', { key, bytes: archive.length });
    return { ok: true, key, bytes: archive.length };
  } catch (err) {
    const message = String((err && err.message) || err);
    log(`[${line}] session backup failed: ${message}`);
    appendJournal(dir, line, 'backup-failed', { error: message.slice(0, 300) });
    return { ok: false, reason: 'upload-failed', error: message };
  }
}

/**
 * Put a stored session back before the browser opens, so the line comes up
 * without a QR. Only called when shouldRestore() says yes.
 */
async function restoreLine({ dir, line, storage, log = () => {} }) {
  if (!storage || typeof storage.get !== 'function') return { ok: false, reason: 'no-storage' };
  const key = backupKey(line);
  let archive = null;
  try {
    archive = await storage.get(key);
  } catch (err) {
    const message = String((err && err.message) || err);
    appendJournal(dir, line, 'restore-miss', { key, error: message.slice(0, 300) });
    return { ok: false, reason: 'not-in-storage', error: message };
  }
  if (!archive || !archive.length) {
    appendJournal(dir, line, 'restore-miss', { key, error: 'empty object' });
    return { ok: false, reason: 'not-in-storage' };
  }

  try {
    const root = path.resolve(dir);
    const result = unpackInto(archive, root);
    appendJournal(dir, line, 'restore', { key, bytes: archive.length, files: result.files });
    log(`[${line}] session restored from storage (${result.files} files, ${result.bytes} bytes)`);
    return { ok: true, key, ...result };
  } catch (err) {
    const message = String((err && err.message) || err);
    appendJournal(dir, line, 'restore-failed', { key, error: message.slice(0, 300) });
    log(`[${line}] session restore failed: ${message}`);
    return { ok: false, reason: 'unpack-failed', error: message };
  }
}

module.exports = {
  MIN_SESSION_BYTES,
  resolveSessionDir,
  assertSafeSessionDir,
  migrateLegacySessions,
  sessionState,
  appendJournal,
  readJournal,
  lastMeaningfulEvent,
  shouldRestore,
  backupKey,
  backupLine,
  restoreLine,
  dirSize,
};
