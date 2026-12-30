'use strict';

/**
 * SIERRA ESTATES — BAILEYS (WEBSOCKET) DRIVER FOR ONE WHATSAPP LINE
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this exists
 * ---------------
 * The gateway used to drive WhatsApp Web inside a browser through
 * @open-wa/wa-automate. On the Windows 11 workstation that path never produced
 * a QR code: 4.76.0 dies on the engine's own 30s initializer timeout and on a
 * `wmic.exe` ENOENT from the browser launcher, and 5.15.2 parks the line in
 * STARTING with a null runtimeId (upstream #3617) and renders a blank dashboard
 * (#3619). None of those failures are about WhatsApp; they are about launching
 * a browser.
 *
 * Baileys talks to WhatsApp over its own WebSocket, so there is no browser, no
 * Chrome profile, no `wmic.exe`, and no dashboard to go blank. This module is
 * the drop-in client for one line: worker.js keeps every HTTP route and every
 * /pair contract it already had, and simply gets its `client` object from here
 * instead of from the browser engine.
 *
 * Interface (what worker.js calls on `session.client`)
 * ---------------------------------------------------
 *   sendText(jid, text)                          → message id string
 *   sendMedia(jid, { url|buffer, mimetype, … })  → message id string
 *   sendFileFromUrl(jid, url, filename, caption) → message id string
 *   checkNumberStatus(jid)                       → { status, numberExists, … }
 *   getMe()                                      → { id, user, pushname }
 *   onMessage(fn)                                → inbound, open-wa-shaped
 *   onStateChanged(fn)                           → READY / DISCONNECTED / …
 *   getAllGroups() / getAllChats()               → group list
 *   joinGroup(code) / joinGroupViaLink(code)     → group jid
 *   requestPairingCode(phone)                    → 8-digit pairing code
 *   isConnected() / refresh() / logout() / kill()
 *
 * Credentials
 * -----------
 * Per line: `whatsapp-auth/baileys-<sessionId>/`, the multi-file auth state
 * Baileys writes itself. The repo's root .gitignore ignores every
 * whatsapp-auth folder, so no credential is ever committed. The
 * directory is wiped only on an explicit logout (or a loggedOut disconnect
 * from WhatsApp itself), never on a transient close — that is the difference
 * between a line that reconnects and a line that asks for a new QR every boot.
 *
 * Testability
 * -----------
 * The Baileys package is loaded lazily and can be injected, so the normaliser,
 * the reconnect policy and the logout behaviour are covered by
 * __tests__/baileys-adapter.node.mjs without the package or a network.
 */

const fs = require('fs');
const path = require('path');
const { normalizeWhatsAppPhone } = require('../../../../workflows/lib/phone-utils');

const AUTH_DIR_PREFIX = 'baileys-';
const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 60000;
const CONFLICT_RECONNECT_MIN_MS = 30000;
const STABLE_CONNECTION_RESET_MS = 15000;
const PAIRING_CODE_DIGITS = /^\d{8,15}$/;

/** Statuses worker.js understands, mirrored here so the two cannot drift. */
const STATUS = {
  STARTING: 'STARTING',
  AWAITING_QR: 'AWAITING_QR',
  AUTHENTICATING: 'AUTHENTICATING',
  READY: 'READY',
  DISCONNECTED: 'DISCONNECTED',
  SIGNED_OUT: 'SIGNED_OUT',
  ERROR: 'ERROR',
};

