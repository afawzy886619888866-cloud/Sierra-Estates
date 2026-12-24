'use strict';

/**
 * Tests for the Baileys driver, with the package injected.
 * No WhatsApp, no socket, no network: a fake socket plays every event.
 *
 *   node --test apps/agents/whatsapp-multi-session/__tests__/baileys-adapter.node.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const adapter = require('../src/baileys-adapter.js');

// ─── helpers ────────────────────────────────────────────────────────────────

function tempAuthBase() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-baileys-test-'));
}

/**
 * A fake @whiskeysockets/baileys. Records the socket config, the auth folder it
 * was handed, and every message the driver sends, so the tests assert on what
 * the driver did rather than on Baileys itself.
 */
function fakeBaileys() {
  const state = {
    handlers: new Map(),
    configs: [],
    sent: [],
    ended: 0,
    saves: 0,
    authDirUsed: null,
    sockets: [],
  };

  const makeSock = () => {
    const sock = {
      ev: {
        on: (name, handler) => {
          const list = state.handlers.get(name) || [];
          list.push(handler);
          state.handlers.set(name, list);
        },
      },
      user: { id: '201012345678:12@s.whatsapp.net', name: 'Sierra Line Two' },
      sendMessage: async (jid, payload) => {
        state.sent.push({ jid, payload });
        return { key: { id: `MSG-${state.sent.length}` } };
      },
      onWhatsApp: async (number) =>
        number === '201000000000' ? [] : [{ exists: true, jid: `${number}@s.whatsapp.net` }],
      groupFetchAllParticipating: async () => ({
        '120363000000000001@g.us': { id: '120363000000000001@g.us', subject: 'Brokers 70', participants: [1, 2, 3] },
      }),
      groupAcceptInvite: async (code) => `120363${code}@g.us`,
      requestPairingCode: async (phone) => `PAIR-${String(phone).slice(-4)}`,
      logout: async () => {},
      end: () => {
        state.ended += 1;
      },
    };
    state.sockets.push(sock);
    return sock;
  };

  const api = {
    makeWASocket: (config) => {
      state.configs.push(config);
      return makeSock();
    },
    useMultiFileAuthState: async (dir) => {
      state.authDirUsed = dir;
      return {
        state: { creds: {}, keys: {} },
        saveCreds: async () => {
          state.saves += 1;
        },
      };
    },
    fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1], isLatest: true }),
    DisconnectReason: { connectionClosed: 428, connectionLost: 408, restartRequired: 515, loggedOut: 401 },
  };

  return { api, state };
}

function emit(state, event, payload) {
  const handlers = state.handlers.get(event) || [];
  assert.ok(handlers.length > 0, `no handler registered for ${event}`);
  for (const handler of handlers) handler(payload);
}

function makeLine(overrides = {}) {
  const { api, state } = fakeBaileys();
  const authBaseDir = overrides.authBaseDir || tempAuthBase();
  const scheduled = [];
  const cleared = [];
  const qr = [];
  const statuses = [];
  const messages = [];
  const errors = [];

  const line = new adapter.BaileysLine({
    sessionId: overrides.sessionId || 'line-2',
    authBaseDir,
    loadBaileys: async () => api,
    loadLogger: () => ({ level: 'silent' }),
    onQr: (value) => qr.push(value),
    onStateChanged: (event) => statuses.push(event.status),
    onMessage: (message) => messages.push(message),
    onError: (err) => errors.push(err),
    setTimeout: (fn, ms) => {
      scheduled.push({ fn, ms });
      return { unref() {} };
    },
    clearTimeout: (handle) => cleared.push(handle),
  });

  return { line, state, api, authBaseDir, scheduled, cleared, qr, statuses, messages, errors };
}

// ─── message normalisation ──────────────────────────────────────────────────

test('a direct message becomes the envelope app-bridge already consumes', () => {
  const message = adapter.normaliseInbound(
    {
      key: { remoteJid: '201012345678@s.whatsapp.net', id: '3EB0A1', fromMe: false },
      message: { conversation: 'متاحة يا فندم' },
      messageTimestamp: 1700000000,
      pushName: 'Owner',
    },
    { sessionId: 'line-2' },
  );

  assert.equal(message.chatId, '201012345678@s.whatsapp.net');
  assert.equal(message.from, '201012345678@s.whatsapp.net');
  assert.equal(message.body, 'متاحة يا فندم');
  assert.equal(message.type, 'chat');
  assert.equal(message.hasMedia, false);
  assert.equal(message.isGroupMsg, false);
  assert.equal(message.fromMe, false);
  assert.equal(message.timestamp, 1700000000);
  assert.equal(message.sender.pushname, 'Owner');
  assert.equal(message.author, undefined);
});

