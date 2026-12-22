'use strict';

/**
 * Tests for the session folder, its journal, its archive and its backup.
 * No WhatsApp and no network: storage is an in-memory object store.
 *
 *   node --test apps/agents/whatsapp-multi-session/__tests__/session-store.node.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const store = require('../session-store.js');
const archive = require('../session-archive.js');
const backup = require('../session-backup.js');

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-session-test-'));
}

function writeSession(root, line, { bytes = 2000, profileFiles = 3 } = {}) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, `${line}.data.json`), 'x'.repeat(bytes));
  const profile = path.join(root, `profile-${line}`);
  fs.mkdirSync(path.join(profile, 'Default', 'IndexedDB'), { recursive: true });
  for (let i = 0; i < profileFiles; i += 1) {
    fs.writeFileSync(path.join(profile, 'Default', `file-${i}.bin`), Buffer.from([i, i + 1, i + 2, 0, 255]));
  }
  fs.writeFileSync(path.join(profile, 'SingletonLock'), 'stale');
  return { profile };
}

function memoryStorage() {
  const objects = new Map();
  return {
    objects,
    async put(key, buffer) {
      objects.set(key, Buffer.from(buffer));
      return { ok: true, key, bytes: buffer.length };
    },
    async get(key) {
      if (!objects.has(key)) throw new Error('not found');
      return objects.get(key);
    },
  };
}

test('session directory paths follow the requested platform', () => {
  const fromEnv = store.resolveSessionDir({ env: { WHATSAPP_SESSION_DIR: 'D:\\Sierra\\sessions' }, platform: 'win32' });
  assert.equal(fromEnv.source, 'env:WHATSAPP_SESSION_DIR');
  assert.equal(fromEnv.dir, path.win32.resolve('D:\\Sierra\\sessions'));

  const windowsDefault = store.resolveSessionDir({
    env: { LOCALAPPDATA: 'C:\\Users\\ahmed\\AppData\\Local' },
    platform: 'win32',
  });
  assert.equal(
    windowsDefault.dir,
    path.win32.join('C:\\Users\\ahmed\\AppData\\Local', 'SierraEstates', 'whatsapp-sessions'),
  );

  const linuxExplicit = store.resolveSessionDir({
    env: { WHATSAPP_SESSION_DIR: '/srv/whatsapp-sessions' },
    platform: 'linux',
  });
  assert.equal(linuxExplicit.dir, path.posix.resolve('/srv/whatsapp-sessions'));
  const linuxDefault = store.resolveSessionDir({ env: { HOME: '/home/ahmed' }, platform: 'linux' });
  assert.equal(linuxDefault.dir, path.posix.join('/home/ahmed', '.sierra', 'whatsapp-sessions'));

  const macDefault = store.resolveSessionDir({ env: { HOME: '/Users/ahmed' }, platform: 'darwin' });
  assert.equal(
    macDefault.dir,
    path.posix.join('/Users/ahmed', 'Library', 'Application Support', 'SierraEstates', 'whatsapp-sessions'),
  );
});

test('a session folder under temp is refused, with a message that says why', () => {
  const inTemp = store.assertSafeSessionDir(path.join(os.tmpdir(), 'wa-sessions'), { platform: 'linux', env: {} });
  assert.equal(inTemp.ok, false);
  assert.equal(inTemp.reason, 'session-dir-in-temp');
  assert.match(inTemp.message, /QR scan/);

  const inNamedTmp = store.assertSafeSessionDir('/srv/app/.tmp/whatsapp-auth', { platform: 'linux', env: {} });
  assert.equal(inNamedTmp.ok, false);
  assert.equal(inNamedTmp.reason, 'session-dir-looks-temporary');

  const fine = store.assertSafeSessionDir('/home/ahmed/.sierra/whatsapp-sessions', { platform: 'linux', env: {} });
  assert.equal(fine.ok, true);
});

test('the old in-repo folder is migrated once, so nobody rescans', () => {
  const base = tempRoot();
  const legacy = path.join(base, 'repo', 'whatsapp-auth');
  const target = path.join(base, 'home', 'whatsapp-sessions');
  writeSession(legacy, 'line-1');

  const first = store.migrateLegacySessions({ legacyDir: legacy, dir: target });
  assert.equal(first.migrated, true);
  assert.equal(fs.existsSync(path.join(target, 'line-1.data.json')), true);

  const second = store.migrateLegacySessions({ legacyDir: legacy, dir: target });
  assert.equal(second.migrated, false, 'a second run does not copy again');
});

test('session state answers "is there a session, and how big"', () => {
  const root = tempRoot();
  writeSession(root, 'line-2');
  const state = store.sessionState(root, 'line-2');
  assert.equal(state.hasSession, true);
  assert.ok(state.dataBytes >= 1000);
  assert.equal(state.profileExists, true);
  assert.ok(state.profileBytes > 0);
  assert.equal(state.logoutMarker, false);

  const missing = store.sessionState(root, 'line-9');
  assert.equal(missing.hasSession, false);
  assert.equal(missing.profileExists, false);
});

test('a "LOGGED OUT" data file is recognised, so it is never resurrected', () => {
  const root = tempRoot();
  fs.writeFileSync(path.join(root, 'line-3.data.json'), 'LOGGED OUT');
  const state = store.sessionState(root, 'line-3');
  assert.equal(state.hasSession, false);
  assert.equal(state.logoutMarker, true);
  assert.equal(store.shouldRestore(root, 'line-3').reason, 'logged-out-locally');
});

test('a session that logged out is not restored from backup', () => {
  const root = tempRoot();
  store.appendJournal(root, 'line-4', 'start', { dataBytes: 0 });
  store.appendJournal(root, 'line-4', 'logout', { reason: 'device-unlinked' });
  assert.deepEqual(store.shouldRestore(root, 'line-4'), {
    restore: false,
    reason: `logged-out-${store.readJournal(root, 'line-4', 1)[0].at}`,
  });
});

test('a line with nothing on disk is restored', () => {
  const root = tempRoot();
  assert.equal(store.shouldRestore(root, 'line-5').restore, true);
  store.appendJournal(root, 'line-5', 'start', {});
  assert.equal(store.shouldRestore(root, 'line-5').restore, true, 'a plain start is not a logout');
});

test('the journal records events in order and survives a bad line', () => {
  const root = tempRoot();
  store.appendJournal(root, 'line-6', 'start', { dataBytes: 0 });
  store.appendJournal(root, 'line-6', 'connect', { phone: '2010…' });
  fs.appendFileSync(path.join(root, 'line-6.journal.jsonl'), 'not json\n');
  const events = store.readJournal(root, 'line-6', 10);
  assert.equal(events.length, 3);
  assert.equal(events[0].event, 'start');
  assert.equal(events[1].event, 'connect');
  assert.equal(events[2].raw, 'not json');
  assert.equal(store.lastMeaningfulEvent(root, 'line-6').event, 'connect');
});

test('an archive round-trips one line, and only that line', () => {
  const root = tempRoot();
  writeSession(root, 'line-1');
  writeSession(root, 'line-2');
  const packed = archive.packLine(root, 'line-1');
  assert.ok(packed.length > 0);

  const restored = tempRoot();
  const result = archive.unpackInto(packed, restored);
  assert.ok(result.files >= 4);
  assert.equal(fs.readFileSync(path.join(restored, 'line-1.data.json'), 'utf8').length, 2000);
  assert.equal(fs.existsSync(path.join(restored, 'profile-line-1', 'Default', 'file-2.bin')), true);
  assert.equal(fs.existsSync(path.join(restored, 'profile-line-2')), false, 'another line is not in this archive');
  assert.equal(fs.existsSync(path.join(restored, 'profile-line-1', 'SingletonLock')), false, 'locks are not restored');
});

test('the archive restores binary content byte for byte', () => {
  const root = tempRoot();
  fs.mkdirSync(path.join(root, 'profile-line-7', 'Default'), { recursive: true });
  fs.writeFileSync(path.join(root, 'line-7.data.json'), Buffer.from([0, 1, 2, 3, 250, 251, 255]));
  const bytes = Buffer.alloc(5000);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 256;
  fs.writeFileSync(path.join(root, 'profile-line-7', 'Default', 'blob'), bytes);

  const restored = tempRoot();
  archive.unpackInto(archive.packLine(root, 'line-7'), restored);
  assert.deepEqual(fs.readFileSync(path.join(restored, 'line-7.data.json')), Buffer.from([0, 1, 2, 3, 250, 251, 255]));
  assert.deepEqual(fs.readFileSync(path.join(restored, 'profile-line-7', 'Default', 'blob')), bytes);
});

test('an archive that tries to escape the session folder is refused', () => {
  const root = tempRoot();
  fs.mkdirSync(path.join(root, 'profile-line-8'), { recursive: true });
  fs.writeFileSync(path.join(root, 'line-8.data.json'), 'x'.repeat(1500));
  const packed = archive.packLine(root, 'line-8');

  // Rewrite the first entry's name to an escaping path and fix the checksum.
  const tar = require('node:zlib').gunzipSync(packed);
  const evil = Buffer.from('../../etc/evil\0');
  evil.copy(tar, 0);
  tar.fill(0x20, 148, 156);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += tar[i];
  tar.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'utf8');
  const repacked = require('node:zlib').gzipSync(tar);

  assert.throws(() => archive.unpackInto(repacked, tempRoot()), /escapes the session folder/);
});

test('backup stores a confirmed session, and restore brings it back without a QR', async () => {
  const root = tempRoot();
  writeSession(root, 'line-1');
  const storage = memoryStorage();

  const saved = await store.backupLine({ dir: root, line: 'line-1', storage });
  assert.equal(saved.ok, true);
  assert.equal(storage.objects.has('line-1/line-1-session.tar.gz'), true);

  // Simulate a wiped folder: the machine lost everything except the backup.
  fs.rmSync(root, { recursive: true, force: true });
  const decision = store.shouldRestore(root, 'line-1');
  assert.equal(decision.restore, true);

  const restored = await store.restoreLine({ dir: root, line: 'line-1', storage });
  assert.equal(restored.ok, true);
  assert.equal(store.sessionState(root, 'line-1').hasSession, true);
  assert.equal(fs.existsSync(path.join(root, 'profile-line-1', 'Default', 'file-0.bin')), true);
  assert.equal(store.readJournal(root, 'line-1', 5).some((e) => e.event === 'restore'), true);
});

test('backup refuses when there is no session to back up', async () => {
  const root = tempRoot();
  const result = await store.backupLine({ dir: root, line: 'line-3', storage: memoryStorage() });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-session-to-back-up');
});

test('restore of a line with no stored object says so, and does not throw', async () => {
  const root = tempRoot();
  const result = await store.restoreLine({ dir: root, line: 'line-4', storage: memoryStorage() });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not-in-storage');
});

test('storage without a key reports itself disabled instead of failing the station', async () => {
  const disabled = backup.storageFromEnv({}, {});
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.reason, 'no-supabase-url');
  const result = await disabled.put('k', Buffer.from('x'));
  assert.equal(result.ok, false);
});

test('the Supabase adapter writes a private bucket object with the service key', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', headers: options.headers || {} });
    if (url.endsWith('/storage/v1/bucket')) return { ok: true, status: 200, text: async () => '' };
    if (options.method === 'POST') return { ok: true, status: 200, text: async () => '{}' };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('archive') };
  };
  const storage = backup.supabaseStorage({
    url: 'https://project.supabase.co',
    serviceKey: 'service-key',
    bucket: 'whatsapp-sessions',
    fetchImpl,
  });
  assert.equal(storage.enabled, true);

  await storage.put('line-1/line-1-session.tar.gz', Buffer.from('data'));
  const upload = calls.find((call) => call.method === 'POST' && call.url.includes('/object/'));
  assert.match(upload.url, /\/storage\/v1\/object\/whatsapp-sessions\/line-1\/line-1-session\.tar\.gz$/);
  assert.equal(upload.headers.Authorization, 'Bearer service-key');
  assert.equal(upload.headers['x-upsert'], 'true');

  const bucketCall = calls.find((call) => call.url.endsWith('/storage/v1/bucket'));
  assert.match(bucketCall.headers['Content-Type'], /json/);

  const bytes = await storage.get('line-1/line-1-session.tar.gz');
  assert.equal(bytes.toString(), 'archive');
});

test('a missing object in Supabase reads as not-found, not as a crash', async () => {
  const storage = backup.supabaseStorage({
    url: 'https://project.supabase.co',
    serviceKey: 'service-key',
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  await assert.rejects(() => storage.get('line-1/x.tar.gz'), /no stored session/);
});