/** `whatsapp-auth/baileys-<sessionId>` — the only place this driver writes. */
function baileysAuthDir(authBaseDir, sessionId) {
  const safe = String(sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('baileys: a session id is required to place the auth folder');
  if (!authBaseDir) throw new Error('baileys: an auth base directory is required');
  return path.join(authBaseDir, `${AUTH_DIR_PREFIX}${safe}`);
}

/** Remove one line's auth folder. Only ever called for a logged-out line. */
function clearBaileysAuth(dir) {
  const base = path.basename(String(dir || ''));
  if (!/^baileys-[A-Za-z0-9_-]+$/.test(base)) {
    throw new Error(`baileys: refusing to clear "${dir}" — not a baileys auth folder`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Load the Baileys package. It ships as ESM, so the reliable path on every
 * supported Node version is a dynamic import(); a require() fallback covers the
 * CJS build some versions publish.
 */
async function loadBaileysDefault() {
  let mod;
  try {
    mod = await import('@whiskeysockets/baileys');
  } catch (importErr) {
    try {
      // eslint-disable-next-line global-require
      mod = require('@whiskeysockets/baileys');
    } catch (_) {
      throw new Error(`@whiskeysockets/baileys could not be loaded: ${importErr.message}`);
    }
  }
  const api = mod && mod.makeWASocket ? mod : (mod && mod.default) || mod;
  if (!api || typeof api.makeWASocket !== 'function') {
    throw new Error('baileys: @whiskeysockets/baileys did not export makeWASocket');
  }
  return api;
}

/** A logger that writes nothing: Baileys is chatty at info level. */
function loadPinoDefault() {
  // eslint-disable-next-line global-require
  const pino = require('pino');
  return typeof pino === 'function' ? pino({ level: 'silent' }) : pino;
}

// ─── Inbound normalisation ───────────────────────────────────────────────────

/** Unwrap the envelopes WhatsApp puts around the real message body. */
function unwrapMessage(message) {
  let current = message;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const next =
      (current.ephemeralMessage && current.ephemeralMessage.message) ||
      (current.viewOnceMessage && current.viewOnceMessage.message) ||
      (current.viewOnceMessageV2 && current.viewOnceMessageV2.message) ||
      (current.documentWithCaptionMessage && current.documentWithCaptionMessage.message);
    if (!next) return current;
    current = next;
  }
  return current;
}

/**
 * The parts of a Baileys message worker.js, app-bridge.js and the harvester
 * read: text, kind, media flags, caption, quote and sender.
 */
function describeMessage(message) {
  const m = unwrapMessage(message);
  if (!m || typeof m !== 'object') {
    return { type: 'unknown', body: '', hasMedia: false, mimetype: null, caption: null, quotedMsgId: null };
  }

  const pick = (kind, value) => ({ type: kind, mimetype: value && value.mimetype ? value.mimetype : null });

  if (m.conversation) {
    return { type: 'chat', body: String(m.conversation), hasMedia: false, mimetype: null, caption: null, quotedMsgId: null };
  }
  if (m.extendedTextMessage) {
    const e = m.extendedTextMessage;
    return {
      type: 'chat',
      body: String(e.text || ''),
      hasMedia: false,
      mimetype: null,
      caption: null,
      quotedMsgId: (e.contextInfo && e.contextInfo.stanzaId) || null,
    };
  }

  const media = [
    ['imageMessage', 'image'],
    ['videoMessage', 'video'],
    ['documentMessage', 'document'],
    ['stickerMessage', 'sticker'],
  ];
  for (const [key, kind] of media) {
    if (m[key]) {
      const node = m[key];
      const caption = node.caption ? String(node.caption) : null;
      return {
        ...pick(kind, node),
        body: caption || '',
        hasMedia: true,
        caption,
        quotedMsgId: (node.contextInfo && node.contextInfo.stanzaId) || null,
      };
    }
  }
  if (m.audioMessage) {
    const node = m.audioMessage;
    return {
      ...pick(node.ptt ? 'ptt' : 'audio', node),
      body: '',
      hasMedia: true,
      caption: null,
      quotedMsgId: (node.contextInfo && node.contextInfo.stanzaId) || null,
    };
  }

  return { type: 'unknown', body: '', hasMedia: false, mimetype: null, caption: null, quotedMsgId: null };
}

/** Digits of a JID, or of a bare number. */
function jidToNumber(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

/** `201012345678` / `01012345678` / `201012345678@c.us` → `201012345678@s.whatsapp.net`. */
function toBaileysJid(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (raw.endsWith('@g.us') || raw.endsWith('@s.whatsapp.net') || raw.endsWith('@lid') || raw.endsWith('@broadcast')) {
    return raw;
  }
  const normalized = normalizeWhatsAppPhone(raw);
  if (normalized.valid) return `${normalized.e164}@s.whatsapp.net`;
  let digits = jidToNumber(raw);
  while (digits.startsWith('00')) digits = digits.slice(2);
  if (!digits) return '';
  return `${digits}@s.whatsapp.net`;
}

/**
 * One inbound Baileys message → the envelope shape the gateway already emits
 * for @open-wa (from / author / body / type / isGroupMsg / …), so app-bridge
 * and the harvester need no change.
 */
function normaliseInbound(rawMessage, { sessionId, now = Date.now, groupNames = new Map() } = {}) {
  const key = (rawMessage && rawMessage.key) || {};
  const jid = String(key.remoteJid || '');
  if (!jid) return null;
  const isGroupMsg = jid.endsWith('@g.us');
  const participant = String(key.participant || (rawMessage && rawMessage.participant) || '');
  const described = describeMessage(rawMessage && rawMessage.message);
  const timestamp = Number(rawMessage && rawMessage.messageTimestamp) || Math.floor(now() / 1000);
  const authorJid = isGroupMsg ? participant : jid;
  const pushName = (rawMessage && rawMessage.pushName) || undefined;
  const messageId = key.id || null;

  return {
    id: messageId,
    key,
    chatId: jid,
    from: jid,
    author: isGroupMsg ? authorJid || null : undefined,
    fromMe: Boolean(key.fromMe),
    body: described.body,
    type: described.type,
    hasMedia: described.hasMedia,
    mimetype: described.mimetype || undefined,
    caption: described.caption || undefined,
    quotedMsgId: described.quotedMsgId || undefined,
    timestamp,
    isGroupMsg,
    chatName: isGroupMsg ? groupNames.get(jid) || undefined : undefined,
    notifyName: pushName,
    sender: { id: authorJid || jid, pushname: pushName },
    sessionId: sessionId || null,
  };
}

// ─── The client ─────────────────────────────────────────────────────────────

class BaileysLine {
  /**
   * @param {object} options
   * @param {string} options.sessionId        line id, e.g. line-2
   * @param {string} options.authBaseDir      usually <worker>/whatsapp-auth
   * @param {Function} [options.loadBaileys]  injectable for tests
   * @param {Function} [options.logger]       a pino-compatible logger
   * @param {Function} [options.onQr]         (qrString) => void
   * @param {Function} [options.onStateChanged] ({status, reason}) => void
   * @param {Function} [options.onMessage]    (normalisedMessage) => void
   * @param {Function} [options.onError]      (Error) => void
   * @param {Function} [options.onLog]        (level, message) => void
   */
  constructor(options = {}) {
    if (!options.sessionId) throw new Error('baileys: sessionId is required');
    this.sessionId = String(options.sessionId);
    this.authBaseDir = options.authBaseDir;
    this.authDir = baileysAuthDir(options.authBaseDir, this.sessionId);
    this.loadBaileys = options.loadBaileys || loadBaileysDefault;
    this.loadLogger = options.loadLogger || loadPinoDefault;
    this.logger = options.logger || null;
    this.onQr = options.onQr || (() => {});
    // The option callbacks are stored under their own names: `onMessage` and
    // `onStateChanged` are the registration methods worker.js calls, and a
    // constructor option must never shadow them.
    this.stateCallback = typeof options.onStateChanged === 'function' ? options.onStateChanged : null;
    this.messageCallback = typeof options.onMessage === 'function' ? options.onMessage : null;
    this.onError = options.onError || (() => {});
    this.onLog = options.onLog || (() => {});
    this.setTimeoutFn = options.setTimeout || setTimeout;
    this.clearTimeoutFn = options.clearTimeout || clearTimeout;

    this.status = STATUS.STARTING;
    this.sock = null;
    this.me = null;
    this.qr = null;
    this.attempts = 0;
    this.closed = false;
    this.loggedOut = false;
    this.reconnectTimer = null;
    this.openedAt = 0;
    this.pairingCodeRequested = false;
    this.messageHandlers = [];
    this.stateHandlers = [];
    this.groupNames = new Map();
    this.startedAt = new Date().toISOString();
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  _setStatus(status, reason) {
    if (this.status === status && !reason) return;
    this.status = status;
    const event = { status, reason: reason || null, sessionId: this.sessionId };
    const listeners = this.stateCallback ? [this.stateCallback, ...this.stateHandlers] : this.stateHandlers;
    for (const handler of listeners) {
      try {
        handler(event);
      } catch (_) {
        /* a listener must never break the driver */
      }
    }
  }

  async _api() {
    if (!this._baileys) {
      this._baileys = await this.loadBaileys();
      if (!this.logger) {
        this.logger = this.loadLogger();
      }
    }
    return this._baileys;
  }

  /** Create the socket and wire its events. Safe to call again after a close. */
  async start() {
    const api = await this._api();
    const { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } = api;
    fs.mkdirSync(this.authDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest && latest.version;
    } catch (err) {
      this.onLog('warn', `could not fetch the latest WhatsApp Web version (${err && err.message}); using the bundled one`);
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: this.logger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      // Baileys re-asks for a message it could not find; an empty answer keeps
      // the retry loop from throwing.
      getMessage: async () => ({ conversation: '' }),
    });
    this.sock = sock;
    this._setStatus(this.status === STATUS.STARTING ? STATUS.AUTHENTICATING : this.status);

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (update) => this._onConnectionUpdate(update));
    sock.ev.on('messages.upsert', (payload) => this._onMessagesUpsert(payload));
    return sock;
  }

  _onConnectionUpdate(update = {}) {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.qr = String(qr);
      this._setStatus(STATUS.AWAITING_QR);
      try {
        this.onQr(this.qr);
      } catch (err) {
        this.onError(err);
      }
    }

    if (connection === 'open') {
      this.qr = null;
      this.openedAt = Date.now();
      this.me = this.sock && this.sock.user ? this.sock.user : null;
      this._setStatus(STATUS.READY);
      this.onLog('info', 'connected');
      this._refreshGroupNames();
      return;
    }

    if (connection === 'close') {
      const reason = lastDisconnect && lastDisconnect.error;
      const statusCode =
        (reason && reason.output && reason.output.statusCode) ||
        (reason && reason.statusCode) ||
        null;
      this._onSocketClosed(statusCode, reason);
    }
  }

  /**
   * A close is either the end of this line (WhatsApp logged it out) or a
   * transient drop. Only the first clears credentials; the second backs off and
   * reconnects, so a phone that sleeps or a flaky tunnel does not need a new QR.
   */
  _onSocketClosed(statusCode, reason) {
    const api = this._baileys || {};
    const DisconnectReason = api.DisconnectReason || {};
    const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;

    if (loggedOut) {
      this.loggedOut = true;
      this.me = null;
      this.qr = null;
      this._setStatus(STATUS.SIGNED_OUT, 'loggedOut');
      try {
        clearBaileysAuth(this.authDir);
        this.onLog('info', 'WhatsApp logged this line out — credentials cleared');
      } catch (err) {
        this.onError(err);
      }
      return;
    }

    if (this.closed) return;
    const survivedMs = this.openedAt ? Date.now() - this.openedAt : 0;
    if (survivedMs >= STABLE_CONNECTION_RESET_MS) {
      this.attempts = 0;
    }
    this.openedAt = 0;

    const isConflict =
      statusCode === DisconnectReason.connectionReplaced ||
      statusCode === 440 ||
      Boolean(reason && /conflict/i.test(String(reason.message || '')));

    this._setStatus(STATUS.DISCONNECTED, statusCode ? `code:${statusCode}` : 'socket-closed');
    if (reason && reason.message) {
      this.onLog(
        'warn',
        isConflict
          ? `socket closed: ${reason.message} (another gateway/client is using this session; backing off)`
          : `socket closed: ${reason.message}`,
      );
    }
    this._scheduleReconnect({ minDelayMs: isConflict ? CONFLICT_RECONNECT_MIN_MS : 0 });
  }

  /** Exponential backoff with jitter: 2s, 4s, 8s … capped at 60s (min 30s on conflict). */
  _scheduleReconnect({ minDelayMs = 0 } = {}) {
    if (this.closed || this.loggedOut) return;
    if (this.reconnectTimer) this.clearTimeoutFn(this.reconnectTimer);
    const baseDelay = Math.min(RECONNECT_BASE_MS * Math.pow(2, Math.min(this.attempts, 5)), RECONNECT_MAX_MS);
    const delay = Math.min(Math.max(baseDelay, minDelayMs), RECONNECT_MAX_MS);
    const jittered = delay + Math.floor(Math.random() * 500);
    this.attempts += 1;
    this.onLog('info', `reconnecting in ${Math.round(jittered / 1000)}s (attempt ${this.attempts})`);
    this.reconnectTimer = this.setTimeoutFn(async () => {
      this.reconnectTimer = null;
      if (this.closed || this.loggedOut) return;
      try {
        await this.start();
      } catch (err) {
        this.onError(err);
        this._setStatus(STATUS.ERROR, err && err.message);
        this._scheduleReconnect();
      }
    }, jittered);
    if (this.reconnectTimer && typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
    return jittered;
  }

  _onMessagesUpsert(payload = {}) {
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    // 'notify' is a live message; 'append' is history syncing in, which the
    // gateway must not re-forward as if it had just arrived.
    if (payload.type && payload.type !== 'notify') return;
    for (const raw of messages) {
      const key = raw && raw.key ? raw.key : {};
      if (key.fromMe) continue; // the gateway never re-ingests its own sends
      if (!key.remoteJid || key.remoteJid === 'status@broadcast') continue;
      const message = normaliseInbound(raw, { sessionId: this.sessionId, groupNames: this.groupNames });
      if (!message) continue;
      if (!message.body && !message.hasMedia) continue;
      const listeners = this.messageCallback ? [this.messageCallback, ...this.messageHandlers] : this.messageHandlers;
      for (const handler of listeners) {
        try {
          Promise.resolve(handler(message)).catch((err) => this.onError(err));
        } catch (err) {
          this.onError(err);
        }
      }
    }
  }

  async _refreshGroupNames() {
    try {
      const groups = await this.getAllGroups();
      for (const group of groups) this.groupNames.set(group.id, group.name);
    } catch (_) {
      /* names are a nicety, never a reason to fail a line */
    }
  }

  // ── the interface worker.js uses ─────────────────────────────────────────

  onMessage(handler) {
    if (typeof handler === 'function') this.messageHandlers.push(handler);
    return this;
  }

  onStateChanged(handler) {
    if (typeof handler === 'function') this.stateHandlers.push(handler);
    return this;
  }

  isConnected() {
    return this.status === STATUS.READY;
  }

  async getMe() {
    if (!this.me) return null;
    const raw = this.me.id || '';
    const user = String(raw).split('@')[0].split(':')[0];
    return {
      id: { _serialized: String(raw).includes('@') ? String(raw) : `${raw}@s.whatsapp.net`, user },
      user,
      pushname: this.me.name || this.me.verifiedName || undefined,
      name: this.me.name || undefined,
      phone: user,
    };
  }

  async sendText(jid, text) {
    const target = toBaileysJid(jid);
    if (!target) throw new Error(`baileys: unusable recipient "${jid}"`);
    if (!this.sock) throw new Error('baileys: socket is not open');
    const sent = await this.sock.sendMessage(target, { text: String(text == null ? '' : text) });
    return (sent && sent.key && sent.key.id) || '';
  }

  /**
   * sendMedia(jid, media) — media is
   *   { url } | { buffer } plus { mimetype?, caption?, fileName?, type? }
   * `type` is image | video | audio | document; without it the mimetype decides.
   */
  async sendMedia(jid, media = {}) {
    const target = toBaileysJid(jid);
    if (!target) throw new Error(`baileys: unusable recipient "${jid}"`);
    if (!this.sock) throw new Error('baileys: socket is not open');

    const { url, buffer, mimetype, caption, fileName, type } = media;
    let bytes = buffer || null;
    let mime = mimetype || null;
    if (!bytes && url) {
      const res = await fetch(String(url));
      if (!res.ok) throw new Error(`baileys: media download failed (HTTP ${res.status})`);
      mime = mime || res.headers.get('content-type') || null;
      bytes = Buffer.from(await res.arrayBuffer());
    }
    if (!bytes || !bytes.length) throw new Error('baileys: sendMedia needs a buffer or a url');

    const kind = type || mediaKindFor(mime, fileName);
    const payload = {};
    if (kind === 'video') payload.video = bytes;
    else if (kind === 'audio') payload.audio = bytes;
    else if (kind === 'document') payload.document = bytes;
    else payload.image = bytes;
    if (mime) payload.mimetype = mime;
    if (caption) payload.caption = String(caption);
    if (fileName) payload.fileName = String(fileName);

    const sent = await this.sock.sendMessage(target, payload);
    return (sent && sent.key && sent.key.id) || '';
  }

  /** The route worker.js already calls for a client photo. */
  async sendFileFromUrl(jid, url, filename, caption) {
    if (!/^https:\/\//i.test(String(url || ''))) {
      throw new Error('baileys: sendFileFromUrl needs an https url');
    }
    return this.sendMedia(jid, { url: String(url), fileName: filename, caption });
  }

  async checkNumberStatus(jidOrNumber) {
    const target = toBaileysJid(jidOrNumber);
    if (!target || !this.sock) {
      return { status: 404, numberExists: false, canReceiveMessage: false, id: null };
    }
    const results = await this.sock.onWhatsApp(jidToNumber(target));
    const hit = Array.isArray(results) ? results.find((r) => r && r.exists) : null;
    if (!hit) {
      return { status: 404, numberExists: false, canReceiveMessage: false, id: null };
    }
    const resolved = hit.jid || target;
    return {
      status: 200,
      numberExists: true,
      canReceiveMessage: true,
      id: { _serialized: resolved, user: jidToNumber(resolved) },
    };
  }

  async getContact(jid) {
    const target = toBaileysJid(jid);
    if (!target) return null;
    const number = jidToNumber(target);
    const status = await this.checkNumberStatus(target).catch(() => null);
    if (!status || !status.numberExists) return null;
    return { id: { _serialized: target, user: number }, userid: number, formattedName: undefined };
  }

  async getAllGroups() {
    if (!this.sock) return [];
    const participating = await this.sock.groupFetchAllParticipating();
    const entries = participating && typeof participating === 'object' ? Object.values(participating) : [];
    return entries
      .filter((g) => g && g.id)
      .map((g) => ({
        sessionId: this.sessionId,
        id: g.id,
        name: g.subject || 'Unknown Group',
        unreadCount: 0,
        size: Array.isArray(g.participants) ? g.participants.length : undefined,
      }));
  }

  /** worker.js falls back to getAllChats() when the browser store is absent. */
  async getAllChats() {
    return this.getAllGroups();
  }

  async getAllMessages() {
    // Baileys streams messages; it keeps no local history to page through.
    return [];
  }

  async joinGroup(code) {
    const invite = String(code || '').trim().replace(/^.*chat\.whatsapp\.com\//i, '');
    if (!invite) throw new Error('baileys: an invite code is required');
    if (!this.sock) throw new Error('baileys: socket is not open');
    const groupJid = await this.sock.groupAcceptInvite(invite);
    return groupJid;
  }

  /** Alias kept for the route that already calls it. */
  async joinGroupViaLink(code) {
    return this.joinGroup(code);
  }

  /**
   * Pairing code, as a backup to the QR. WhatsApp wants the number in
   * international form without a leading +, and only works while the line is
   * not registered yet.
   */
  async requestPairingCode(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!PAIRING_CODE_DIGITS.test(digits)) {
      throw new Error('baileys: a phone number with 8 to 15 digits is required for a pairing code');
    }
    if (!this.sock || typeof this.sock.requestPairingCode !== 'function') {
      throw new Error('baileys: the socket is not ready for a pairing code yet');
    }
    const code = await this.sock.requestPairingCode(digits);
    this.pairingCodeRequested = true;
    return String(code || '');
  }

  /** Force a fresh socket (worker.js calls this when a line looks dead). */
  async refresh() {
    if (this.closed) return;
    try {
      if (this.sock && typeof this.sock.end === 'function') this.sock.end(undefined);
    } catch (_) {
      /* the old socket is already gone */
    }
    this.sock = null;
    await this.start();
  }

  /** Explicit sign-out: end the socket and clear this line's credentials. */
  async logout() {
    this.loggedOut = true;
    this.closed = true;
    if (this.reconnectTimer) {
      this.clearTimeoutFn(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      if (this.sock && typeof this.sock.logout === 'function') await this.sock.logout();
    } catch (_) {
      /* an already-dead socket still has to lose its credentials */
    }
    try {
      if (this.sock && typeof this.sock.end === 'function') this.sock.end(undefined);
    } catch (_) {
      /* nothing left to close */
    }
    this.sock = null;
    this.me = null;
    this.qr = null;
    this._setStatus(STATUS.SIGNED_OUT);
    clearBaileysAuth(this.authDir);
    return true;
  }

  /** Clean socket close: no reconnect, credentials untouched. */
  async kill() {
    this.closed = true;
    if (this.reconnectTimer) {
      this.clearTimeoutFn(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      if (this.sock && typeof this.sock.end === 'function') this.sock.end(undefined);
    } catch (_) {
      /* already closed */
    }
    this.sock = null;
    return true;
  }
}

/** image / video / audio / document from a mimetype or a filename. */
function mediaKindFor(mimetype, fileName) {
  const mime = String(mimetype || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime) return 'document';
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'mkv', 'webm'].includes(ext)) return 'video';
  if (['mp3', 'ogg', 'opus', 'm4a', 'wav'].includes(ext)) return 'audio';
  return 'document';
}

/**
 * Build the client worker.js stores on `session.client` for one line.
 * Everything worker.js already does — the queue, the jitter, the daily cap,
 * the webhook fan-out — runs unchanged on top of it.
 */
function createBaileysClient(options = {}) {
  const line = new BaileysLine(options);
  const client = {
    engine: 'baileys',
    sessionId: line.sessionId,
    authDir: line.authDir,
    start: () => line.start(),
    onMessage: (handler) => line.onMessage(handler),
    onStateChanged: (handler) => line.onStateChanged(handler),
    getMe: () => line.getMe(),
    sendText: (jid, text) => line.sendText(jid, text),
    sendMedia: (jid, media) => line.sendMedia(jid, media),
    sendFileFromUrl: (jid, url, filename, caption) => line.sendFileFromUrl(jid, url, filename, caption),
    checkNumberStatus: (jid) => line.checkNumberStatus(jid),
    getContact: (jid) => line.getContact(jid),
    getAllGroups: () => line.getAllGroups(),
    getAllChats: () => line.getAllChats(),
    getAllMessages: () => line.getAllMessages(),
    joinGroup: (code) => line.joinGroup(code),
    joinGroupViaLink: (code) => line.joinGroupViaLink(code),
    requestPairingCode: (phone) => line.requestPairingCode(phone),
    isConnected: () => line.isConnected(),
    refresh: () => line.refresh(),
    logout: () => line.logout(),
    kill: () => line.kill(),
    status: () => line.status,
    _line: line,
  };
  return client;
}

module.exports = {
  STATUS,
  BaileysLine,
  createBaileysClient,
  baileysAuthDir,
  clearBaileysAuth,
  normaliseInbound,
  describeMessage,
  unwrapMessage,
  mediaKindFor,
  toBaileysJid,
  jidToNumber,
};