test('a group message keeps the group as from and the sender as author', () => {
  const message = adapter.normaliseInbound(
    {
      key: { remoteJid: '120363000000000001@g.us', id: '3EB0A2', participant: '201099999999@s.whatsapp.net' },
      message: { extendedTextMessage: { text: 'سعر كام؟', contextInfo: { stanzaId: 'QUOTED-1' } } },
      messageTimestamp: 1700000001,
    },
    { sessionId: 'line-2', groupNames: new Map([['120363000000000001@g.us', 'Brokers 70']]) },
  );

  assert.equal(message.isGroupMsg, true);
  assert.equal(message.chatId, '120363000000000001@g.us');
  assert.equal(message.from, '120363000000000001@g.us');
  assert.equal(message.author, '201099999999@s.whatsapp.net');
  assert.equal(message.body, 'سعر كام؟');
  assert.equal(message.quotedMsgId, 'QUOTED-1');
  assert.equal(message.chatName, 'Brokers 70');
});

test('media messages carry the caption, the mimetype and the media flag', () => {
  const message = adapter.normaliseInbound(
    {
      key: { remoteJid: '201012345678@s.whatsapp.net', id: '3EB0A3' },
      message: { imageMessage: { caption: 'شقة 120م', mimetype: 'image/jpeg' } },
      messageTimestamp: 1700000002,
    },
    { sessionId: 'line-2' },
  );

  assert.equal(message.type, 'image');
  assert.equal(message.hasMedia, true);
  assert.equal(message.mimetype, 'image/jpeg');
  assert.equal(message.caption, 'شقة 120م');
  assert.equal(message.body, 'شقة 120م');
});

test('ephemeral and view-once wrappers are unwrapped before reading', () => {
  const wrapped = {
    ephemeralMessage: { message: { viewOnceMessage: { message: { conversation: 'داخل الغلاف' } } } },
  };
  assert.equal(adapter.describeMessage(wrapped).body, 'داخل الغلاف');
});

// ─── jid handling ───────────────────────────────────────────────────────────

test('recipients are normalised to the WhatsApp jid form', () => {
  assert.equal(adapter.toBaileysJid('201012345678'), '201012345678@s.whatsapp.net');
  assert.equal(adapter.toBaileysJid('201012345678@c.us'), '201012345678@s.whatsapp.net');
  assert.equal(adapter.toBaileysJid('00201012345678'), '201012345678@s.whatsapp.net');
  assert.equal(adapter.toBaileysJid('120363000000000001@g.us'), '120363000000000001@g.us');
  assert.equal(adapter.toBaileysJid(''), '');
  assert.equal(adapter.jidToNumber('201012345678:12@s.whatsapp.net'), '201012345678');
});

test('media kind follows the mimetype, then the file name', () => {
  assert.equal(adapter.mediaKindFor('image/jpeg'), 'image');
  assert.equal(adapter.mediaKindFor('video/mp4'), 'video');
  assert.equal(adapter.mediaKindFor('audio/ogg'), 'audio');
  assert.equal(adapter.mediaKindFor('application/pdf'), 'document');
  assert.equal(adapter.mediaKindFor(null, 'photo.PNG'), 'image');
  assert.equal(adapter.mediaKindFor(null, 'contract.pdf'), 'document');
});

// ─── credentials ────────────────────────────────────────────────────────────

test('credentials live in whatsapp-auth/baileys-<sessionId> and nowhere else', () => {
  const base = tempAuthBase();
  assert.equal(adapter.baileysAuthDir(base, 'line-2'), path.join(base, 'baileys-line-2'));
  // A hostile session id cannot escape the auth folder.
  assert.equal(adapter.baileysAuthDir(base, '../../etc'), path.join(base, 'baileys-etc'));
  assert.throws(() => adapter.baileysAuthDir(base, ''), /session id is required/);
});

test('clearing credentials refuses any folder that is not a baileys auth folder', () => {
  const base = tempAuthBase();
  const other = path.join(base, 'profile-line-2');
  fs.mkdirSync(other);
  assert.throws(() => adapter.clearBaileysAuth(other), /refusing to clear/);
  assert.ok(fs.existsSync(other), 'an unrelated folder must survive');

  const authDir = adapter.baileysAuthDir(base, 'line-2');
  fs.mkdirSync(authDir);
  fs.writeFileSync(path.join(authDir, 'creds.json'), '{}');
  adapter.clearBaileysAuth(authDir);
  assert.equal(fs.existsSync(authDir), false);
});

// ─── socket lifecycle ───────────────────────────────────────────────────────

