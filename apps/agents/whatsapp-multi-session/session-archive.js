'use strict';

/**
 * Sierra Estates — session archives
 * ─────────────────────────────────
 * A WhatsApp line's session is two things in the session folder:
 * `<line>.data.json` (the credential snapshot the engine loads) and
 * `profile-<line>/` (the persistent Chromium profile). Backing a line up means
 * packing exactly those two, and restoring them byte for byte.
 *
 * No dependency: this is a small ustar writer and reader over zlib. The station
 * runs on Ahmed's PC with a plain `npm install`, so a new package is a new thing
 * that can fail on Windows; a tar reader that lives here cannot.
 *
 * Only regular files and directories are stored. Symbolic links and device nodes
 * are skipped: a session folder has neither, and refusing them keeps an archive
 * from carrying a path that escapes the folder it is unpacked into.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BLOCK = 512;
const MAX_NAME = 100;

/** Pure runtime state: never worth restoring, and a stale lock breaks the start. */
const SKIP_NAMES = new Set([
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'lockfile',
  'DevToolsActivePort',
]);

function octal(value, length) {
  const text = Math.max(0, Math.floor(Number(value) || 0)).toString(8);
  return `${'0'.repeat(Math.max(0, length - 1 - text.length))}${text}\0`;
}

function writeString(buffer, offset, length, value) {
  const bytes = Buffer.from(String(value), 'utf8');
  bytes.copy(buffer, offset, 0, Math.min(bytes.length, length));
}

function splitName(name) {
  if (Buffer.byteLength(name, 'utf8') <= MAX_NAME) return { name, prefix: '' };
  const parts = name.split('/');
  for (let i = parts.length - 1; i > 0; i -= 1) {
    const prefix = parts.slice(0, i).join('/');
    const rest = parts.slice(i).join('/');
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(rest, 'utf8') <= MAX_NAME) {
      return { name: rest, prefix };
    }
  }
  throw new Error(`path too long for the archive: ${name}`);
}

function header({ name, prefix, size, mode, mtime, type }) {
  const block = Buffer.alloc(BLOCK, 0);
  writeString(block, 0, MAX_NAME, name);
  writeString(block, 100, 8, octal(mode, 8));
  writeString(block, 108, 8, octal(0, 8)); // uid
  writeString(block, 116, 8, octal(0, 8)); // gid
  writeString(block, 124, 12, octal(size, 12));
  writeString(block, 136, 12, octal(mtime, 12));
  block.write('        ', 148, 8, 'utf8'); // checksum placeholder
  writeString(block, 156, 1, type);
  writeString(block, 257, 6, 'ustar\0');
  writeString(block, 263, 2, '00');
  if (prefix) writeString(block, 345, 155, prefix);

  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'utf8');
  return block;
}

/** Every entry under one absolute path, named relative to `root`. */
function collect(root, absolute, relative, entries) {
  let stat;
  try {
    stat = fs.lstatSync(absolute);
  } catch (_) {
    return;
  }
  if (stat.isDirectory()) {
    entries.push({ absolute, relative, type: '5', size: 0, mode: 0o755, mtime: stat.mtimeMs });
    let children = [];
    try {
      children = fs.readdirSync(absolute).sort();
    } catch (_) {}
    for (const child of children) {
      collect(root, path.join(absolute, child), `${relative}/${child}`, entries);
    }
    return;
  }
  if (!stat.isFile()) return;
  if (SKIP_NAMES.has(path.basename(relative))) return;
  entries.push({ absolute, relative, type: '0', size: stat.size, mode: stat.mode & 0o777, mtime: stat.mtimeMs });
}

function pack(entries) {
  const chunks = [];
  for (const entry of entries) {
    const { name, prefix } = splitName(entry.relative);
    chunks.push(
      header({
        name,
        prefix,
        size: entry.size,
        mode: entry.mode,
        mtime: Math.floor(entry.mtime / 1000),
        type: entry.type,
      }),
    );
    if (entry.type === '0' && entry.size > 0) {
      const data = fs.readFileSync(entry.absolute);
      chunks.push(data);
      const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
      if (pad) chunks.push(Buffer.alloc(pad, 0));
    }
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 6 });
}

/**
 * Pack one line's session: its credential snapshot and its browser profile.
 *
 * @param {string} sessionRoot  the folder that holds every line
 * @param {string} line         e.g. "line-3"
 * @returns {Buffer} a gzipped tar whose paths are relative to sessionRoot
 */
function packLine(sessionRoot, line) {
  const root = path.resolve(sessionRoot);
  const entries = [];
  const dataFile = path.join(root, `${line}.data.json`);
  const profileDir = path.join(root, `profile-${line}`);

  if (fs.existsSync(dataFile)) collect(root, dataFile, `${line}.data.json`, entries);
  if (fs.existsSync(profileDir)) collect(root, profileDir, `profile-${line}`, entries);
  if (!entries.length) throw new Error(`nothing to pack for ${line} in ${root}`);

  return pack(entries);
}

function readOctal(block, offset, length) {
  const raw = block.toString('utf8', offset, offset + length).replace(/\0.*$/, '').trim();
  return raw ? parseInt(raw, 8) : 0;
}

/**
 * Unpack an archive into a session root. A path that would escape the root is
 * refused rather than written.
 *
 * @param {Buffer} buffer  a gzipped tar produced by packLine
 * @param {string} sessionRoot  the folder to restore into
 * @returns {{files: number, bytes: number}}
 */
function unpackInto(buffer, sessionRoot) {
  const root = path.resolve(sessionRoot);
  const tar = zlib.gunzipSync(buffer);
  const inside = (target) => target === root || target.startsWith(`${root}${path.sep}`);

  let offset = 0;
  let files = 0;
  let bytes = 0;

  while (offset + BLOCK <= tar.length) {
    const head = tar.subarray(offset, offset + BLOCK);
    if (head.every((byte) => byte === 0)) break;

    const name = head.toString('utf8', 0, MAX_NAME).replace(/\0.*$/, '');
    const prefix = head.toString('utf8', 345, 345 + 155).replace(/\0.*$/, '');
    const size = readOctal(head, 124, 12);
    const type = String.fromCharCode(head[156] || 0x30);
    const mode = readOctal(head, 100, 8) || 0o644;
    const relative = prefix ? `${prefix}/${name}` : name;
    offset += BLOCK;

    if (type === '5') {
      const target = path.resolve(root, relative);
      if (!inside(target)) throw new Error(`archive entry escapes the session folder: ${relative}`);
      fs.mkdirSync(target, { recursive: true });
      continue;
    }

    if (type === '0' || type === '\0' || type === '') {
      const target = path.resolve(root, relative);
      if (!inside(target) || target === root) {
        throw new Error(`archive entry escapes the session folder: ${relative}`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, tar.subarray(offset, offset + size), { mode });
      files += 1;
      bytes += size;
      offset += size + ((BLOCK - (size % BLOCK)) % BLOCK);
      continue;
    }

    // Anything else (link, device, fifo) is skipped along with its payload.
    offset += size + ((BLOCK - (size % BLOCK)) % BLOCK);
  }

  return { files, bytes };
}

module.exports = { packLine, unpackInto, SKIP_NAMES };
