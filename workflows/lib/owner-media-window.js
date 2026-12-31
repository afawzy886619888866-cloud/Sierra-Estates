'use strict';
/**
 * owner-media-window.js — 24-hour multi-message owner media collection window.
 *
 * Groups consecutive WhatsApp photo/video messages from the same owner phone
 * into a single unit code and canonical Cloudflare R2 prefix (`units/<CODE>/`)
 * over a 24-hour window.
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_STATE_DIR = process.env.WF_STATE_DIR || path.join(__dirname, '..', '.state');
const WINDOW_DURATION_MS = 24 * 60 * 60 * 1000;
const WINDOWS_FILE = 'owner-media-windows.json';

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) return `+2${digits}`;
  if (digits.length === 12 && digits.startsWith('201')) return `+${digits}`;
  if (digits.length === 10 && digits.startsWith('1')) return `+20${digits}`;
  return digits ? `+${digits}` : '';
}

function storePath(stateDir = DEFAULT_STATE_DIR) {
  return path.join(stateDir, WINDOWS_FILE);
}

function loadStore(stateDir = DEFAULT_STATE_DIR) {
  const fp = storePath(stateDir);
  try {
    if (!fs.existsSync(fp)) return { windows: {} };
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return { windows: parsed && typeof parsed.windows === 'object' ? parsed.windows : {} };
  } catch {
    return { windows: {} };
  }
}

function saveStore(store, stateDir = DEFAULT_STATE_DIR) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(storePath(stateDir), JSON.stringify(store, null, 2), 'utf8');
}

function openMediaWindow({
  ownerPhone,
  unitCode,
  driveFolderId = null,
  driveFolderUrl = null,
  openedAt = new Date(),
  stateDir = DEFAULT_STATE_DIR,
} = {}) {
  const phone = normalizePhone(ownerPhone);
  if (!phone || !unitCode) {
    throw new Error('openMediaWindow requires ownerPhone and unitCode');
  }
  const cleanCode = String(unitCode).trim().toUpperCase();
  const openedMs = openedAt instanceof Date ? openedAt.getTime() : Date.parse(openedAt);
  const expiresMs = openedMs + WINDOW_DURATION_MS;
  const store = loadStore(stateDir);

  const existing = store.windows[phone];
  const preserveItems =
    existing && existing.unitCode === cleanCode && Array.isArray(existing.items)
      ? existing.items
      : [];

  const win = {
    ownerPhone: phone,
    unitCode: cleanCode,
    r2Prefix: `units/${cleanCode}/`,
    driveFolderId: driveFolderId || (existing && existing.unitCode === cleanCode ? existing.driveFolderId : null),
    driveFolderUrl: driveFolderUrl || (existing && existing.unitCode === cleanCode ? existing.driveFolderUrl : null),
    openedAt: new Date(openedMs).toISOString(),
    expiresAt: new Date(expiresMs).toISOString(),
    status: 'open',
    items: preserveItems,
  };

  store.windows[phone] = win;
  saveStore(store, stateDir);
  return win;
}

function recordInboundMedia({
  ownerPhone,
  messageId,
  mediaType = 'image',
  mediaUrl = null,
  filename = null,
  receivedAt = new Date(),
  stateDir = DEFAULT_STATE_DIR,
} = {}) {
  const phone = normalizePhone(ownerPhone);
  if (!phone) return { grouped: false, reason: 'invalid_phone' };

  const store = loadStore(stateDir);
  const win = store.windows[phone];
  if (!win) return { grouped: false, reason: 'no_active_window' };

  const nowMs = receivedAt instanceof Date ? receivedAt.getTime() : Date.parse(receivedAt);
  const expiresMs = Date.parse(win.expiresAt);
  if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
    win.status = 'expired';
    saveStore(store, stateDir);
    return { grouped: false, reason: 'window_expired', unitCode: win.unitCode, expiresAt: win.expiresAt };
  }

  const normalizedType = /video|mp4|mov/i.test(String(mediaType)) ? 'video' : 'image';
  const dedupeKey = messageId || filename || mediaUrl || `${nowMs}`;
  const alreadyExists = (win.items || []).some(
    (it) => (messageId && it.messageId === messageId) || (filename && it.filename === filename),
  );

  let r2Key = null;
  if (!alreadyExists) {
    const idx = win.items.length;
    r2Key = `${win.r2Prefix || `units/${win.unitCode}/`}${normalizedType === 'video' ? `video-${idx}.mp4` : `${idx}.webp`}`;
    win.items.push({
      id: dedupeKey,
      messageId: messageId || null,
      mediaType: normalizedType,
      mediaUrl: mediaUrl || null,
      r2Key,
      filename: filename || null,
      receivedAt: new Date(nowMs).toISOString(),
    });
    win.lastMediaAt = new Date(nowMs).toISOString();
    saveStore(store, stateDir);
  }

  return {
    grouped: true,
    duplicate: alreadyExists,
    unitCode: win.unitCode,
    r2Prefix: win.r2Prefix || `units/${win.unitCode}/`,
    r2Key,
    driveFolderId: win.driveFolderId,
    driveFolderUrl: win.driveFolderUrl,
    totalItems: win.items.length,
    expiresAt: win.expiresAt,
  };
}

function getActiveMediaWindow(ownerPhone, { now = new Date(), stateDir = DEFAULT_STATE_DIR } = {}) {
  const phone = normalizePhone(ownerPhone);
  if (!phone) return null;
  const store = loadStore(stateDir);
  const win = store.windows[phone];
  if (!win) return null;
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (nowMs > Date.parse(win.expiresAt)) return null;
  return win;
}

function pruneExpiredWindows({ now = new Date(), stateDir = DEFAULT_STATE_DIR } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const store = loadStore(stateDir);
  let closed = 0;
  let active = 0;
  for (const win of Object.values(store.windows)) {
    if (win.status === 'open' && nowMs > Date.parse(win.expiresAt)) {
      win.status = 'expired';
      closed++;
    } else if (win.status === 'open') {
      active++;
    }
  }
  if (closed > 0) saveStore(store, stateDir);
  return { closed, active };
}

module.exports = {
  WINDOW_DURATION_MS,
  openMediaWindow,
  recordInboundMedia,
  getActiveMediaWindow,
  pruneExpiredWindows,
};