test('start() opens the socket in the line auth folder with a silent logger', async () => {
  const { line, state } = makeLine();
  await line.start();

  assert.equal(state.authDirUsed, line.authDir);
  assert.match(state.authDirUsed, /baileys-line-2$/);
  assert.equal(state.configs.length, 1);
  const config = state.configs[0];
  assert.equal(config.printQRInTerminal, false);
  assert.deepEqual(config.version, [2, 3000, 1]);
  assert.equal(config.logger.level, 'silent');
  for (const event of ['creds.update', 'connection.update', 'messages.upsert']) {
    assert.ok((state.handlers.get(event) || []).length > 0, `${event} must be wired`);
  }
});

test('a QR string is handed over cleanly and the line waits for a scan', async () => {
  const { line, state, qr, statuses } = makeLine();
  await line.start();
  emit(state, 'connection.update', { qr: '2@abc,def,ghi' });

  assert.deepEqual(qr, ['2@abc,def,ghi']);
  assert.equal(line.status, 'AWAITING_QR');
  assert.ok(statuses.includes('AWAITING_QR'));
});

test('connection open marks the line READY and clears the QR', async () => {
  const { line, state, statuses } = makeLine();
  await line.start();
  emit(state, 'connection.update', { qr: '2@abc' });
  emit(state, 'connection.update', { connection: 'open' });

  assert.equal(line.status, 'READY');
  assert.equal(line.qr, null);
  assert.equal(line.isConnected(), true);
  assert.ok(statuses.includes('READY'));

  const me = await line.getMe();
  assert.equal(me.user, '201012345678');
  assert.equal(me.id._serialized, '201012345678:12@s.whatsapp.net');
  assert.equal(me.pushname, 'Sierra Line Two');
});

test('a transient close reconnects with exponential backoff instead of asking for a QR', async () => {
  const { line, state, scheduled } = makeLine();
  await line.start();
  emit(state, 'connection.update', { connection: 'open' });
  emit(state, 'connection.update', {
    connection: 'close',
    lastDisconnect: { error: { output: { statusCode: 428 }, message: 'Connection Closed' } },
  });

  assert.equal(line.status, 'DISCONNECTED');
  assert.equal(scheduled.length, 1, 'one reconnect must be scheduled');
  assert.ok(scheduled[0].ms >= 2000 && scheduled[0].ms < 2600, `backoff was ${scheduled[0].ms}ms`);
  assert.ok(fs.existsSync(line.authDir), 'a transient close must keep the credentials');

  // The scheduled retry opens a fresh socket.
  await scheduled[0].fn();
  assert.equal(state.sockets.length, 2);
});

test('backoff grows and stays capped', async () => {
  const { line, state, scheduled } = makeLine();
  await line.start();
  for (let i = 0; i < 8; i += 1) {
    emit(state, 'connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } });
  }
  const waits = scheduled.map((entry) => entry.ms);
  assert.ok(waits[1] > waits[0], `expected growth, got ${waits.join(',')}`);
  assert.ok(Math.max(...waits) <= 60500, `cap exceeded: ${Math.max(...waits)}`);
});

test('an explicit logout from WhatsApp clears the credentials and stops retrying', async () => {
  const { line, state, scheduled } = makeLine();
  await line.start();
  fs.writeFileSync(path.join(line.authDir, 'creds.json'), '{"registered":true}');
  emit(state, 'connection.update', {
    connection: 'close',
    lastDisconnect: { error: { output: { statusCode: 401 } } },
  });

  assert.equal(line.status, 'SIGNED_OUT');
  assert.equal(scheduled.length, 0, 'a logged-out line must not reconnect');
  assert.equal(fs.existsSync(line.authDir), false, 'the credentials are gone');
});

test('kill() closes the socket and never reconnects', async () => {
  const { line, state, scheduled } = makeLine();
  await line.start();
  await line.kill();
  assert.equal(state.ended, 1);

  emit(state, 'connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } });
  assert.equal(scheduled.length, 0);
});

test('logout() clears this line credentials and reports SIGNED_OUT', async () => {
  const { line } = makeLine();
  await line.start();
  fs.writeFileSync(path.join(line.authDir, 'creds.json'), '{"registered":true}');
  await line.logout();

  assert.equal(line.status, 'SIGNED_OUT');
  assert.equal(fs.existsSync(line.authDir), false);
});

// ─── inbound delivery ───────────────────────────────────────────────────────

test('inbound messages reach the listener in the envelope shape', async () => {
  const { line, state, messages } = makeLine();
  await line.start();
  emit(state, 'messages.upsert', {
    type: 'notify',
    messages: [
      { key: { remoteJid: '201012345678@s.whatsapp.net', id: 'IN-1' }, message: { conversation: 'تمام' }, messageTimestamp: 1700000010 },
    ],
  });

  assert.equal(messages.length, 1);
  assert.equal(messages[0].body, 'تمام');
  assert.equal(messages[0].sessionId, 'line-2');
});

test('own messages and status broadcasts are never re-ingested', async () => {
  const { line, state, messages } = makeLine();
  await line.start();
  emit(state, 'messages.upsert', {
    type: 'notify',
    messages: [
      { key: { remoteJid: '201012345678@s.whatsapp.net', id: 'OWN-1', fromMe: true }, message: { conversation: 'من عندي' } },
      { key: { remoteJid: 'status@broadcast', id: 'ST-1' }, message: { conversation: 'ستوري' } },
      { key: { remoteJid: '201012345678@s.whatsapp.net', id: 'EMPTY-1' }, message: {} },
    ],
  });
  assert.equal(messages.length, 0);
});

test('history sync payloads are ignored, only new messages are forwarded', async () => {
  const { line, state, messages } = makeLine();
  await line.start();
  emit(state, 'messages.upsert', {
    type: 'append',
    messages: [{ key: { remoteJid: '201012345678@s.whatsapp.net', id: 'APP-1' }, message: { conversation: 'قديم' } }],
  });
  emit(state, 'messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: '201012345678@s.whatsapp.net', id: 'NEW-1' }, message: { conversation: 'جديد' } }],
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body, 'جديد');
});

// ─── outbound ───────────────────────────────────────────────────────────────

test('sendText returns the message id the gateway reports', async () => {
  const { line, state } = makeLine();
  await line.start();
  const id = await line.sendText('201012345678', 'أهلاً');
  assert.equal(id, 'MSG-1');
  assert.equal(state.sent[0].jid, '201012345678@s.whatsapp.net');
  assert.equal(state.sent[0].payload.text, 'أهلاً');
});

test('sendMedia picks the right payload key from the mimetype', async () => {
  const { line, state } = makeLine();
  await line.start();
  await line.sendMedia('201012345678', { buffer: Buffer.from('x'), mimetype: 'application/pdf', fileName: 'a.pdf', caption: 'العقد' });
  await line.sendMedia('201012345678', { buffer: Buffer.from('x'), mimetype: 'image/jpeg' });

  assert.ok(state.sent[0].payload.document, 'a pdf must go out as a document');
  assert.equal(state.sent[0].payload.fileName, 'a.pdf');
  assert.equal(state.sent[0].payload.caption, 'العقد');
  assert.ok(state.sent[1].payload.image, 'a jpeg must go out as an image');
});

test('checkNumberStatus maps onWhatsApp onto the open-wa answer shape', async () => {
  const { line } = makeLine();
  await line.start();

  const found = await line.checkNumberStatus('201012345678@c.us');
  assert.equal(found.status, 200);
  assert.equal(found.numberExists, true);
  assert.equal(found.canReceiveMessage, true);
  assert.equal(found.id._serialized, '201012345678@s.whatsapp.net');

  const missing = await line.checkNumberStatus('201000000000');
  assert.equal(missing.status, 404);
  assert.equal(missing.numberExists, false);
});

test('groups are listed and joins go through the invite code', async () => {
  const { line } = makeLine();
  await line.start();

  const groups = await line.getAllGroups();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, 'Brokers 70');
  assert.equal(groups[0].sessionId, 'line-2');

  const joined = await line.joinGroup('https://chat.whatsapp.com/ABC123xyz');
  assert.equal(joined, '120363ABC123xyz@g.us');
  assert.equal(await line.joinGroupViaLink('ABC123xyz'), '120363ABC123xyz@g.us');
});

test('a pairing code is only requested for a usable number', async () => {
  const { line } = makeLine();
  await line.start();

  await assert.rejects(() => line.requestPairingCode('123'), /8 to 15 digits/);
  const code = await line.requestPairingCode('+20 101 234 5678');
  assert.equal(code, 'PAIR-5678');
});

test('the client wrapper exposes the interface worker.js calls', () => {
  const client = adapter.createBaileysClient({
    sessionId: 'line-4',
    authBaseDir: tempAuthBase(),
    loadBaileys: async () => fakeBaileys().api,
    loadLogger: () => ({ level: 'silent' }),
  });

  for (const method of [
    'sendText',
    'sendMedia',
    'sendFileFromUrl',
    'checkNumberStatus',
    'getMe',
    'onMessage',
    'onStateChanged',
    'getAllGroups',
    'getAllChats',
    'joinGroup',
    'joinGroupViaLink',
    'requestPairingCode',
    'isConnected',
    'logout',
    'kill',
  ]) {
    assert.equal(typeof client[method], 'function', `client.${method} must exist`);
  }
  assert.equal(client.engine, 'baileys');
  assert.match(client.authDir, /baileys-line-4$/);
});
