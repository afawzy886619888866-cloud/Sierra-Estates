'use strict';

// Bypass incompatible native ws addons (bufferutil / utf-8-validate) on newer Node runtimes
if (!process.env.WS_NO_BUFFER_UTIL) process.env.WS_NO_BUFFER_UTIL = '1';
if (!process.env.WS_NO_UTF_8_VALIDATE) process.env.WS_NO_UTF_8_VALIDATE = '1';

// Process-level resilience guards to prevent un-scanned line timeouts or Puppeteer closing from exiting the gateway
process.on('unhandledRejection', (reason, promise) => {
  console.warn('[worker] Unhandled Rejection (handled safely):', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[worker] Uncaught Exception (handled safely):', err?.message || err);
});

/**
 * Sierra Estates — 8-Line Dedicated WhatsApp Multi-Session Worker & Gateway
 * ─────────────────────────────────────────────────────────────────────────
 * Built on @open-wa/wa-automate (https://github.com/open-wa/wa-automate-nodejs)
 * 
 * Features:
 *  - Concurrently manages up to 8 WhatsApp lines (line-1 .. line-8)
 *  - Staggered spin-up (3s delay per browser) to prevent CPU/RAM spikes
 *  - Web Dashboard (http://localhost:2785) with live QR codes & status cards
 *  - Terminal QR code support via qrcode-terminal
 *  - Compatible with Sierra Estates GatewayClient API contract
 *  - Persistent authentication saved under ./whatsapp-auth/<sessionId>
 *  - Per-line anti-spam queue & jitter pacing
 *
 * Engine: WA_ENGINE chooses the driver behind every route below.
 *  - baileys (default): @whiskeysockets/baileys over its own WebSocket. No
 *    browser, no Chrome profile, no wmic.exe, no dashboard to go blank. See
 *    src/baileys-adapter.js.
 *  - openwa: @open-wa/wa-automate driving WhatsApp Web in a browser, kept as a
 *    fallback for the browser-only routes (screenshots, page-scraped
 *    harvesters), which answer 501 under baileys instead of throwing.
 */

const fs = require('fs');
const path = require('path');
const browserPreflight = require('./browser-preflight');
let express;
try {
  express = require('express');
} catch (e) {
  console.error('[ERROR] Missing dependency "express". Run: pnpm openwa:8lines:install');
  process.exit(1);
}

let rateLimit = null;
try {
  rateLimit = require('express-rate-limit');
} catch (e) {
  rateLimit = null;
}

let qrcodeTerminal = null;
try {
  qrcodeTerminal = require('qrcode-terminal');
} catch (_) {
  // qrcodeTerminal is optional (QR is rendered in Web Dashboard)
}

let QRCode = null;
try {
  QRCode = require('qrcode');
} catch (_) {
  // QRCode dataURL optional fallback
}

// Load environment variables BEFORE requiring bridge/harvester modules
const envPaths = [
  path.join(__dirname, '.env'),
  path.join(__dirname, '..', '..', '..', '.env.local'),
  path.join(__dirname, '..', '..', '..', '.env'),
  path.join(__dirname, '..', '..', '..', 'workflows', '.env')
];
for (const p of envPaths) {
  if (fs.existsSync(p)) {
    try {
      require('dotenv').config({ path: p });
    } catch (_) {}
  }
}

const { harvesterInstance } = require('./harvester');
const appBridge = require('./app-bridge');
const { buildPairStatusPayload } = require('./src/pair-status');

const PORT = parseInt(process.env.WHATSAPP_GATEWAY_PORT || process.env.PORT || '2785', 10);
// Fail-closed: no hardcoded admin key literals. OPENWA_ADMIN_API_KEY (or
// WHATSAPP_API_KEY) MUST be configured, otherwise every mutation returns 401.
const ADMIN_API_KEY = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_KEY || '';
const OPERATOR_KEY = process.env.OPENWA_OPERATOR_KEY || process.env.WHATSAPP_API_TOKEN || ADMIN_API_KEY;

// ── Engine selection ────────────────────────────────────────────────────────
// 'baileys' is the default because the browser engine never emitted a QR on the
// Windows 11 station: 4.76.0 dies on its own 30s initializer timeout and on a
// wmic.exe ENOENT from the launcher, and 5.15.2 parks the line in STARTING with
// a null runtimeId (upstream #3617) and a blank dashboard (#3619). 'openwa'
// keeps the old driver reachable behind the same routes.
const WA_ENGINE = String(process.env.WA_ENGINE || 'baileys').toLowerCase() === 'openwa' ? 'openwa' : 'baileys';
const isBaileysEngine = () => WA_ENGINE === 'baileys';

// Routes that drive the WhatsApp Web page inside a browser. They exist for the
// openwa engine; under baileys there is no page to read, so they answer 501
// with the engine named instead of failing on a missing page object.
const CHROME_ONLY_ROUTES = [
  { feature: 'session-screenshot', re: /^\/api\/sessions\/[^/]+\/screenshot\.png$/ },
  { feature: 'pair-screenshot', re: /^\/api\/pair\/screenshot\/[^/]+\.png$/ },
  { feature: 'session-debug-keys', re: /^\/api\/sessions\/[^/]+\/debug-keys$/ },
  { feature: 'owner-contacts-scan', re: /^\/(api\/sessions\/owner-contacts\/all|api\/contacts\/owners)$/ },
  { feature: 'named-group-scrape', re: /^\/api\/scrape-named-groups$/ },
  { feature: 'harvester-archive-scan', re: /^\/api\/harvester\/scrape-archived$/ },
  { feature: 'harvester-owner-replies', re: /^\/api\/harvester\/harvest-owner-replies$/ },
  { feature: 'harvester-30d', re: /^\/api\/harvester\/harvest-30d$/ },
];

// Session definitions: default to line-1 .. line-8 or OPENWA_SESSION_IDS
const rawSessionIds = process.env.OPENWA_SESSION_IDS || '';
const SESSION_IDS = rawSessionIds
  ? rawSessionIds.split(',').map(s => s.trim()).filter(Boolean)
  : Array.from({ length: 8 }, (_, i) => `line-${i + 1}`);

const WORKER_TMP_DIR = path.resolve(__dirname, '.tmp');
if (!fs.existsSync(WORKER_TMP_DIR)) fs.mkdirSync(WORKER_TMP_DIR, { recursive: true });
process.env.TEMP = WORKER_TMP_DIR;
process.env.TMP = WORKER_TMP_DIR;
process.env.TMPDIR = WORKER_TMP_DIR;
const AUTH_BASE_DIR = path.resolve(__dirname, 'whatsapp-auth');
if (!fs.existsSync(AUTH_BASE_DIR)) {
  fs.mkdirSync(AUTH_BASE_DIR, { recursive: true });
}

// Session state tracking
const sessions = new Map();
for (const id of SESSION_IDS) {
  sessions.set(id, {
    id,
    name: id,
    status: 'INITIALIZING', // INITIALIZING, AWAITING_QR, AUTHENTICATING, READY, DISCONNECTED, ERROR
    phone: null,
    pushName: null,
    qrDataUrl: null,
    qrAscii: null,
    lastActive: null,
    engineLoaded: false,
    engine: WA_ENGINE,
    client: null,
    messageQueue: [],
    webhooks: [],
    isSending: false,
    error: null,
    totalSent: 0,
    sentCountToday: 0,
    lastSentDay: new Date().toISOString().slice(0, 10),
    startedAt: new Date().toISOString()
  });
}

// Global Round-Robin index for pool broadcasts
let roundRobinIndex = 0;

/**
 * Middleware: Robust API authentication check
 * Enforces API key verification on all external/tunneled requests while preserving
 * seamless local operator UI on localhost.
 */
function checkAuth(req, res, next) {
  const rawIp = String(req.ip || '');
  const cleanIp = rawIp.replace(/^::ffff:/, '');
  // Check if request is genuine localhost or docker internal bridge
  // Only true loopback is "local". RFC-1918 ranges (docker bridges / LAN) are
  // NOT trusted — a container on the same bridge is not the operator.
  const isDirectLocal = (
    !req.headers['cf-connecting-ip'] &&
    !req.headers['cf-ray'] &&
    !req.headers['x-forwarded-for'] &&
    (cleanIp === '127.0.0.1' || cleanIp === '::1')
  );

  // Health check endpoint is safe for all (returns minimal status)
  if (req.path === '/api/health') {
    return next();
  }

  // Mobile pairing portal — public by design (exposes ONLY ephemeral live QR codes + per-line ready status)
  if (req.path === '/pair' || req.path.startsWith('/api/pair/')) {
    return next();
  }

  // Allow browser UI and direct localhost requests from local scripts / operators
  if (isDirectLocal) {
    return next();
  }

  // Extract API key from headers or query parameters
  const apiKey = (
    req.headers['x-api-key'] ||
    req.headers['apikey'] ||
    req.headers['authorization']?.replace(/^Bearer\s+/i, '') ||
    req.query.api_key ||
    req.query.key
  );

  // No hardcoded key literals — env-configured keys only. (Two static keys
  // committed to git were removed: 'sierra-admin-secret' and two long-lived
  // hex/owa_ keys; rotate anything that relied on them.)
  const validKeys = [
    ADMIN_API_KEY,
    OPERATOR_KEY,
    process.env.OPENWA_API_KEY,
    process.env.WHATSAPP_API_KEY,
    process.env.RUNNER_API_KEY,
  ].filter(Boolean);
  const isValidKey = Boolean(apiKey && validKeys.includes(apiKey));

  if (isValidKey) {
    return next();
  }

  // Local (loopback) mutations are only allowed in explicit non-production
  // dev mode with STRICT_GATEWAY_AUTH disabled — never in production.
  const devLocalWritesAllowed = (
    process.env.NODE_ENV !== 'production' &&
    process.env.STRICT_GATEWAY_AUTH !== '1' &&
    process.env.STRICT_GATEWAY_AUTH !== 'true'
  );
  if (isDirectLocal && devLocalWritesAllowed) {
    return next();
  }

  return res.status(401).json({
    error: 'Unauthorized: Invalid or missing API key',
    hint: 'Provide header x-api-key, apikey, Authorization Bearer, or query ?key='
  });
}

/**
 * Is this the operator at the workstation, or a caller holding a configured key?
 *
 * Same rule checkAuth uses: true loopback with no proxy headers, or a valid
 * key. The pairing-code route needs it because /api/pair/* is public by design,
 * and a pairing code lets whoever asks attach a phone to this line.
 */
function isOperatorRequest(req) {
  const cleanIp = String(req.ip || '').replace(/^::ffff:/, '');
  const proxied = Boolean(req.headers['cf-connecting-ip'] || req.headers['cf-ray'] || req.headers['x-forwarded-for']);
  if (!proxied && (cleanIp === '127.0.0.1' || cleanIp === '::1')) return true;

  const provided = String(
    req.headers['x-api-key'] ||
    req.headers['apikey'] ||
    (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '') ||
    req.query.key ||
    ''
  );
  if (!provided) return false;
  return [ADMIN_API_KEY, OPERATOR_KEY, process.env.OPENWA_API_KEY, process.env.WHATSAPP_API_KEY, process.env.RUNNER_API_KEY]
    .filter(Boolean)
    .includes(provided);
}

/**
 * Initialize a single OpenWA session
 */
async function saveSessionQr(sid, qrCode) {
  if (!sid || !qrCode) return;
  const s = sessions.get(sid);
  if (!s) return;
  if (s.status === "READY" && s.engineLoaded && s.phone) return;
  s.status = "AWAITING_QR";
  try {
    if (String(qrCode).startsWith("data:")) {
      s.qrDataUrl = qrCode;
      const base64Part = String(qrCode).split(",")[1];
      if (base64Part) {
        fs.writeFileSync(path.join(__dirname, `qr_${sid}.png`), Buffer.from(base64Part, "base64"));
      }
    } else if (QRCode) {
      s.qrDataUrl = await QRCode.toDataURL(qrCode, { scale: 6, margin: 2 });
      const pngBuf = await QRCode.toBuffer(qrCode, { scale: 6, margin: 2 });
      fs.writeFileSync(path.join(__dirname, `qr_${sid}.png`), pngBuf);
    } else {
      s.qrDataUrl = null;
    }
  } catch (_) {
    s.qrDataUrl = String(qrCode).startsWith("data:") ? qrCode : null;
  }
  console.log("[" + sid + "] QR Code Ready! View at http://localhost:" + PORT);
}

let cliSinkInstalled = false;
let evQrListenerInstalled = false;
function ensureCliSink(waAutomate) {
  if (!evQrListenerInstalled && waAutomate.ev && typeof waAutomate.ev.on === "function") {
    evQrListenerInstalled = true;
    waAutomate.ev.on("qr.**", async (qrcode, sid) => {
      await saveSessionQr(sid, qrcode);
    });
  }
  if (cliSinkInstalled || typeof waAutomate.setCliOutputSink !== "function") return;
  cliSinkInstalled = true;
  const baseSink = typeof waAutomate.createConsoleOutputSink === "function"
    ? waAutomate.createConsoleOutputSink()
    : { promptChoice: async () => "chrome", write: () => {}, status: () => {}, qr: () => {} };
  waAutomate.setCliOutputSink({
    ...baseSink,
    write: (msg) => {
      if (!msg) return;
      const str = typeof msg === 'string' ? msg : JSON.stringify(msg);
      if (str.includes('page_console') || str.includes('ErrorUtils') || str.includes('unresolved dependencies') || str.includes('WAWebSocketModel') || str.includes('WAWeb')) return;
      if (baseSink && typeof baseSink.write === 'function') baseSink.write(msg);
    },
    qr: async (payload) => {
      const sid = payload && payload.sessionId;
      const qrCode = payload && payload.qr;
      await saveSessionQr(sid, qrCode);
    }
  });
}

/**
 * Kill a Chrome process still holding this line's profile.
 *
 * Windows 11 no longer ships wmic.exe, and a locked-down machine may have no
 * PowerShell on PATH either. A missing helper must never take a line down, so
 * every failure here is swallowed on purpose: the profile-lock cleanup that
 * follows and the engine's own launch are what actually matter.
 *
 * @returns {boolean} true when a helper ran
 */
function terminateStaleBrowser(sessionId) {
  const safeId = String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '');
  let execFileSync;
  try {
    ({ execFileSync } = require('child_process'));
  } catch (_) {
    return false;
  }

  const attempts = [];
  if (process.platform === 'win32') {
    const psScript = `Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object { $_.CommandLine -like '*profile-${safeId}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    attempts.push(['powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript]]);
    // wmic.exe was removed from Windows 11; it is a last resort, not the first.
    attempts.push(['wmic.exe', ['process', 'where', `CommandLine like '%profile-${safeId}%'`, 'call', 'terminate']]);
  } else {
    attempts.push(['pkill', ['-f', `profile-${safeId}`]]);
  }

  for (const [bin, args] of attempts) {
    try {
      execFileSync(bin, args, { stdio: 'ignore', windowsHide: true, timeout: 10000 });
      return true;
    } catch (err) {
      const code = err && err.code;
      if (code === 'ENOENT') {
        // Helper not installed on this machine (the Windows 11 wmic case):
        // try the next one, never fail the line over it.
        continue;
      }
      if (code === 'EINVAL' || code === 'EPERM' || code === 'EACCES' || code === 'ETIMEDOUT') continue;
      // A non-zero exit only means no matching process was found.
      return true;
    }
  }
  return false;
}

async function initSession(sessionId) {
  // One entry point for every caller — startup, restart, pair reload, error
  // recovery — so the engine decides which driver a line gets.
  if (isBaileysEngine()) return initBaileysSession(sessionId);

  let waAutomate;
  try {
    waAutomate = require('@open-wa/wa-automate');
    ensureCliSink(waAutomate);
  } catch (err) {
    console.error(`\n[ERROR] Failed to load @open-wa/wa-automate in ${__dirname}:`, err.message);
    const s = sessions.get(sessionId);
    if (s) {
      s.status = 'ERROR';
      s.error = `@open-wa/wa-automate load failure: ${err.message}`;
    }
    return;
  }

  const s = sessions.get(sessionId);
  s.status = 'STARTING';
  s.error = null;

  console.log(`[${sessionId}] Starting WhatsApp client instance...`);

  // Forcefully terminate any lingering Chrome process locking this profile (hidden, no terminal window).
  terminateStaleBrowser(sessionId);

  // Remove stale singleton locks from this profile dir
  try {
    const profDir = path.join(AUTH_BASE_DIR, `profile-${sessionId}`);
    if (fs.existsSync(profDir)) {
      ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'DevToolsActivePort'].forEach((f) => {
        const fp = path.join(profDir, f);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      });
    }
  } catch (_) {}

  // Session Vault Protection: prevent transient QR boots from wiping valid .data.json files,
  // but NEVER resurrect a session that WhatsApp explicitly logged out or rejected (prevents infinite restore loops).
  try {
    const dataFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json`);
    const vaultFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json.vault`);
    const bakFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json.bak`);
    const rejectedFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json.rejected`);
    const dataSize = fs.existsSync(dataFile) ? fs.statSync(dataFile).size : 0;
    const isExplicitlyLoggedOut =
      dataSize > 0 &&
      dataSize < 64 &&
      /LOGGED OUT/i.test(fs.readFileSync(dataFile, 'utf8').trim());
    const rejectedSize = fs.existsSync(rejectedFile) ? fs.statSync(rejectedFile).size : 0;

    if (dataSize > 1000) {
      const prevVaultSize = fs.existsSync(vaultFile) ? fs.statSync(vaultFile).size : 0;
      if (dataSize >= prevVaultSize * 0.5 || prevVaultSize <= 1000) {
        fs.copyFileSync(dataFile, vaultFile);
      }
      fs.copyFileSync(dataFile, bakFile);
    } else if (isExplicitlyLoggedOut) {
      console.log(`[${sessionId}] Session is LOGGED OUT — skipping stale vault restore so fresh QR can pair`);
    } else {
      const vaultSize = fs.existsSync(vaultFile) ? fs.statSync(vaultFile).size : 0;
      const bakSize = fs.existsSync(bakFile) ? fs.statSync(bakFile).size : 0;
      if (vaultSize > 1000 && vaultSize !== rejectedSize) {
        fs.copyFileSync(vaultFile, dataFile);
        console.log(`[${sessionId}] 🛡️ Restored session credentials from vault (${vaultSize} bytes)`);
      } else if (bakSize > 1000 && bakSize !== rejectedSize) {
        fs.copyFileSync(bakFile, dataFile);
        console.log(`[${sessionId}] 🛡️ Restored session credentials from backup (${bakSize} bytes)`);
      } else if (rejectedSize > 1000) {
        console.log(`[${sessionId}] Skipping previously rejected vault (${rejectedSize} bytes) — awaiting fresh QR`);
      }
    }
  } catch (vErr) {
    console.warn(`[${sessionId}] Session vault check warning:`, vErr.message);
  }

  // One browser, resolved and checked once at startup (verifyBrowserBeforeStart).
  // Every line drives that same system Chrome: the engine's own bundled Chromium
  // is frozen at the version that shipped with the package and WhatsApp Web
  // refuses it, which is the "update your browser" wall this station must never
  // hit again.
  const runtime = browserRuntime();
  const resolvedBrowser = runtime.path;
  const customUserAgent = runtime.userAgent;

  try {
    const client = await waAutomate.create({
      sessionId,
      multiDevice: true,
      cacheEnabled: false,
      blockCrashLogs: true,
      disableSpins: true,
      headless: process.env.HEADLESS === 'true',
      sessionDataPath: AUTH_BASE_DIR,
      userDataDir: path.join(AUTH_BASE_DIR, `profile-${sessionId}`),
      customUserAgent,
      // Always the system Chrome resolved at startup, never the bundled build.
      executablePath: resolvedBrowser,
      useChrome: true,
      killProcessOnBrowserClose: false,
      popup: false,
      logConsole: false,
      authTimeout: 0,
      qrTimeout: 0,
      qrCallback: async (qrCode, asciiQr, attempt, urlCode) => {
        if (asciiQr) s.qrAscii = asciiQr;
        await saveSessionQr(sessionId, urlCode || qrCode);
      },
      statusFind: (statusSession) => {
        if (!statusSession) return;
        const st = String(statusSession).toLowerCase();
        if (st.includes('qr')) s.status = 'AWAITING_QR';
        else if (st.includes('authenticated') || st.includes('successchat')) s.status = 'AUTHENTICATING';
        else if (st.includes('desconnected') || st.includes('disconnected') || st.includes('browserclose')) s.status = 'DISCONNECTED';
      },
      // Pinned to @open-wa/wa-automate ^4.76.0 so qrCallback, statusFind, and
      // ev.on('qr.**') all fire reliably; ensureCliSink() remains guarded.
    });

    s.client = client;
    s.engineLoaded = true;

    // Prove the engine started the browser we asked for. @open-wa/wa-automate
    // relaunches Puppeteer's own bundled Chromium when the configured executable
    // cannot be launched (dist/controllers/browser.js, the ENOENT branch). That
    // fallback is the frozen build WhatsApp refuses, so a line that lands on it
    // stops here with a message instead of sitting behind an update wall.
    const spawnedBrowser = await spawnedBrowserPath(client);
    if (spawnedBrowser && !sameBrowserPath(spawnedBrowser, resolvedBrowser)) {
      const message =
        `The engine started ${spawnedBrowser} instead of the configured ${resolvedBrowser}. ` +
        'That is the bundled browser inside node_modules: it never updates, and WhatsApp Web refuses it. ' +
        'The station stopped this line rather than run on it.';
      console.error(`[${sessionId}] ${message}`);
      try { await client.kill(); } catch (_) {}
      s.client = null;
      s.engineLoaded = false;
      throw new Error(message);
    }

    // Inject stealth & anti-detection overrides (OpenWA / whatsapp-web.js best-practices)
    try {
      if (typeof client.getPage === 'function') {
        const page = await client.getPage();
        if (page && typeof page.evaluateOnNewDocument === 'function') {
          await page.evaluateOnNewDocument(() => {
            try {
              Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
              window.chrome = window.chrome || { runtime: {} };
            } catch (_) {}
          });
        }
      }
    } catch (_) {}
    if (typeof client.evaluate === 'function') {
      try {
        await client.evaluate(() => {
          try {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
            window.chrome = window.chrome || { runtime: {} };
          } catch (_) {}
        });
      } catch (_) {}
    }

    // Fetch account info
    try {
      const me = await client.getMe();
      if (me && me.id) {
        s.phone = me.id.user || me.id.replace(/@c\.us$/, '');
        s.pushName = me.pushname || `Line ${sessionId}`;
      }
    } catch (_) {}

    s.status = 'READY';
    s.retryCount = 0;
    s.qrDataUrl = null;
    s.qrAscii = null;
    s.lastActive = new Date().toISOString();
    try {
      const dataFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json`);
      const vaultFile = path.join(AUTH_BASE_DIR, `${sessionId}.data.json.vault`);
      if (fs.existsSync(dataFile) && fs.statSync(dataFile).size > 1000) {
        fs.copyFileSync(dataFile, vaultFile);
      }
    } catch (_) {}
    console.log(`[${sessionId}] Connected successfully! Phone: +${s.phone || 'unknown'}`);

    // Listen for state changes with resilient auto-recovery for mobile sleep / timeout
    // Note: WhatsApp Multi-Device runs independently of mobile screen state once paired;
    // transient TIMEOUT/DISCONNECTED states are automatically healed without killing Chrome.
    let reconnectAttempts = 0;
    let reconnectTimer = null;
    const scheduleReconnect = (state) => {
      if (s.manualLogout) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(async () => {
        if (s.manualLogout || !s.client || s.status === 'READY') return;
        reconnectAttempts++;
        console.log(`[${sessionId}] Auto-restore attempt #${reconnectAttempts} (state was: ${state})...`);
        try {
          if (state === 'CONFLICT' && typeof s.client.useHere === 'function') {
            await s.client.useHere();
          } else if (typeof s.client.refresh === 'function') {
            await s.client.refresh();
          }
          const postState = typeof s.client.getConnectionState === 'function'
            ? await s.client.getConnectionState().catch(() => null)
            : null;
          if (postState === 'CONNECTED') {
            s.status = 'READY';
            s.lastActive = new Date().toISOString();
            reconnectAttempts = 0;
            console.log(`[${sessionId}] ✅ Connection restored successfully to READY!`);
            return;
          }
        } catch (rErr) {
          console.warn(`[${sessionId}] Auto-restore attempt #${reconnectAttempts} failed:`, rErr.message);
        }
        if (reconnectAttempts < 10) {
          scheduleReconnect(state);
        } else {
          console.warn(`[${sessionId}] ⚠️ Max reconnect attempts reached. Session will remain in DISCONNECTED until pulse or reload.`);
          reconnectAttempts = 0;
        }
      }, 8000);
    };

    client.onStateChanged((state) => {
      console.log(`[${sessionId}] State changed: ${state}`);
      if (s.manualLogout) return;
      if (state === 'CONFLICT' || state === 'UNLAUNCHED' || state === 'DISCONNECTED' || state === 'TIMEOUT') {
        s.status = 'DISCONNECTED';
        scheduleReconnect(state);
      } else if (state === 'CONNECTED') {
        s.status = 'READY';
        s.lastActive = new Date().toISOString();
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectAttempts = 0;
      }
    });

    // Periodic Multi-Device keep-alive watchdog (every 90s) so mobile lock/close never stalls session
    if (s.keepAliveTimer) clearInterval(s.keepAliveTimer);
    s.keepAliveTimer = setInterval(async () => {
      if (s.manualLogout || !s.client) return;
      try {
        let evalErr = null;
        const conn = typeof s.client.evaluate === 'function'
          ? await s.client.evaluate(() => (window.Store?.AppState?.state || 'CONNECTED')).catch((e) => { evalErr = e; return null; })
          : null;
        if (evalErr && /detached Frame|Target closed|Session closed|Execution context was destroyed|Protocol error/i.test(String(evalErr.message || evalErr))) {
          console.warn(`[${sessionId}] Keep-alive detected detached/closed browser frame (${evalErr.message}) — relaunching session...`);
          clearInterval(s.keepAliveTimer);
          s.status = 'RESTARTING';
          try { await s.client.kill(); } catch (_) {}
          s.client = null;
          initSession(sessionId);
          return;
        }
        if (conn === 'CONNECTED') {
          if (s.status !== 'READY') s.status = 'READY';
          s.lastActive = new Date().toISOString();
        } else if (conn && (conn === 'DISCONNECTED' || conn === 'TIMEOUT')) {
          console.log(`[${sessionId}] Keep-alive detected ${conn} — triggering gentle session restore...`);
          if (typeof s.client.refresh === 'function') await s.client.refresh().catch(() => {});
        }
      } catch (_) {}
    }, 90000);

    // Helper: Resolve WhatsApp Multi-Device @lid JIDs to real @c.us phone numbers
    async function resolveLidIfNeeded(msg) {
      try {
        const rawFrom = String(msg?.from || msg?.chatId || '');
        if (!rawFrom.endsWith('@lid')) return msg;
        let resolvedDigits = '';
        // 1. Check formattedName / verifiedName / notifyName / chat contact for phone digits
        const candidates = [
          msg?.sender?.formattedName,
          msg?.sender?.userid,
          msg?.chat?.contact?.formattedName,
          msg?.chat?.contact?.userid,
          msg?.author
        ].filter(Boolean);
        for (const cand of candidates) {
          const d = String(cand).replace(/\D/g, '');
          if (/^201[0125]\d{8}$/.test(d)) { resolvedDigits = d; break; }
          if (/^01[0125]\d{8}$/.test(d)) { resolvedDigits = '2' + d; break; }
        }
        // 2. Query OpenWA getContact / Store.Contact.getPnFromLid if still unresolved
        if (!resolvedDigits && s.client) {
          if (typeof s.client.getContact === 'function') {
            const contact = await s.client.getContact(rawFrom).catch(() => null);
            const cStr = JSON.stringify([contact?.id, contact?.formattedName, contact?.userid] || []);
            const m = cStr.match(/(?:201[0125]\d{8}|01[0125]\d{8})/);
            if (m) resolvedDigits = m[0].startsWith('01') ? '2' + m[0] : m[0];
          }
          if (!resolvedDigits && typeof s.client.evaluate === 'function') {
            const lidPn = await s.client.evaluate((lid) => {
              try {
                const c = window.Store?.Contact?.get?.(lid);
                const pn = c?.phoneNumber?._serialized || c?.phoneNumber?.user || c?.formattedUser || '';
                return String(pn);
              } catch (_) { return ''; }
            }, rawFrom).catch(() => '');
            const d = String(lidPn).replace(/\D/g, '');
            if (/^201[0125]\d{8}$/.test(d)) resolvedDigits = d;
            else if (/^01[0125]\d{8}$/.test(d)) resolvedDigits = '2' + d;
          }
        }
        if (resolvedDigits) {
          msg.originalLid = rawFrom;
          msg.from = `${resolvedDigits}@c.us`;
          msg.chatId = `${resolvedDigits}@c.us`;
        }
      } catch (_) {}
      return msg;
    }

    // Listen for incoming messages (broker group harvesting + app inbound forwarding)
    client.onMessage(async (rawMsg) => {
      s.lastActive = new Date().toISOString();
      const msg = await resolveLidIfNeeded(rawMsg);
      // Forward to the Sierra app webhook & local workflow runner (:2786/api/inbound)
      appBridge.forwardMessage(sessionId, msg, s.webhooks);
      harvesterInstance.handleIncomingMessage(sessionId, msg).catch((err) => {
        console.error(`[harvester] Error processing message on ${sessionId}:`, err.message);
      });
    });

  } catch (err) {
    console.error(`[${sessionId}] Failed to initialize:`, err.message);
    s.status = 'ERROR';
    s.error = err.message;
    // Auto-recover with exponential backoff (12s → 24s → 48s → max 120s) so lines don't spin tightly on persistent errors
    s.retryCount = (s.retryCount || 0) + 1;
    const backoffMs = Math.min(12000 * Math.pow(2, s.retryCount - 1), 120000);
    setTimeout(() => {
      if (s.status === 'ERROR') {
        console.log(`[${sessionId}] Auto-recovering session from ERROR state (attempt #${s.retryCount}, backoff ${Math.round(backoffMs / 1000)}s: ${err.message})...`);
        s.status = 'INITIALIZING';
        s.error = null;
        s.qrDataUrl = null;
        initSession(sessionId);
      }
    }, backoffMs);
  }
}

/**
 * Initialize one line on the Baileys WebSocket driver (WA_ENGINE=baileys).
 *
 * Nothing here touches Chrome: no profile lock, no browser preflight, no
 * screenshot, no wmic. The adapter owns the socket, the QR strings, the
 * exponential-backoff reconnect and the credential folder; this function keeps
 * the same session bookkeeping initSession() does for the browser engine, so
 * every route above reads the line exactly as it always did.
 */
async function initBaileysSession(sessionId) {
  const s = sessions.get(sessionId);
  if (!s) return;

  let createBaileysClient;
  try {
    ({ createBaileysClient } = require('./src/baileys-adapter'));
  } catch (err) {
    console.error(`\n[ERROR] Failed to load the Baileys driver in ${__dirname}:`, err.message);
    s.status = 'ERROR';
    s.error = `Baileys driver load failure: ${err.message}`;
    return;
  }

  if (s.client) {
    try { await s.client.kill(); } catch (_) {}
    s.client = null;
  }

  s.status = 'STARTING';
  s.error = null;
  s.qrDataUrl = null;
  s.qrAscii = null;
  s.engine = 'baileys';

  console.log(`[${sessionId}] Starting WhatsApp line on the Baileys WebSocket driver (no browser)...`);

  const client = createBaileysClient({
    sessionId,
    authBaseDir: AUTH_BASE_DIR,
    onQr: (qr) => {
      saveSessionQr(sessionId, qr);
    },
    onStateChanged: ({ status, reason }) => {
      // A manual sign-out is the only state change the operator's own request
      // may not override.
      if (s.manualLogout && status !== 'SIGNED_OUT') return;
      if (status === 'READY') {
        s.status = 'READY';
        s.retryCount = 0;
        s.qrDataUrl = null;
        s.lastActive = new Date().toISOString();
      } else if (['AWAITING_QR', 'AUTHENTICATING', 'DISCONNECTED', 'SIGNED_OUT', 'ERROR', 'STARTING'].includes(status)) {
        s.status = status;
      }
      if (reason) s.lastDisconnectReason = reason;
    },
    onLog: (level, message) => {
      const line = `[${sessionId}] [baileys] ${message}`;
      if (level === 'warn' || level === 'error') console.warn(line);
      else console.log(line);
    },
    onError: (err) => {
      console.warn(`[${sessionId}] [baileys] ${(err && err.message) || err}`);
    },
  });

  s.client = client;
  s.engineLoaded = true;

  // The same two consumers the browser engine fed: the app/runner bridge and
  // the group harvester. The adapter already emits the open-wa message shape.
  client.onMessage(async (msg) => {
    s.lastActive = new Date().toISOString();
    appBridge.forwardMessage(sessionId, msg, s.webhooks);
    harvesterInstance.handleIncomingMessage(sessionId, msg).catch((err) => {
      console.error(`[harvester] Error processing message on ${sessionId}:`, err.message);
    });
  });

  client.onStateChanged((event) => {
    const word = event && event.status ? event.status : event;
    console.log(`[${sessionId}] State changed: ${word}`);
  });

  try {
    await client.start();
    const me = await client.getMe().catch(() => null);
    if (me && me.user) {
      s.phone = me.user;
      s.pushName = me.pushname || `Line ${sessionId}`;
    }
    // A line that has not reached READY is waiting for a scan (or a pairing
    // code); that is what /pair and the admin strip should show.
    if (s.status === 'STARTING' || s.status === 'AUTHENTICATING') s.status = 'AWAITING_QR';
    s.lastActive = new Date().toISOString();
  } catch (err) {
    console.error(`[${sessionId}] Failed to initialize on Baileys:`, err.message);
    s.status = 'ERROR';
    s.error = err.message;
    s.retryCount = (s.retryCount || 0) + 1;
    const backoffMs = Math.min(12000 * Math.pow(2, s.retryCount - 1), 120000);
    setTimeout(() => {
      if (s.status === 'ERROR') {
        console.log(`[${sessionId}] Auto-recovering Baileys line (attempt #${s.retryCount}, backoff ${Math.round(backoffMs / 1000)}s)...`);
        s.status = 'INITIALIZING';
        s.error = null;
        initSession(sessionId);
      }
    }, backoffMs);
  }
}

/**
 * Sequential queue processor per session to prevent spam bans
 */
async function processQueue(sessionId) {
  const s = sessions.get(sessionId);
  if (!s || !s.client || s.status !== 'READY') return;
  if (s.isSending) {
    if (s.sendStartedAt && Date.now() - s.sendStartedAt > 30000) {
      console.warn(`[${sessionId}] Send watchdog tripped (>30s) — unlocking line`);
      s.isSending = false;
    } else {
      return;
    }
  }
  if (!s.messageQueue.length) return;

  s.isSending = true;
  s.sendStartedAt = Date.now();

  // Enforce daily send limit to safeguard account health and prevent anti-spam algorithmic penalties
  const todayStr = new Date().toISOString().slice(0, 10);
  if (s.lastSentDay !== todayStr) {
    s.sentCountToday = 0;
    s.lastSentDay = todayStr;
  }
  const maxDaily = parseInt(process.env.MAX_DAILY_MESSAGES_PER_LINE || '250', 10);
  if (s.sentCountToday >= maxDaily) {
    console.warn(`[${sessionId}] 🛑 Daily send cap reached (${s.sentCountToday}/${maxDaily}) — suppressing to protect line from ban`);
    const { resolve: resCap } = s.messageQueue.shift() || {};
    if (resCap) resCap({ ok: false, error: 'daily_send_cap_reached_safety_lock' });
    s.isSending = false;
    return;
  }

  const { chatId, text, resolve, reject, allowGroup } = s.messageQueue.shift();

  let cleanChatId = String(chatId || '').trim();
  const isGroupTarget = cleanChatId.includes('@g.us') || cleanChatId.startsWith('120363');
  if (isGroupTarget && !allowGroup) {
    console.warn(`[${sessionId}] 🛑 Safety guard: blocked send to group/invalid recipient ${chatId}`);
    resolve({ ok: false, error: 'blocked_group_recipient_safety_guard' });
    s.isSending = false;
    return;
  }

  let formattedChatId = cleanChatId;
  let resolvedTargetJid = cleanChatId;

  if (isGroupTarget) {
    formattedChatId = cleanChatId.endsWith('@g.us') ? cleanChatId : `${cleanChatId}@g.us`;
    resolvedTargetJid = formattedChatId;
  } else {
    // Normalize chatId to standard WhatsApp format (digits only before @c.us)
    let userPortion = cleanChatId.includes('@') ? cleanChatId.split('@')[0] : cleanChatId;
    let digits = userPortion.replace(/[^\d]/g, '');
    while (digits.startsWith('00')) digits = digits.slice(2);

    // Auto-cure common Egyptian number representations (Excel/User input):
    // 202010... (duplicate 20) -> 2010...
    if (/^20201[0125]\d{8}$/.test(digits)) digits = digits.slice(2);
    // 22010... (duplicate 2) -> 2010...
    else if (/^2201[0125]\d{8}$/.test(digits)) digits = digits.slice(1);
    // 20010... (duplicate 0) -> 2010...
    else if (/^2001[0125]\d{8}$/.test(digits)) digits = '20' + digits.slice(3);
    // 01[0125]xxxxxxxx (11 digits local Egyptian) -> 201xxxxxxxx
    else if (/^01[0125]\d{8}$/.test(digits)) digits = '20' + digits.slice(1);
    // 1[0125]xxxxxxxx (10 digits Excel stripped 0) -> 201xxxxxxxx
    else if (/^1[0125]\d{8}$/.test(digits)) digits = '20' + digits;

    if (!digits || digits.length < 8 || digits.length > 15) {
      console.warn(`[${sessionId}] 🛑 Safety guard: unusable phone digits "${digits}" from input "${chatId}"`);
      resolve({ ok: false, error: `invalid_recipient_phone: "${chatId}"` });
      s.isSending = false;
      return;
    }

    formattedChatId = `${digits}@c.us`;
    resolvedTargetJid = formattedChatId;

    // Pre-flight check: if number does not exist on WhatsApp, reject immediately without wasting 25s
    if (typeof s.client.checkNumberStatus === 'function') {
      try {
        const chk = await s.client.checkNumberStatus(formattedChatId);
        if (chk && (chk.status === 404 || chk.numberExists === false || chk.canReceiveMessage === false)) {
          console.warn(`[${sessionId}] Recipient ${formattedChatId} does not exist on WhatsApp (checkNumberStatus 404)`);
          resolve({ ok: false, error: 'number_not_registered_on_whatsapp', permanent: true });
          s.isSending = false;
          return;
        }
        if (chk && chk.id) {
          resolvedTargetJid = typeof chk.id === 'string' ? chk.id : (chk.id._serialized || formattedChatId);
        }
      } catch (chkErr) {
        if (/detached Frame|Target closed|Session closed|Protocol error/i.test(String(chkErr?.message || ''))) {
          console.warn(`[${sessionId}] Browser frame detached during checkNumberStatus — restarting ${sessionId}...`);
          s.status = 'RESTARTING';
          s.isSending = false;
          setTimeout(() => initSession(sessionId), 500);
          reject(new Error(`Session ${sessionId} browser frame detached — restarting line`));
          return;
        }
      }
    }
  }

  try {
    const canEval = typeof s.client.evaluate === 'function';
    let res = null;

    // 0. Ensure live WAPI.sendMessage & Store.Chat.prototype.sendMessage are patched in the page
    //    AND pre-open the recipient chat visibly in the WhatsApp Web UI so the operator sees it live.
    if (canEval) {
      await s.client.evaluate(async ({ cId, rJid }) => {
        try {
          const realSendFn = (typeof require === 'function' && require('WAWebSendTextMsgChatAction')?.sendTextMsgToChat)
            ? require('WAWebSendTextMsgChatAction').sendTextMsgToChat
            : window.Store?.SendTextMsgToChat;
          if (realSendFn && window.Store) {
            window.Store.SendTextMsgToChat = realSendFn;
            if (window.Store.Chat && window.Store.Chat.modelClass) {
              window.Store.Chat.modelClass.prototype.sendMessage = function () {
                return realSendFn(this, ...arguments);
              };
            }
          }
          if (window.WAPI) {
            const customSendMessage = async function (id, message) {
              /* Not a contact */
              if (id === 'status@broadcast') return 'Not able to send message to broadcast';
              const widInput = (window.Store && window.Store.WidFactory && window.Store.WidFactory.createWid)
                ? window.Store.WidFactory.createWid(id)
                : id;
              let resolvedWid = widInput;
              try {
                if (window.Store && window.Store.WapQuery && typeof window.Store.WapQuery.queryExist === 'function') {
                  const q = await Promise.race([
                    window.Store.WapQuery.queryExist(widInput),
                    new Promise((r) => setTimeout(() => r(null), 5000))
                  ]).catch(() => null);
                  if (q && (q.wid || q.jid)) resolvedWid = q.wid || q.jid;
                }
              } catch (_) {}
              const resolvedIdStr = (resolvedWid && resolvedWid._serialized) ? resolvedWid._serialized : String(id);
              let chat = (window.Store && window.Store.Chat && window.Store.Chat.get)
                ? (window.Store.Chat.get(resolvedIdStr) || window.Store.Chat.get(id))
                : window.WAPI.getChat(id);
              if (!chat && typeof require === 'function') {
                try {
                  const fc = require('WAWebFindChatAction');
                  if (fc && typeof fc.findOrCreateLatestChat === 'function') {
                    const r = await fc.findOrCreateLatestChat(resolvedWid).catch(() => null);
                    if (r) chat = r.chat || r;
                  }
                } catch (_) {}
              }
              if (!chat) chat = window.WAPI.getChat(resolvedIdStr) || window.WAPI.getChat(id);
              if (chat !== undefined && chat !== null) {
                try {
                  const cmd = (typeof require === 'function' ? require('WAWebCmd')?.Cmd : null) || (window.Store && window.Store.Cmd);
                  if (cmd && typeof cmd.openChatBottom === 'function') {
                    await Promise.resolve(cmd.openChatBottom({ chat })).catch(() => Promise.resolve(cmd.openChatBottom(chat)).catch(() => null));
                  }
                } catch (_) {}
                const sendFn = (typeof require === 'function' && require('WAWebSendTextMsgChatAction')?.sendTextMsgToChat)
                  ? require('WAWebSendTextMsgChatAction').sendTextMsgToChat
                  : window.Store?.SendTextMsgToChat;
                if (typeof sendFn === 'function') {
                  await Promise.race([
                    Promise.resolve(sendFn(chat, message)),
                    new Promise((r) => setTimeout(r, 3000))
                  ]);
                  await new Promise((r) => setTimeout(r, 400));
                }
                const jidStr = (chat.id && chat.id._serialized) ? chat.id._serialized : (String(resolvedIdStr).includes('@') ? String(resolvedIdStr) : (String(resolvedIdStr) + '@c.us'));
                const msgModels = (chat.msgs && (chat.msgs._models || chat.msgs.models)) || [];
                const lastModelKey = msgModels.length > 0 ? (msgModels[msgModels.length - 1]?.id?._serialized) : null;
                const rawKey = lastModelKey || (chat.lastReceivedKey && chat.lastReceivedKey._serialized) || (`true_${jidStr}_${Date.now()}`);
                return /^(true|false)_[^\s_]+@[^\s_]+_[^\s]+$/.test(rawKey) ? rawKey : `true_${jidStr}_${Date.now()}`;
              }
              return false;
            };
            window.WAPI = Object.assign({}, window.WAPI, { sendMessage: customSendMessage });
          }
          // Pre-open chat in UI before typing delay so operator sees conversation open & type live
          const widInput = window.Store?.WidFactory?.createWid ? window.Store.WidFactory.createWid(cId) : cId;
          let targetWid = widInput;
          if (window.Store?.WapQuery?.queryExist) {
            const q = await Promise.race([
              window.Store.WapQuery.queryExist(widInput),
              new Promise((r) => setTimeout(() => r(null), 4000))
            ]).catch(() => null);
            if (q && (q.wid || q.jid)) targetWid = q.wid || q.jid;
          }
          let chat = window.Store?.Chat?.get?.(targetWid?._serialized || rJid || cId);
          if (!chat && typeof require === 'function') {
            try {
              const fc = require('WAWebFindChatAction');
              if (fc && typeof fc.findOrCreateLatestChat === 'function') {
                const resChat = await fc.findOrCreateLatestChat(targetWid).catch(() => null);
                if (resChat) chat = resChat.chat || resChat;
              }
            } catch (_) {}
          }
          if (chat) {
            const cmd = (typeof require === 'function' ? require('WAWebCmd')?.Cmd : null) || (window.Store && window.Store.Cmd);
            if (cmd && typeof cmd.openChatBottom === 'function') {
              await Promise.resolve(cmd.openChatBottom({ chat })).catch(() => Promise.resolve(cmd.openChatBottom(chat)).catch(() => null));
            }
          }
        } catch (_) {}
      }, { cId: formattedChatId, rJid: resolvedTargetJid }).catch(() => {});
    }

    // ── Human Stealth Emulation ──────────────────────────────────────
    // 1. Mark chat as seen (simulates opening conversation like a real user)
    try {
      if (typeof s.client.sendSeen === 'function') {
        await s.client.sendSeen(formattedChatId).catch(() => {});
      }
    } catch (_) {}

    // 2. Simulate typing presence (WhatsApp 'composing' chat state)
    try {
      if (typeof s.client.simulateTyping === 'function') {
        await s.client.simulateTyping(formattedChatId, true).catch(() => {});
      }
    } catch (_) {}

    // 3. Natural human typing delay with randomized jitter proportional to message length
    const typingDuration = isGroupTarget
      ? (500 + Math.floor(Math.random() * 600))
      : Math.min(3000, Math.max(1000, Math.floor(String(text).length * 15) + Math.floor(Math.random() * 500)));
    await new Promise((r) => setTimeout(r, typingDuration));

    // 4. End typing presence before dispatch
    try {
      if (typeof s.client.simulateTyping === 'function') {
        await s.client.simulateTyping(formattedChatId, false).catch(() => {});
      }
    } catch (_) {}

    try {
      res = await Promise.race([
        s.client.sendText(formattedChatId, text),
        new Promise((_, rej) => setTimeout(() => rej(new Error('client.sendText slow (>25s)')), 25000))
      ]);
    } catch (sendErr) {
      if (/could not confirm the result|may have been sent/i.test(String(sendErr?.message || ''))) {
        console.warn(`[${sessionId}] sendText unconfirmed acknowledgement (message sent): ${sendErr.message}`);
        res = `true_${formattedChatId}_${Date.now()}`;
      } else if (canEval) {
        console.log(`[${sessionId}] Attempting direct WAPI.sendMessage evaluate fallback for ${formattedChatId}...`);
        try {
          res = await Promise.race([
            s.client.evaluate(async ({ id, msg }) => {
              if (window.WAPI && typeof window.WAPI.sendMessage === 'function') {
                const wRes = await window.WAPI.sendMessage(id, msg);
                if (wRes && wRes !== 'Not a contact' && typeof wRes === 'string') return wRes;
              }
              return null;
            }, { id: formattedChatId, msg: text }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('WAPI evaluate timeout (>15s)')), 15000))
          ]);
        } catch (wapiErr) {
          console.warn(`[${sessionId}] WAPI evaluate fallback failed:`, wapiErr.message);
        }
      }
      if (!res) throw sendErr;
    }
    s.totalSent += 1;
    s.sentCountToday = (s.sentCountToday || 0) + 1;
    s.lastActive = new Date().toISOString();
    resolve({ ok: true, data: { messageId: res, status: 'sent', session: sessionId, targetJid: resolvedTargetJid } });
  } catch (err) {
    if (err && err.message && /detached Frame|Target closed|Session closed|Protocol error/i.test(err.message)) {
      console.warn(`[${sessionId}] Browser frame detached during send — restarting ${sessionId}...`);
      s.status = 'RESTARTING';
      setTimeout(() => initSession(sessionId), 500);
      reject(new Error(`Session ${sessionId} browser frame detached — restarting line`));
    } else {
      const isUnregistered = err && err.message && (
        err.message.includes("not_registered") ||
        err.message.includes("numberExists:false")
      );
      if (isUnregistered) {
        console.warn(`[${sessionId}] Recipient ${chatId} has no active WhatsApp account: ${err.message}`);
        resolve({ ok: false, error: 'number_not_registered_on_whatsapp', permanent: true });
      } else {
        reject(err);
      }
    }
  } finally {
    s.sendStartedAt = 0;
    // 3-5 second human jitter between sends per line
    const jitterMs = 3000 + Math.floor(Math.random() * 2000);
    setTimeout(() => {
      s.isSending = false;
      processQueue(sessionId);
    }, jitterMs);
  }
}

/**
 * Staggered spin-up of all 8 sessions
 */
async function startAllSessions() {
  console.log(`\n[Sierra Estates] Initializing ${SESSION_IDS.length} WhatsApp lines in staggered sequence...`);
  for (let i = 0; i < SESSION_IDS.length; i++) {
    const id = SESSION_IDS[i];
    initSession(id);
    // Stagger 6.5 seconds between browser launches to keep CPU and disk quiet
    if (i < SESSION_IDS.length - 1) {
      await new Promise(r => setTimeout(r, 6500));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Express HTTP Gateway API
// ─────────────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Capture the last public (tunnel) origin so /pair links and the pair-link QR
// can point back to this worker from the outside world (phones, admin console).
let publicPairBaseUrl = null;
app.use((req, res, next) => {
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const proto = req.headers['x-forwarded-proto'] || (req.headers['cf-ray'] || req.headers['cf-connecting-ip'] ? 'https' : req.protocol);
    if (host && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(host))) {
      publicPairBaseUrl = `${proto}://${host}`;
    }
  } catch (_) {}
  next();
});

app.use(checkAuth);

/**
 * Chrome-only routes under the WebSocket engine.
 *
 * Screenshots, page-store scans and the evaluate-based harvesters exist because
 * the browser engine exposes a WhatsApp Web page to read. Baileys has no page,
 * so these answer 501 with the engine named — a clean JSON answer a caller can
 * show — instead of a TypeError from a missing page object.
 */
app.use((req, res, next) => {
  if (!isBaileysEngine()) return next();
  const hit = CHROME_ONLY_ROUTES.find((route) => route.re.test(String(req.path || '')));
  if (!hit) return next();
  return res.status(501).json({
    ok: false,
    error: 'chrome_engine_required',
    engine: WA_ENGINE,
    feature: hit.feature,
    message:
      'This route drives WhatsApp Web inside a browser. It is not available while WA_ENGINE=baileys; ' +
      'start the station with WA_ENGINE=openwa to use it.',
  });
});

/**
 * GET /api/health
 */
app.get('/api/health', (req, res) => {
  const activeCount = Array.from(sessions.values()).filter(s => s.status === 'READY').length;
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    engine: WA_ENGINE,
    totalSessions: SESSION_IDS.length,
    activeSessions: activeCount,
    browser: describeBrowser(),
    cairoTime: new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'full', timeStyle: 'medium' }).format(new Date())
  });
});

/**
 * GET /api/sessions — compatible with GatewayClient.resolvePool()
 */
app.get('/api/sessions', (req, res) => {
  const isHeadless = process.env.HEADLESS === 'true';
  const isPersistent = process.env.WA_PERSIST_SESSIONS !== 'false';
  const list = Array.from(sessions.values()).map(s => ({
    id: s.id,
    name: s.name,
    status: s.status === 'READY' ? 'ready' : (s.status === 'AWAITING_QR' ? 'scan_qr' : s.status.toLowerCase()),
    phone: s.phone,
    pushName: s.pushName || s.name,
    lastActive: s.lastActive,
    engineLoaded: s.engineLoaded,
    totalSent: s.totalSent,
    sentCountToday: s.sentCountToday || 0,
    hasQr: Boolean(s.qrDataUrl),
    relinkRequired: s.status === 'AWAITING_QR' || s.status === 'ERROR' || s.status === 'SIGNED_OUT',
    headless: isHeadless,
    persistent: isPersistent,
    error: s.error
  }));
  res.json(list);
});

/**
 * GET /api/sessions/owner-contacts/all & /api/contacts/owners
 * Extracts all contacts & chats containing owner/مالك across all ready lines
 */
app.get(['/api/sessions/owner-contacts/all', '/api/contacts/owners'], async (req, res) => {
  const readySessions = Array.from(sessions.values()).filter((s) => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ ok: false, error: 'No ready WhatsApp sessions' });
  }

  const allFound = [];

  for (const s of readySessions) {
    if (typeof s.client.evaluate !== 'function') continue;
    try {
      const extracted = await s.client.evaluate(() => {
        try {
          const store = window.Store;
          if (!store) return [];
          const out = [];
          const seen = new Set();
          const ownerRe = /owner|اونر|أونر|مالك/i;

          function cleanDigits(val) {
            if (!val) return '';
            let d = String(val).replace(/[^\d٠١٢٣٤٥٦٧٨٩]/g, '');
            d = d.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (x) => '٠١٢٣٤٥٦٧٨٩'.indexOf(x));
            if (d.startsWith('20') && d.length === 12) d = '0' + d.slice(2);
            if (d.startsWith('0020') && d.length === 14) d = '0' + d.slice(4);
            return d;
          }

          // 1. Scan store.Contact
          const contacts = store.Contact
            ? (typeof store.Contact.getModelsArray === 'function' ? store.Contact.getModelsArray() : (store.Contact._models || store.Contact.models || []))
            : [];

          for (const c of contacts) {
            if (!c) continue;
            const id = String(c.id?._serialized || c.id || '');
            if (c.isGroup || id.endsWith('@g.us')) continue;
            const name = String(c.name || c.formattedTitle || c.formattedName || '').trim();
            const push = String(c.pushname || '').trim();
            const isMatch = ownerRe.test(name) || ownerRe.test(push);
            if (!isMatch) continue;

            const rawNum = c.phoneNumber?._serialized || c.phoneNumber?.user || c.userid || (id.endsWith('@c.us') ? id.replace('@c.us', '') : '');
            const digits = cleanDigits(rawNum);
            const key = digits || id;
            if (seen.has(key)) continue;
            seen.add(key);

            out.push({
              id,
              name: name || push || 'Unknown Owner',
              pushname: push,
              phone: digits,
              isMyContact: Boolean(c.isMyContact),
              source: 'contact_book'
            });
          }

          // 2. Scan store.Chat
          const chats = store.Chat
            ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
            : [];

          for (const ch of chats) {
            if (!ch || ch.isGroup) continue;
            const id = String(ch.id?._serialized || ch.id || '');
            if (!id.endsWith('@c.us') && !id.endsWith('@lid')) continue;
            const cObj = ch.contact || (store.Contact?.get ? store.Contact.get(id) : null);
            const chatName = String(ch.name || ch.formattedTitle || cObj?.name || cObj?.formattedTitle || '').trim();
            const push = String(cObj?.pushname || '').trim();
            const isMatch = ownerRe.test(chatName) || ownerRe.test(push);
            if (!isMatch) continue;

            const rawNum = cObj?.phoneNumber?._serialized || cObj?.phoneNumber?.user || cObj?.userid || (id.endsWith('@c.us') ? id.replace('@c.us', '') : '');
            const digits = cleanDigits(rawNum);
            const key = digits || id;
            if (seen.has(key)) continue;
            seen.add(key);

            let lastMsg = '';
            let lastTs = Number(ch.t || 0);
            try {
              const msgs = ch.msgs
                ? (typeof ch.msgs.getModelsArray === 'function' ? ch.msgs.getModelsArray() : (ch.msgs._models || ch.msgs.models || []))
                : [];
              if (msgs.length > 0) {
                const lm = msgs[msgs.length - 1];
                lastMsg = String(lm?.caption || lm?.body || '').trim().slice(0, 150);
                if (Number(lm?.t || 0) > 0) lastTs = Number(lm.t);
              }
            } catch (_) {}

            out.push({
              id,
              name: chatName || push || 'Unknown Owner',
              pushname: push,
              phone: digits,
              isMyContact: Boolean(cObj?.isMyContact),
              lastActive: lastTs > 0 ? new Date(lastTs * 1000).toISOString() : null,
              lastMessage: lastMsg,
              source: 'chat'
            });
          }

          return out;
        } catch (e) {
          return [];
        }
      });

      if (Array.isArray(extracted)) {
        for (const item of extracted) {
          allFound.push({
            ...item,
            lineId: s.id,
            linePhone: s.phone ? `+${String(s.phone).replace(/^\+/, '')}` : null,
            linePushName: s.pushName || null,
          });
        }
      }
    } catch (lineErr) {
      console.warn(`[${s.id}] Owner contacts extraction error:`, lineErr.message);
    }
  }

  res.json({ ok: true, total: allFound.length, contacts: allFound });
});

function resolveSession(id) {
  if (sessions.has(id)) return sessions.get(id);
  return sessions.get('line-1') || Array.from(sessions.values())[0];
}

/**
 * GET /api/sessions/:sessionId — compatible with GatewayClient.status()
 */
app.get('/api/sessions/:sessionId', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: `Session not found` });
  res.json({
    id: s.id,
    name: s.name,
    status: s.status === 'READY' ? 'ready' : (s.status === 'AWAITING_QR' ? 'scan_qr' : s.status.toLowerCase()),
    phone: s.phone,
    pushName: s.pushName,
    lastActive: s.lastActive,
    engineLoaded: s.engineLoaded,
    hasQr: Boolean(s.qrDataUrl),
    qrDataUrl: s.qrDataUrl,
    relinkRequired: s.status === 'AWAITING_QR' || s.status === 'ERROR' || s.status === 'SIGNED_OUT',
    headless: process.env.HEADLESS === 'true',
    persistent: process.env.WA_PERSIST_SESSIONS !== 'false',
    error: s.error
  });
});

/**
 * GET /api/groups — Lists all active WhatsApp groups across all ready sessions
 */
app.get('/api/groups', async (req, res) => {
  const readySessions = Array.from(sessions.values()).filter(s => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.json({ ok: false, message: 'No ready WhatsApp sessions available yet', groups: [] });
  }
  const allGroups = [];
  for (const s of readySessions) {
    try {
      let groups = [];
      if (typeof s.client.evaluate === 'function') {
        groups = await s.client.evaluate((sid) => {
          const store = window.Store;
          const allChats = store && store.Chat
            ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
            : [];
          return allChats
            .filter(c => c && (c.isGroup || String(c.id?._serialized || c.id || '').endsWith('@g.us')))
            .map(c => ({
              sessionId: sid,
              id: c.id?._serialized || c.id,
              name: c.name || c.formattedTitle || c.contact?.name || 'Unknown Group',
              parentGroup: c.groupMetadata?.parentGroup?._serialized || c.parentGroup?._serialized || null,
              unreadCount: c.unreadCount || 0
            }));
        }, s.id).catch(() => []);
      }
      if (!groups || !groups.length) {
        const chats = await s.client.getAllChats();
        groups = (chats || []).filter(c => c && (c.isGroup || String(c.id?._serialized || c.id || '').endsWith('@g.us'))).map(c => ({
          sessionId: s.id,
          id: c.id?._serialized || c.id,
          name: c.name || c.formattedTitle || 'Unknown Group',
          unreadCount: c.unreadCount || 0
        }));
      }
      allGroups.push(...groups);
    } catch (err) {
      console.warn(`[${s.id}] Failed to list groups:`, err.message);
    }
  }
  res.json({ ok: true, count: allGroups.length, groups: allGroups });
});

/**
 * POST /api/scrape-named-groups — Scrapes target groups by name keywords across ready sessions
 */
app.get('/api/debug-chat/:sessionId/:groupId', async (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s || !s.client) return res.json({ ok: false, error: 'no_client' });
  try {
    let msgs = [];
    if (typeof s.client.getAllMessages === 'function') {
      msgs = await s.client.getAllMessages(req.params.groupId).catch(e => ({ error: e.message }));
    }
    let evalTest = null;
    if (typeof s.client.evaluate === 'function') {
      evalTest = await s.client.evaluate(async (gid) => {
        const store = window.Store;
        let chat = null;
        let resolvedJid = gid;
        try {
          if (store && store.WapQuery && typeof store.WapQuery.queryExist === 'function') {
            const q = await store.WapQuery.queryExist(gid).catch(() => null);
            if (q && q.jid) resolvedJid = q.jid._serialized || q.jid;
          }
        } catch (_) {}
        const allChats = store && store.Chat
          ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
          : [];
        if (store && store.Chat) {
          if (typeof store.Chat.get === 'function') {
            chat = store.Chat.get(gid) || store.Chat.get(resolvedJid);
          }
          if (!chat && Array.isArray(allChats)) {
            chat = allChats.find(c => c && (c.id?._serialized === gid || c.id?._serialized === resolvedJid || c.historyChatId?._serialized === gid));
          }
        }
        let msgCount = 0;
        let lastMsg = null;
        if (chat) {
          const mArr = chat.msgs ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || [])) : [];
          msgCount = mArr.length;
          if (msgCount > 0) {
            const lm = mArr[msgCount - 1];
            lastMsg = { id: lm.id?._serialized, body: (lm.body || lm.caption || '').slice(0, 120), t: lm.t, ack: lm.ack };
          }
        }
        return {
          currentUrl: window.location.href,
          buttons: Array.from(document.querySelectorAll('button, div[role="button"], span[role="button"]')).map(b => (b.innerText || b.textContent || '').trim()).filter(Boolean).slice(0, 20),
          modalText: document.querySelector('[role="dialog"], [data-animate-modal-popup="true"]')?.innerText || null,
          hasChat: Boolean(chat),
          chatId: chat ? (chat.id?._serialized || chat.id) : null,
          resolvedJid,
          chatTitle: chat ? (chat.name || chat.formattedTitle) : null,
          msgCount,
          lastMsg,
          totalChatModels: Array.isArray(allChats) ? allChats.length : 0
        };
      }, req.params.groupId).catch(e => ({ error: e.message }));
    }
    res.json({ ok: true, msgsType: Array.isArray(msgs) ? `array(${msgs.length})` : typeof msgs, msgsSample: Array.isArray(msgs) ? msgs.slice(-2) : msgs, evalTest });
  } catch (err) {
    res.json({ ok: false, error: err.message });
  }
});

app.post('/api/scrape-named-groups', async (req, res) => {
  const queries = (req.body && Array.isArray(req.body.queries)) ? req.body.queries : ['data', 'داتا ايمان', 'ايمان'];
  const limitPerGroup = Math.min(1000, Math.max(50, parseInt(req.body?.limit || '500', 10)));
  const readySessions = Array.from(sessions.values()).filter(s => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ ok: false, error: 'No ready WhatsApp sessions connected' });
  }

  const results = {
    searchedQueries: queries,
    matchedGroups: [],
    totalMessagesScraped: 0,
    unitsHarvested: 0
  };

  const withTimeout = (p, ms, fb) => Promise.race([
    Promise.resolve(p).catch(() => fb),
    new Promise((resolve) => setTimeout(() => resolve(fb), ms)),
  ]);

  for (const s of readySessions) {
    try {
      let groups = [];
      if (typeof s.client.evaluate === 'function') {
        groups = await withTimeout(s.client.evaluate(() => {
          const store = window.Store;
          const allChats = store && store.Chat
            ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
            : [];
          return allChats
            .filter(c => c && (c.isGroup || String(c.id?._serialized || c.id || '').endsWith('@g.us')))
            .map(c => ({
              id: c.id?._serialized || c.id,
              name: c.name || c.formattedTitle || c.contact?.name || '',
              parentGroup: c.groupMetadata?.parentGroup?._serialized || c.parentGroup?._serialized || null
            }));
        }), 8000, []);
      }
      if (!groups || !groups.length) {
        const chats = await withTimeout(s.client.getAllChats(), 12000, []);
        groups = (chats || []).filter(c => c && (c.isGroup || String(c.id?._serialized || c.id || '').endsWith('@g.us')));
      }
      for (const group of groups) {
        const groupName = String(group.name || group.formattedTitle || '').trim();
        const groupId = group.id?._serialized || group.id;
        const lowerName = groupName.toLowerCase();
        const matches = queries.some(q => lowerName.includes(String(q).toLowerCase()));
        if (!matches) continue;

        results.matchedGroups.push({ sessionId: s.id, groupId, groupName });
        console.log(`[scrape] Found target group "${groupName}" (${groupId}) on session ${s.id}! Fetching messages...`);

        let msgs = [];
        try {
          if (typeof s.client.evaluate === 'function') {
            msgs = await withTimeout(s.client.evaluate(async (gid) => {
              try {
                const store = window.Store;
                if (!store || !store.Chat) return [];
                const allChats = typeof store.Chat.getModelsArray === 'function'
                  ? store.Chat.getModelsArray()
                  : (store.Chat._models || store.Chat.models || []);
                const chat = (typeof store.Chat.get === 'function' ? store.Chat.get(gid) : null) ||
                             allChats.find(c => c && (c.id?._serialized === gid || c.id === gid));
                if (chat) {
                  try {
                    const cmdMod = typeof window.require === 'function' ? window.require('WAWebCmd') : null;
                    if (cmdMod && cmdMod.Cmd && typeof cmdMod.Cmd.openChatBottom === 'function') {
                      await cmdMod.Cmd.openChatBottom({ chat });
                    } else if (store.Cmd && typeof store.Cmd.openChatBottom === 'function') {
                      await store.Cmd.openChatBottom(chat);
                    }
                  } catch (_) {}
                  await new Promise(r => setTimeout(r, 800));
                  try {
                    const loadMod = typeof window.require === 'function' ? window.require('WAWebChatLoadMessages') : null;
                    if (loadMod && typeof loadMod.loadEarlierMsgs === 'function') {
                      for (let k = 0; k < 3; k++) {
                        await loadMod.loadEarlierMsgs(chat).catch(() => null);
                        await new Promise(r => setTimeout(r, 350));
                      }
                    }
                  } catch (_) {}
                  const models = chat.msgs
                    ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || []))
                    : [];
                  return models.map(m => {
                    const rawCaption = typeof m.caption === 'string' ? m.caption.trim() : '';
                    const rawBody = typeof m.body === 'string' ? m.body.trim() : '';
                    const isBase64Thumb = rawBody.startsWith('/9j/') || rawBody.startsWith('iVBOR') || (m.type && m.type !== 'chat' && rawBody.length > 300 && !rawBody.includes(' '));
                    const cleanText = rawCaption || (isBase64Thumb ? '' : rawBody);
                    return {
                      id: m.id?._serialized || m.id,
                      body: cleanText,
                      type: m.type || 'chat',
                      t: m.t,
                      from: m.from?._serialized || m.from,
                      author: m.author?._serialized || m.author || m.from?._serialized || m.from,
                      sender: {
                        id: m.author?._serialized || m.from?._serialized,
                        pushname: m.senderObj?.pushname || m.sender?.pushname || m.notifyName || m.pushname || ''
                      }
                    };
                  });
                }
              } catch (_) {}
              return [];
            }, groupId), 12000, []);
          }
        } catch (mErr) {
          console.warn(`[scrape] Error fetching messages for ${groupName}:`, mErr.message);
        }

        if (Array.isArray(msgs)) {
          const slice = msgs.slice(-limitPerGroup);
          results.totalMessagesScraped += slice.length;
          console.log(`[scrape] Retrieved ${slice.length} messages from "${groupName}"`);
          for (const m of slice) {
            try {
              const harvested = await harvesterInstance.handleIncomingMessage(s.id, m);
              if (harvested) results.unitsHarvested++;
            } catch (_) {}
          }
        }
      }
    } catch (err) {
      console.warn(`[${s.id}] Group scraping error:`, err.message);
    }
  }

  res.json({ ok: true, results });
});

/**
 * POST /api/harvester/scrape-archived — 45-Day Archived Real Estate Groups Harvester
 * Scans archived group chats (`chat.archive === true`) across all READY sessions,
 * paginating earlier messages within the lookback window (`days`, default 45)
 * and passing every listing into harvesterInstance → Supabase / Map / RAG.
 */
app.post('/api/harvester/scrape-archived', async (req, res) => {
  const days = Math.min(90, Math.max(1, parseInt(String(req.body?.days ?? '45'), 10) || 45));
  const maxPages = Math.min(25, Math.max(2, parseInt(String(req.body?.maxPages ?? '12'), 10) || 12));
  const maxGroups = Math.min(150, Math.max(1, parseInt(String(req.body?.maxGroups ?? '40'), 10) || 40));
  const limitPerGroup = Math.min(1500, Math.max(100, parseInt(String(req.body?.limit ?? '600'), 10) || 600));
  const includeAll = req.body?.includeAllArchivedGroups !== false;
  const queries = Array.isArray(req.body?.queries) && req.body.queries.length
    ? req.body.queries.map((q) => String(q).toLowerCase())
    : ['عقار', 'شقق', 'فيلات', 'فيلا', 'تجمع', 'كمبوند', 'مدينتي', 'الرحاب', 'هايد', 'ميفيدا', 'real estate', 'broker', 'owner', 'سوق', 'داتا', 'data'];

  const cutoffTs = Math.floor(Date.now() / 1000) - (days * 86400);
  const readySessions = Array.from(sessions.values()).filter((s) => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ ok: false, error: 'No ready WhatsApp sessions connected (scan QR at :2785)' });
  }

  const withTimeout = (p, ms, fb) => Promise.race([
    Promise.resolve(p).catch(() => fb),
    new Promise((resolve) => setTimeout(() => resolve(fb), ms)),
  ]);

  const seenMsgIds = new Set();
  const seenGroupIds = new Set();
  const results = {
    days,
    cutoffIso: new Date(cutoffTs * 1000).toISOString(),
    scannedGroups: 0,
    messagesInWindow: 0,
    unitsHarvested: 0,
    groups: [],
  };

  for (const s of readySessions) {
    if (typeof s.client.evaluate !== 'function') continue;
    try {
      const archivedGroups = await withTimeout(s.client.evaluate(() => {
        const store = window.Store;
        const allChats = store && store.Chat
          ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
          : [];
        return allChats
          .filter((c) => {
            if (!c || !c.archive) return false;
            const idStr = String(c.id?._serialized || c.id || '');
            return Boolean(c.isGroup || idStr.endsWith('@g.us'));
          })
          .map((c) => ({
            id: c.id?._serialized || c.id,
            name: c.name || c.formattedTitle || c.contact?.name || '',
            t: Number(c.t || 0),
          }));
      }), 10000, []);

      archivedGroups.sort((a, b) => (b.t || 0) - (a.t || 0));

      for (const group of archivedGroups) {
        if (results.scannedGroups >= maxGroups) break;
        if (!group || !group.id || seenGroupIds.has(group.id)) continue;
        if (group.t > 0 && group.t < cutoffTs) continue;
        const gName = String(group.name || '').trim();
        const nameLower = gName.toLowerCase();
        if (!includeAll && !queries.some((q) => nameLower.includes(q))) continue;
        seenGroupIds.add(group.id);
        results.scannedGroups += 1;

        const msgs = await withTimeout(s.client.evaluate(async ({ gid, cutSec, pages }) => {
          try {
            const store = window.Store;
            if (!store || !store.Chat) return [];
            const allChats = typeof store.Chat.getModelsArray === 'function'
              ? store.Chat.getModelsArray()
              : (store.Chat._models || store.Chat.models || []);
            const chat = (typeof store.Chat.get === 'function' ? store.Chat.get(gid) : null)
              || allChats.find((c) => c && (c.id?._serialized === gid || c.id === gid));
            if (!chat) return [];
            // Hydrate unopened archived chats on newly-paired Multi-Device profiles
            const initialModels = chat.msgs
              ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || []))
              : [];
            if (initialModels.length <= 1) {
              try {
                const cmdMod = typeof window.require === 'function' ? window.require('WAWebCmd') : null;
                if (cmdMod && cmdMod.Cmd && typeof cmdMod.Cmd.openChatBottom === 'function') {
                  await cmdMod.Cmd.openChatBottom({ chat }).catch(() => null);
                } else if (store.Cmd && typeof store.Cmd.openChatBottom === 'function') {
                  await store.Cmd.openChatBottom(chat).catch(() => null);
                }
                await new Promise((r) => setTimeout(r, 450));
              } catch (_) {}
            }
            try {
              const loadMod = typeof window.require === 'function' ? window.require('WAWebChatLoadMessages') : null;
              if (loadMod && typeof loadMod.loadEarlierMsgs === 'function') {
                for (let k = 0; k < pages; k++) {
                  const cur = chat.msgs ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : []) : [];
                  const oldestTs = cur.reduce((min, m) => (Number(m.t || 0) > 0 && Number(m.t) < min ? Number(m.t) : min), Infinity);
                  if (oldestTs !== Infinity && oldestTs < cutSec) break;
                  const loaded = await loadMod.loadEarlierMsgs(chat).catch(() => null);
                  if (!loaded) break;
                  await new Promise((r) => setTimeout(r, 300));
                }
              }
            } catch (_) {}

            const models = chat.msgs
              ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || []))
              : [];
            return models
              .filter((m) => {
                const ts = Number(m.t || 0);
                return ts === 0 || ts >= cutSec;
              })
              .map((m) => {
                const rawCaption = typeof m.caption === 'string' ? m.caption.trim() : '';
                const rawBody = typeof m.body === 'string' ? m.body.trim() : '';
                const isBase64Thumb = rawBody.startsWith('/9j/') || rawBody.startsWith('iVBOR') || (m.type && m.type !== 'chat' && rawBody.length > 300 && !rawBody.includes(' '));
                const cleanText = rawCaption || (isBase64Thumb ? '' : rawBody);
                return {
                  id: m.id?._serialized || m.id,
                  body: cleanText,
                  type: m.type || 'chat',
                  t: Number(m.t || 0),
                  from: gid,
                  chatId: gid,
                  chatName: chat.name || chat.formattedTitle || '',
                  isGroupMsg: true,
                  author: m.author?._serialized || m.author || gid,
                  sender: {
                    id: m.author?._serialized || gid,
                    pushname: m.senderObj?.pushname || m.sender?.pushname || m.notifyName || m.pushname || '',
                  },
                };
              });
          } catch (_) {
            return [];
          }
        }, { gid: group.id, cutSec: cutoffTs, pages: maxPages }), 20000, []);

        let finalMsgs = Array.isArray(msgs) ? msgs : [];
        if (finalMsgs.length === 0 && typeof s.client.loadAndGetAllMessagesInChat === 'function') {
          const fallbackMsgs = await withTimeout(
            s.client.loadAndGetAllMessagesInChat(group.id, true, false).catch(() => []),
            15000,
            []
          );
          if (Array.isArray(fallbackMsgs)) {
            finalMsgs = fallbackMsgs
              .filter((m) => {
                const ts = Number(m?.t || m?.timestamp || 0);
                return ts === 0 || ts >= cutoffTs;
              })
              .map((m) => ({
                id: m.id?._serialized || m.id,
                body: String(m.caption || m.body || '').trim(),
                type: m.type || 'chat',
                t: Number(m.t || m.timestamp || 0),
                from: group.id,
                chatId: group.id,
                chatName: gName || '',
                isGroupMsg: true,
                author: m.author?._serialized || m.author || group.id,
                sender: {
                  id: m.author?._serialized || group.id,
                  pushname: m.sender?.pushname || m.notifyName || '',
                },
              }));
          }
        }

        let groupUnits = 0;
        const slice = finalMsgs.slice(-limitPerGroup);
        for (const m of slice) {
          if (m.id && seenMsgIds.has(m.id)) continue;
          if (m.id) seenMsgIds.add(m.id);
          results.messagesInWindow += 1;
          try {
            const harvested = await harvesterInstance.handleIncomingMessage(s.id, m, {
              allowArchived: true,
              cutoffTs,
              sourceTag: 'archived_45d',
            });
            if (harvested) {
              results.unitsHarvested += 1;
              groupUnits += 1;
            }
          } catch (_) {}
        }
        results.groups.push({ sessionId: s.id, groupName: gName || group.id, messages: slice.length, unitsHarvested: groupUnits });
      }
    } catch (err) {
      console.warn(`[${s.id}] Archived group scrape warning:`, err.message);
    }
  }

  return res.json({ ok: true, results });
});

/**
 * POST /api/harvester/harvest-owner-replies — Harvests existing 1-to-1 DM replies
 * from previously contacted owners AND owner-tagged contacts (owner/اونر/مالك)
 * across all READY sessions and forwards them into `:2786/api/inbound` + Sierra webhook.
 */
app.post('/api/harvester/harvest-owner-replies', async (req, res) => {
  const lookbackHours = Math.min(24 * 60, Math.max(1, parseInt(String(req.body?.lookbackHours ?? '168'), 10) || 168));
  const includeTaggedOwners = req.body?.includeTaggedOwners !== false;
  const cutoffTs = Math.floor(Date.now() / 1000) - (lookbackHours * 3600);
  const readySessions = Array.from(sessions.values()).filter((s) => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ ok: false, error: 'No ready WhatsApp sessions connected (scan QR at :2785)' });
  }

  // Load previously contacted phones (last 10 digits) from request or local outreach ledger
  const phoneLast10Set = new Set();
  const addLast10 = (raw) => {
    const d = String(raw || '').replace(/\D/g, '');
    if (d.length >= 10) phoneLast10Set.add(d.slice(-10));
  };
  if (Array.isArray(req.body?.phones)) {
    for (const p of req.body.phones) addLast10(p);
  }
  const ledgerPath = path.resolve(__dirname, '..', '..', '..', 'workflows', '.state', 'owner-outreach-ledger.jsonl');
  if (fs.existsSync(ledgerPath)) {
    try {
      const lines = fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (entry && entry.phone) addLast10(entry.phone);
        } catch (_) {}
      }
    } catch (_) {}
  }

  const withTimeout = (p, ms, fb) => Promise.race([
    Promise.resolve(p).catch(() => fb),
    new Promise((resolve) => setTimeout(() => resolve(fb), ms)),
  ]);

  const seenMsgIds = new Set();
  const summary = {
    lookbackHours,
    knownPhonesCount: phoneLast10Set.size,
    includeTaggedOwners,
    chatsMatched: 0,
    ownerTaggedMatched: 0,
    repliesForwarded: 0,
  };

  for (const s of readySessions) {
    if (typeof s.client.evaluate !== 'function') continue;
    try {
      const targetList = Array.from(phoneLast10Set);
      const inboundReplies = await withTimeout(s.client.evaluate(({ phonesLast10, cutSec, allowOwnerTag }) => {
        const out = [];
        const store = window.Store;
        const allChats = store && store.Chat
          ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
          : [];
        const phoneFilter = new Set(phonesLast10 || []);
        const ownerTagRe = /owner|اونر|أونر|مالك/i;

        for (const c of allChats) {
          if (!c || c.isGroup) continue;
          const chatId = String(c.id?._serialized || c.id || '');
          if (!chatId.endsWith('@c.us') && !chatId.endsWith('@lid')) continue;
          const contactObj = c.contact || (store?.Contact?.get ? store.Contact.get(chatId) : null);
          const contactLabel = String(contactObj?.name || contactObj?.shortName || contactObj?.pushname || c.name || c.formattedTitle || '');
          const isTaggedOwner = allowOwnerTag && ownerTagRe.test(contactLabel);
          const digits = chatId.replace(/\D/g, '');
          const last10 = digits.length >= 10 ? digits.slice(-10) : '';
          const inLedger = last10 && phoneFilter.has(last10);
          if (!isTaggedOwner && (phoneFilter.size === 0 || !inLedger)) continue;

          const models = c.msgs
            ? (typeof c.msgs.getModelsArray === 'function' ? c.msgs.getModelsArray() : (c.msgs._models || c.msgs.models || []))
            : [];
          for (const m of models) {
            if (!m || m.fromMe) continue;
            const ts = Number(m.t || 0);
            if (ts > 0 && ts < cutSec) continue;
            const body = String(m.caption || m.body || '').trim();
            if (!body) continue;
            out.push({
              id: m.id?._serialized || m.id,
              body,
              type: m.type || 'chat',
              t: ts,
              from: chatId,
              chatId,
              fromMe: false,
              isGroupMsg: false,
              isTaggedOwner,
              isPreviouslyContactedOwner: Boolean(inLedger),
              sender: {
                id: chatId,
                pushname: contactLabel || m.notifyName || '',
              },
            });
          }
        }
        return out;
      }, { phonesLast10: targetList, cutSec: cutoffTs, allowOwnerTag: includeTaggedOwners }), 20000, []);

      const matchedChats = new Set();
      const taggedChats = new Set();
      for (const replyMsg of inboundReplies) {
        if (replyMsg.id && seenMsgIds.has(replyMsg.id)) continue;
        if (replyMsg.id) seenMsgIds.add(replyMsg.id);
        matchedChats.add(replyMsg.chatId);
        if (replyMsg.isTaggedOwner) taggedChats.add(replyMsg.chatId);
        await appBridge.forwardMessage(s.id, replyMsg, s.webhooks).catch(() => {});
        summary.repliesForwarded += 1;
      }
      summary.chatsMatched += matchedChats.size;
      summary.ownerTaggedMatched += taggedChats.size;
    } catch (err) {
      console.warn(`[${s.id}] Owner reply harvest warning:`, err.message);
    }
  }

  return res.json({ ok: true, summary });
});

// ─────────────────────────────────────────────────────────────────────────────
// 30-Day Checkpointed Full Harvest (70 Broker Groups + Admin/Owners/Data + Owner DMs)
// ─────────────────────────────────────────────────────────────────────────────
const TARGET_BROKER_GROUPS_70 = [
  'TReasure-Data (RENT&Res', 'Inventory Resale & Rent in', 'Availability $€₩🤝', 'Porto new cairo compound',
  'Mohamed Saeed inventory', 'Merak Real Estate', 'Urgent Request 3', 'ReQuEsTs 🟰 REHAB&MADI',
  'Alpha inventory', 'Selective Investment', 'The Realty Co. X Partners', 'A.M. invent.& requests',
  'Manazil Available Units', 'New Cairo With Brokers 🏘️', 'Big apartments rent (New', 'Make Money Availability 🏡',
  'عقارات التجمع للايجار OCD', 'Urgent ‼️ Request 🚨🚨', 'Resale & Rent in new Cairo', 'Eastown&Mivida&rent&sale',
  'Izone Data 🏘️', '~HOME WAY • REAL ESTAT', 'داتا شقق التجمع / مدينتى /الرحاب', 'Inventory & requests in Eg',
  'Urgent Request 0', 'Properties inventory new', 'Active broker💪⚡', 'KW OVAK HOT DEALS 1🔥🔥',
  '🏫 H. HOUSE ( اعلانات و ريكو', 'Property Bank (Dubai)', 'Urgent Request 1', "ACTIVE BROKER'S 🔥",
  'Rent only 💡', 'VILLAS RESALE ONLY', 'Mahmoud Mukhtar Resale 3', 'The society of real estate',
  'I-zone Brokar🏡', 'Edge holding &fast track', 'RCM | Availability', 'عقارات العالمي',
  'عقارات مدينة نصر', 'اقوي سيلز في مصر 🇪🇬', 'داتا شركة المدينه', 'Society Of Broker 🏡',
  'URGENT REQUEST-HOME', "URGENT REQUEST'S ⭕ | GO", 'Best broker 🏡 development.', 'RCM | Urgent Requests',
  'Brokers Community', 'شركه ال كيوان العقاريه مفروش وق', 'Real estate rent and sale', 'Rent and sale of villas and a',
  'Urgent Request', 'GOLD MARK INVENTORY 📍', 'شركه ايبو نفر ايجارات وبيع', 'Darcom (date)',
  'داتا شركه الماسه العقاريه شقق وف', 'GOLD MARK AVAILABILITY', 'Investory Rent & Resale ( A', 'Nuzul Availability 🏡',
  'Brokers Tagamo3 📢', 'Capital Property inventory', 'Hot Property Deals 🏡', 'B.HOME Pro Realtors / Re',
  'Trust real estate ( inventory)', 'RENT New Cairo - WHITE RE', 'Real Estate Luxurious Prope', 'ايجارات مفروش فقط فوق ٧٠ الف',
  'Dubai Deal Exchange | NAH', 'Trust homes 🏡',
];

function normGroupMatchStr(raw) {
  return String(raw || '')
    .replace(/[\uFE0F\u200B-\u200F]/g, '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s|&().~]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const TARGET_BROKER_TOKENS_70 = TARGET_BROKER_GROUPS_70
  .map((name) => ({
    raw: name,
    norm: normGroupMatchStr(name),
  }))
  .sort((a, b) => b.norm.length - a.norm.length);

function matchesTarget70Group(groupName) {
  const gn = normGroupMatchStr(groupName);
  if (!gn) return null;
  for (const t of TARGET_BROKER_TOKENS_70) {
    if (t.norm && (gn.includes(t.norm) || (t.norm.includes(gn) && gn.length >= 8))) return t.raw;
  }
  return null;
}

function groupConsecutiveMessages180s(rawMsgs, windowSec = 180) {
  const sorted = [...rawMsgs].sort((a, b) => Number(a.t || 0) - Number(b.t || 0));
  const grouped = [];
  for (const m of sorted) {
    if (!m) continue;
    const senderKey = String(m.author || m.from || 'unknown');
    const ts = Number(m.t || 0);
    const hasMedia = Boolean(m.hasMedia || (m.type && !['chat', 'revoked', 'protocol', 'gp2'].includes(String(m.type).toLowerCase())));
    const body = String(m.body || '').trim();
    const prev = grouped.length ? grouped[grouped.length - 1] : null;
    if (
      prev &&
      prev._senderKey === senderKey &&
      ts > 0 &&
      prev.t > 0 &&
      Math.abs(ts - prev.t) <= windowSec
    ) {
      if (body && !prev.body.includes(body)) {
        prev.body = prev.body ? `${prev.body}\n${body}` : body;
      }
      if (hasMedia) prev.mediaCount += 1;
      prev.hasMedia = prev.hasMedia || hasMedia;
      prev.mergedCount += 1;
      prev.t = ts;
    } else {
      grouped.push({
        ...m,
        _senderKey: senderKey,
        body,
        hasMedia,
        mediaCount: hasMedia ? 1 : 0,
        mergedCount: 1,
      });
    }
  }
  return grouped;
}

app.post('/api/harvester/harvest-30d', async (req, res) => {
  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);
  const days = Math.min(90, Math.max(1, parseInt(String(req.body?.days ?? '30'), 10) || 30));
  const maxPages = Math.min(25, Math.max(1, parseInt(String(req.body?.maxPages ?? '5'), 10) || 5));
  const maxGroupsPerLine = Math.min(250, Math.max(5, parseInt(String(req.body?.maxGroupsPerLine ?? '180'), 10) || 180));
  const includeOwnersContacts = req.body?.includeOwnersContacts !== false;
  const resetCheckpoint = req.body?.resetCheckpoint === true;
  const sessionFilter = Array.isArray(req.body?.sessionIds) && req.body.sessionIds.length
    ? new Set(req.body.sessionIds.map((x) => String(x)))
    : null;
  const cutoffTs = Math.floor(Date.now() / 1000) - (days * 86400);

  const readySessions = Array.from(sessions.values()).filter(
    (s) => s.status === 'READY' && s.client && (!sessionFilter || sessionFilter.has(s.id)),
  );
  if (!readySessions.length) {
    return res.status(503).json({ ok: false, error: 'No ready WhatsApp sessions connected (scan QR at :2785)' });
  }

  const stateDir = path.resolve(__dirname, '..', '..', '..', 'workflows', '.state');
  fs.mkdirSync(stateDir, { recursive: true });
  const checkpointPath = path.join(stateDir, 'harvest-checkpoint.json');
  const latestUnitsPath = path.join(stateDir, 'harvest-30d-latest.json');
  const latestReqPath = path.join(stateDir, 'harvest-30d-requests.json');
  const ledgerPath = path.join(stateDir, 'owner-outreach-ledger.jsonl');

  let checkpoint = { updatedAt: null, lookbackDays: days, groups: {}, ownerChats: {} };
  if (!resetCheckpoint && fs.existsSync(checkpointPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        checkpoint = {
          updatedAt: parsed.updatedAt || null,
          lookbackDays: days,
          groups: parsed.groups || {},
          ownerChats: parsed.ownerChats || {},
        };
      }
    } catch (_) {}
  }

  const ledgerLast10 = new Set();
  if (fs.existsSync(ledgerPath)) {
    for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        const d = String(entry?.phone || '').replace(/\D/g, '');
        if (d.length >= 10) ledgerLast10.add(d.slice(-10));
      } catch (_) {}
    }
  }

  const withTimeout = (p, ms, fb) => Promise.race([
    Promise.resolve(p).catch(() => fb),
    new Promise((resolve) => setTimeout(() => resolve(fb), ms)),
  ]);

  const seenSyncHashes = new Set();
  const matched70Set = new Set();
  const collectedUnits = [];
  const collectedRequests = [];
  if (!resetCheckpoint && sessionFilter && fs.existsSync(latestUnitsPath)) {
    try {
      const prevUnits = JSON.parse(fs.readFileSync(latestUnitsPath, 'utf8'));
      for (const u of Array.isArray(prevUnits?.units) ? prevUnits.units : []) {
        if (u?.syncHash && !seenSyncHashes.has(u.syncHash)) {
          seenSyncHashes.add(u.syncHash);
          collectedUnits.push(u);
        }
      }
    } catch (_) {}
  }
  const lineSummaries = [];
  let ownerChatsScanned = 0;

  for (const s of readySessions) {
    const lStats = {
      sessionId: s.id,
      totalChatsSeen: 0,
      targetGroupsMatched: 0,
      ownerChatsMatched: 0,
      messagesScanned: 0,
      unitsHarvested: 0,
      requestsIsolated: 0,
    };
    if (typeof s.client.evaluate !== 'function') {
      lineSummaries.push(lStats);
      continue;
    }

    const catalog = await withTimeout(s.client.evaluate(({ phones10Arr }) => {
      const store = window.Store;
      const allChats = store && store.Chat
        ? (typeof store.Chat.getModelsArray === 'function' ? store.Chat.getModelsArray() : (store.Chat._models || store.Chat.models || []))
        : [];
      const ledgerSet = new Set(phones10Arr || []);
      const groups = [];
      const owners = [];
      for (const c of allChats) {
        if (!c) continue;
        const id = String(c.id?._serialized || c.id || '');
        if (!id) continue;
        const contactObj = c.contact || (store?.Contact?.get ? store.Contact.get(id) : null);
        const name = String(c.name || c.formattedTitle || contactObj?.name || contactObj?.shortName || contactObj?.pushname || '').trim();
        const isGrp = Boolean(c.isGroup || id.endsWith('@g.us'));
        const t = Number(c.t || 0);
        if (isGrp) {
          groups.push({ id, name, archived: Boolean(c.archive), t });
        } else if (id.endsWith('@c.us') || id.endsWith('@lid')) {
          const digits = id.replace(/\D/g, '');
          const last10 = digits.length >= 10 ? digits.slice(-10) : '';
          const isTaggedOwner = /owner|اونر|أونر|مالك/i.test(name);
          const inLedger = Boolean(last10 && ledgerSet.has(last10));
          if (isTaggedOwner || inLedger) {
            owners.push({ id, name, t, isTaggedOwner, isPreviouslyContactedOwner: inLedger });
          }
        }
      }
      return { total: allChats.length, groups, owners };
    }, { phones10Arr: Array.from(ledgerLast10) }), 15000, { total: 0, groups: [], owners: [] });

    lStats.totalChatsSeen = catalog.total || 0;

    // Select Target Groups: any of 70 broker groups OR admin/sierra/owners/data/داتا
    const targetGroups = [];
    for (const g of catalog.groups || []) {
      const m70 = matchesTarget70Group(g.name);
      const extraHit = /admin|ادمن|sierra|سييرا|owner|owners|اونر|ملاك|data|داتا/i.test(normGroupMatchStr(g.name));
      if (m70 || extraHit) {
        if (m70) matched70Set.add(m70);
        targetGroups.push({
          ...g,
          matched70: m70,
          isAdminGroup: /admin|ادمن|sierra|سييرا/i.test(normGroupMatchStr(g.name)),
        });
      }
    }
    targetGroups.sort((a, b) => (b.t || 0) - (a.t || 0));
    const cappedGroups = targetGroups.slice(0, maxGroupsPerLine);
    lStats.targetGroupsMatched = cappedGroups.length;

    const ownerChats = includeOwnersContacts ? (catalog.owners || []).sort((a, b) => (b.t || 0) - (a.t || 0)) : [];
    lStats.ownerChatsMatched = ownerChats.length;

    const chatsToHarvest = [
      ...cappedGroups.map((g) => ({ ...g, kind: 'group' })),
      ...ownerChats.slice(0, 120).map((o) => ({ ...o, kind: 'owner' })),
    ];

    for (const target of chatsToHarvest) {
      if (target.kind === 'owner') ownerChatsScanned += 1;
      const cpKey = `${s.id}:${target.id}`;
      // Skip inactive chats whose latest timestamp predates cutoffTs (and still mark checkpoint)
      if (target.t > 0 && target.t < cutoffTs) {
        checkpoint[target.kind === 'group' ? 'groups' : 'ownerChats'][cpKey] = {
          name: target.name || target.id,
          sessionId: s.id,
          skippedBeforeCutoff: true,
          lastCheckedAt: new Date().toISOString(),
        };
        continue;
      }

      // First try native @open-wa loadEarlierMessages up to maxPages if chat needs deeper history
      if (typeof s.client.loadEarlierMessages === 'function') {
        for (let p = 0; p < maxPages; p++) {
          const checkOldest = await withTimeout(s.client.evaluate(({ gid }) => {
            const store = window.Store;
            const c = store?.Chat?.get ? store.Chat.get(gid) : null;
            if (!c || !c.msgs) return { count: 0, oldestTs: 0 };
            const arr = typeof c.msgs.getModelsArray === 'function' ? c.msgs.getModelsArray() : (c.msgs._models || []);
            let minT = Infinity;
            for (const m of arr) {
              const mt = Number(m?.t || 0);
              if (mt > 0 && mt < minT) minT = mt;
            }
            return { count: arr.length, oldestTs: minT === Infinity ? 0 : minT };
          }, { gid: target.id }), 4000, { count: 0, oldestTs: 0 });
          if (checkOldest.oldestTs > 0 && checkOldest.oldestTs < cutoffTs) break;
          const more = await withTimeout(s.client.loadEarlierMessages(target.id), 5000, null);
          if (!more || (Array.isArray(more) && more.length === 0)) break;
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      let rawMsgs = await withTimeout(s.client.evaluate(async ({ gid, cutSec, pages, isGrp }) => {
        try {
          const store = window.Store;
          if (!store || !store.Chat) return [];
          const allChats = typeof store.Chat.getModelsArray === 'function'
            ? store.Chat.getModelsArray()
            : (store.Chat._models || store.Chat.models || []);
          const chat = (typeof store.Chat.get === 'function' ? store.Chat.get(gid) : null)
            || allChats.find((c) => c && (c.id?._serialized === gid || c.id === gid));
          if (!chat) return [];

          const curModels = chat.msgs
            ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || []))
            : [];
          if (curModels.length <= 2) {
            try {
              const cmdMod = typeof window.require === 'function' ? window.require('WAWebCmd') : null;
              if (cmdMod?.Cmd?.openChatBottom) await cmdMod.Cmd.openChatBottom({ chat }).catch(() => null);
              else if (store?.Cmd?.openChatBottom) await store.Cmd.openChatBottom(chat).catch(() => null);
              await new Promise((r) => setTimeout(r, 1200));
            } catch (_) {}
          }

          try {
            const loadMod = typeof window.require === 'function' ? window.require('WAWebChatLoadMessages') : null;
            if (loadMod && typeof loadMod.loadEarlierMsgs === 'function') {
              for (let k = 0; k < pages; k++) {
                const arr = chat.msgs ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : []) : [];
                let minT = Infinity;
                for (const m of arr) {
                  const mt = Number(m?.t || 0);
                  if (mt > 0 && mt < minT) minT = mt;
                }
                if (minT !== Infinity && minT < cutSec) break;
                const loaded = await loadMod.loadEarlierMsgs(chat).catch(() => null);
                if (!loaded) break;
                await new Promise((r) => setTimeout(r, 200));
              }
            }
          } catch (_) {}

          const models = chat.msgs
            ? (typeof chat.msgs.getModelsArray === 'function' ? chat.msgs.getModelsArray() : (chat.msgs._models || chat.msgs.models || []))
            : [];
          const chatName = String(chat.name || chat.formattedTitle || chat.contact?.name || '').trim();
          return models
            .filter((m) => {
              if (!m) return false;
              const ts = Number(m.t || 0);
              return ts === 0 || ts >= cutSec;
            })
            .filter((m) => (isGrp ? true : !m.fromMe))
            .map((m) => {
              const rawCaption = typeof m.caption === 'string' ? m.caption.trim() : '';
              const rawBody = typeof m.body === 'string' ? m.body.trim() : '';
              const isBase64Thumb = rawBody.startsWith('/9j/') || rawBody.startsWith('iVBOR') || (m.type && m.type !== 'chat' && rawBody.length > 300 && !rawBody.includes(' '));
              const cleanText = rawCaption || (isBase64Thumb ? '' : rawBody);
              return {
                id: m.id?._serialized || m.id,
                body: cleanText,
                type: m.type || 'chat',
                hasMedia: Boolean(m.isMedia || (m.type && ['image', 'video', 'document'].includes(String(m.type).toLowerCase()))),
                t: Number(m.t || 0),
                from: gid,
                chatId: gid,
                chatName,
                chat: { id: gid, name: chatName, isGroup: isGrp },
                isGroupMsg: isGrp,
                author: m.author?._serialized || m.author || gid,
                sender: {
                  id: m.author?._serialized || gid,
                  pushname: isGrp ? (m.senderObj?.pushname || m.sender?.pushname || m.notifyName || m.pushname || '') : (chatName || m.notifyName || ''),
                },
              };
            });
        } catch (_) {
          return [];
        }
      }, { gid: target.id, cutSec: cutoffTs, pages: maxPages, isGrp: target.kind === 'group' }), 18000, []);

      // Native @open-wa fallback (e.g. getAllMessages / loadAndGetAllMessagesInChat)
      if ((!Array.isArray(rawMsgs) || rawMsgs.length === 0) && (typeof s.client.loadAndGetAllMessagesInChat === 'function' || typeof s.client.getAllMessages === 'function')) {
        const nativeMsgs = await withTimeout(
          (typeof s.client.loadAndGetAllMessagesInChat === 'function'
            ? s.client.loadAndGetAllMessagesInChat(target.id, true, false)
            : s.client.getAllMessages(target.id)
          ).catch(() => []),
          15000,
          [],
        );
        if (Array.isArray(nativeMsgs) && nativeMsgs.length) {
          const isGrp = target.kind === 'group';
          rawMsgs = nativeMsgs
            .filter((m) => m && (isGrp ? true : !m.fromMe))
            .filter((m) => {
              const ts = Number(m.t || m.timestamp || 0);
              return ts === 0 || ts >= cutoffTs;
            })
            .map((m) => {
              const rawCaption = typeof m.caption === 'string' ? m.caption.trim() : '';
              const rawBody = typeof m.body === 'string' ? m.body.trim() : '';
              const isBase64Thumb = rawBody.startsWith('/9j/') || rawBody.startsWith('iVBOR') || (m.type && m.type !== 'chat' && rawBody.length > 300 && !rawBody.includes(' '));
              return {
                id: m.id?._serialized || m.id,
                body: rawCaption || (isBase64Thumb ? '' : rawBody),
                type: m.type || 'chat',
                hasMedia: Boolean(m.isMedia || (m.type && ['image', 'video', 'document'].includes(String(m.type).toLowerCase()))),
                t: Number(m.t || m.timestamp || 0),
                from: target.id,
                chatId: target.id,
                chatName: target.name || '',
                chat: { id: target.id, name: target.name || '', isGroup: isGrp },
                isGroupMsg: isGrp,
                author: m.author?._serialized || m.author || target.id,
                sender: {
                  id: m.author?._serialized || target.id,
                  pushname: isGrp ? (m.sender?.pushname || m.notifyName || '') : (target.name || m.notifyName || ''),
                },
              };
            });
        }
      }

      const grouped = groupConsecutiveMessages180s(Array.isArray(rawMsgs) ? rawMsgs : [], 180);
      lStats.messagesScanned += (Array.isArray(rawMsgs) ? rawMsgs.length : 0);

      let chatUnits = 0;
      let chatRequests = 0;
      for (const gm of grouped) {
        if (!gm.body || gm.body.length < 25) continue;
        if (harvesterInstance.isClientRequest(gm.body)) {
          harvesterInstance.persistClientRequest(gm.body, gm, s.id);
          collectedRequests.push({
            sessionId: s.id,
            sourceChat: target.name || target.id,
            rawText: gm.body.slice(0, 800),
            capturedAt: gm.t ? new Date(gm.t * 1000).toISOString() : new Date().toISOString(),
          });
          lStats.requestsIsolated += 1;
          chatRequests += 1;
          continue;
        }
        try {
          const parsed = await harvesterInstance.handleIncomingMessage(s.id, gm, {
            allowArchived: true,
            allowDirectOwner: target.kind === 'owner',
            isTaggedOwner: Boolean(target.isTaggedOwner),
            isPreviouslyContactedOwner: Boolean(target.isPreviouslyContactedOwner),
            isAdminGroup: Boolean(target.isAdminGroup),
            mediaCount: gm.mediaCount || 0,
            skipLiveBackendPush: true,
            skipMemoryDedupe: false,
            quiet: true,
            cutoffTs,
            sourceTag: target.kind === 'owner' ? 'owner_dm_30d' : 'harvest_30d',
          });
          if (parsed && !seenSyncHashes.has(parsed.syncHash)) {
            seenSyncHashes.add(parsed.syncHash);
            collectedUnits.push(parsed);
            lStats.unitsHarvested += 1;
            chatUnits += 1;
          }
        } catch (_) {}
      }

      checkpoint[target.kind === 'group' ? 'groups' : 'ownerChats'][cpKey] = {
        name: target.name || target.id,
        matched70: target.matched70 || null,
        sessionId: s.id,
        rawMsgs: Array.isArray(rawMsgs) ? rawMsgs.length : 0,
        groupedMsgs: grouped.length,
        unitsHarvested: chatUnits,
        requestsIsolated: chatRequests,
        lastCheckedAt: new Date().toISOString(),
      };
      // Periodic checkpoint flush every chat so resume works even on interruption
      try {
        checkpoint.updatedAt = new Date().toISOString();
        fs.writeFileSync(checkpointPath, JSON.stringify(checkpoint, null, 2));
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }

    lineSummaries.push(lStats);
  }

  try {
    checkpoint.updatedAt = new Date().toISOString();
    fs.writeFileSync(checkpointPath, JSON.stringify(checkpoint, null, 2));
    fs.writeFileSync(latestUnitsPath, JSON.stringify({
      generatedAt: new Date().toISOString(),
      days,
      cutoffIso: new Date(cutoffTs * 1000).toISOString(),
      unitsCount: collectedUnits.length,
      units: collectedUnits,
    }, null, 2));
    fs.writeFileSync(latestReqPath, JSON.stringify({
      generatedAt: new Date().toISOString(),
      requestsCount: collectedRequests.length,
      requests: collectedRequests,
    }, null, 2));
  } catch (_) {}

  const egyptUnits = collectedUnits.filter((u) => u.market !== 'Dubai').length;
  const dubaiUnits = collectedUnits.filter((u) => u.market === 'Dubai').length;
  const ownerSourced = collectedUnits.filter((u) => u.sourcedBy === 'Owner' || u.advertiserType === 'Direct Owner').length;
  const missing70 = TARGET_BROKER_GROUPS_70.filter((t) => !matched70Set.has(t));

  return res.json({
    ok: true,
    summary: {
      days,
      cutoffIso: new Date(cutoffTs * 1000).toISOString(),
      readyLines: readySessions.map((s) => s.id),
      target70Matched: matched70Set.size,
      target70Missing: missing70.length,
      target70MissingNames: missing70,
      ownerChatsScanned,
      unitsHarvested: collectedUnits.length,
      egyptUnits,
      dubaiUnits,
      ownerSourcedUnits: ownerSourced,
      requestsIsolated: collectedRequests.length,
      lines: lineSummaries,
      checkpointFile: 'workflows/.state/harvest-checkpoint.json',
      unitsFile: 'workflows/.state/harvest-30d-latest.json',
    },
  });
});

/**
 * POST /api/sessions/:sessionId/messages/send-text — GatewayClient sendText contract
 */
/**
 * GET /api/sessions/:sessionId/qr.png - Returns raw PNG binary of the active QR
 */
app.get('/api/sessions/:sessionId/qr.png', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s || !s.qrDataUrl) {
    return res.status(404).send('No active QR code for this session');
  }
  const base64Data = s.qrDataUrl.replace(/^data:image\/png;base64,/, '');
  const imgBuf = Buffer.from(base64Data, 'base64');
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': imgBuf.length,
    'Cache-Control': 'no-cache, no-store, must-revalidate'
  });
  res.end(imgBuf);
});

// ─────────────────────────────────────────────────────────────────────────────
// MOBILE PAIRING PORTAL (public, replaces the retired EC2 runner :2786/pair)
// Exposes ONLY ephemeral pairing QR codes + ready/qr status per line — no
// phone numbers, no send capability, no session detail.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/pair/status — minimal public status for the portal page.
 */
app.get('/api/pair/status', (req, res) => {
  // Contract (id / status / hasQr) lives in src/pair-status.js so the portal,
  // the admin strip and the tests all read the same definition.
  res.json(buildPairStatusPayload(SESSION_IDS, sessions));
});

/**
 * GET /api/pair/qr/:sessionId.png — public QR PNG, only while awaiting scan.
 */
app.get('/api/pair/qr/:sessionId.png', (req, res) => {
  const s = sessions.get(req.params.sessionId);
  if (s && s.qrDataUrl) {
    const imgBuf = Buffer.from(String(s.qrDataUrl).replace(/^data:image\/png;base64,/, ''), 'base64');
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': imgBuf.length,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(imgBuf);
  }
  const diskQr = path.join(__dirname, `qr_${req.params.sessionId}.png`);
  if (fs.existsSync(diskQr)) {
    const imgBuf = fs.readFileSync(diskQr);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': imgBuf.length,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(imgBuf);
  }
  return res.status(404).send('No active QR for this line');
});

app.get('/api/sessions/:sessionId/debug-keys', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s || !s.client) return res.json({ error: 'No client' });
  const clientKeys = s.client._client ? Object.keys(s.client._client) : [];
  const clientProto = s.client._client ? Object.getOwnPropertyNames(Object.getPrototypeOf(s.client._client)) : [];
  const transportKeys = s.client._transport ? Object.keys(s.client._transport) : [];
  res.json({
    clientKeys,
    clientProto,
    transportKeys,
    hasPageOnUnderlying: Boolean(s.client._client && (s.client._client.page || s.client._client._page || s.client._client.pupPage))
  });
});

/**
 * Capture real-time visual screenshot from Puppeteer / WhatsApp Web client
 */
async function captureSessionScreenshot(s) {
  if (!s || !s.client) return null;
  try {
    // 1. OpenWA transport page (PuppeteerPage instance)
    const transportPage = s.client._transport?.page;
    if (transportPage && typeof transportPage.screenshot === 'function') {
      const u8 = await transportPage.screenshot({ type: 'png' });
      return Buffer.from(u8);
    }
    // 2. Underlying Puppeteer page on transportPage.page
    if (transportPage?.page && typeof transportPage.page.screenshot === 'function') {
      const buf = await transportPage.page.screenshot({ type: 'png' });
      return Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    }
    // 3. OpenWA core page
    const corePage = s.client._client?.page || s.client._client?.transport?.page;
    if (corePage && typeof corePage.screenshot === 'function') {
      const u8 = await corePage.screenshot({ type: 'png' });
      return Buffer.from(u8);
    }
    // 4. OpenWA native takeScreenshot fallback
    if (typeof s.client.takeScreenshot === 'function') {
      const raw = await s.client.takeScreenshot();
      if (Buffer.isBuffer(raw)) return raw;
      if (typeof raw === 'string') {
        const base64Data = raw.replace(/^data:image\/\w+;base64,/, '');
        return Buffer.from(base64Data, 'base64');
      }
    }
    const page = s.client.page || s.client.pupPage || (s.client.driver && s.client.driver.page);
    if (page && typeof page.screenshot === 'function') {
      const buf = await page.screenshot({ type: 'png' });
      return Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    }
  } catch (err) {
    console.warn(`[${s.id}] Screenshot capture failed:`, err.message);
  }
  return null;
}

/**
 * GET /api/pair/screenshot/:sessionId.png — Public live screen view for mobile pairing portal
 */
app.get('/api/pair/screenshot/:sessionId.png', async (req, res) => {
  const s = sessions.get(req.params.sessionId);
  if (!s || !s.client) {
    const statusText = s ? s.status : 'NOT_FOUND';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
      <rect width="640" height="400" fill="#0b1120"/>
      <rect x="20" y="20" width="600" height="360" rx="12" fill="#131a2e" stroke="rgba(148,163,184,0.2)"/>
      <text x="320" y="180" fill="#f0c040" font-family="Arial,sans-serif" font-weight="bold" font-size="16" text-anchor="middle">Line ${req.params.sessionId}</text>
      <text x="320" y="210" fill="#8b96ad" font-family="Arial,sans-serif" font-size="13" text-anchor="middle">Status: ${statusText} — Screen inactive</text>
      <text x="320" y="240" fill="#5d6880" font-family="Arial,sans-serif" font-size="11" text-anchor="middle">Pair or activate line to view live WhatsApp chat stream</text>
    </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.send(svg);
  }

  const buf = await captureSessionScreenshot(s);
  if (buf) {
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buf.length,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(buf);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <rect width="640" height="400" fill="#0b1120"/>
    <text x="320" y="200" fill="#8b96ad" font-family="Arial,sans-serif" font-size="14" text-anchor="middle">Line ${req.params.sessionId} is initializing screen capture...</text>
  </svg>`;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  return res.send(svg);
});

/**
 * GET /api/sessions/:sessionId/screenshot.png — Authenticated screen capture for admin console
 */
app.get('/api/sessions/:sessionId/screenshot.png', async (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s || !s.client) {
    const statusText = s ? s.status : 'NOT_FOUND';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
      <rect width="640" height="400" fill="#0b1120"/>
      <rect x="20" y="20" width="600" height="360" rx="12" fill="#131a2e" stroke="rgba(148,163,184,0.2)"/>
      <text x="320" y="180" fill="#f0c040" font-family="Arial,sans-serif" font-weight="bold" font-size="16" text-anchor="middle">Line ${req.params.sessionId}</text>
      <text x="320" y="210" fill="#8b96ad" font-family="Arial,sans-serif" font-size="13" text-anchor="middle">Status: ${statusText} — Screen inactive</text>
      <text x="320" y="240" fill="#5d6880" font-family="Arial,sans-serif" font-size="11" text-anchor="middle">Pair or activate line to view live WhatsApp chat stream</text>
    </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.send(svg);
  }

  const buf = await captureSessionScreenshot(s);
  if (buf) {
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buf.length,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    return res.end(buf);
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <rect width="640" height="400" fill="#0b1120"/>
    <text x="320" y="200" fill="#8b96ad" font-family="Arial,sans-serif" font-size="14" text-anchor="middle">Screen capture in progress...</text>
  </svg>`;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  return res.send(svg);
});

/**
 * POST /api/pair/reload — Restart lines that need a new QR code or are in error
 */
app.post('/api/pair/reload', async (req, res) => {
  const targetId = req.query.sessionId || req.body?.sessionId;
  const ids = targetId ? [targetId] : SESSION_IDS;
  const reloaded = [];
  for (const id of ids) {
    const s = sessions.get(id);
    if (!s) continue;
    if (s.status !== 'READY') {
      if (s.client) {
        try { await s.client.kill(); } catch (_) {}
        s.client = null;
      }
      s.status = 'STARTING';
      s.qrDataUrl = null;
      initSession(id);
      reloaded.push(id);
      await new Promise(r => setTimeout(r, 2500));
    }
  }
  res.json({ ok: true, reloaded });
});

/**
 * POST /api/pair/code/:sessionId — pair by 8-digit code instead of a QR.
 *
 * Body: { phone } in international form (digits only is fine). Baileys asks
 * WhatsApp for a pairing code for that number and the operator types it on the
 * phone (WhatsApp → Linked devices → Link with phone number). This is the
 * backup path for a phone whose camera cannot read the QR.
 *
 * /api/pair/* is public by design in checkAuth, and a pairing code would let a
 * stranger attach their own phone to this line. So this one route asks for the
 * operator: true loopback, or a configured gateway key.
 */
app.post('/api/pair/code/:sessionId', async (req, res) => {
  if (!isOperatorRequest(req)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: pairing a line by code requires the operator key' });
  }
  if (!isBaileysEngine()) {
    return res.status(501).json({
      ok: false,
      error: 'pairing_code_requires_baileys',
      engine: WA_ENGINE,
      message: 'Pairing codes come from the Baileys driver. The openwa engine pairs with a QR only.',
    });
  }
  const s = sessions.get(req.params.sessionId);
  if (!s) return res.status(404).json({ ok: false, error: 'Session not found' });
  if (!s.client || typeof s.client.requestPairingCode !== 'function') {
    return res.status(503).json({ ok: false, error: `Session ${s.id} is not ready for a pairing code (status: ${s.status})` });
  }
  const phone = req.body && (req.body.phone || req.body.number);
  if (!phone) return res.status(400).json({ ok: false, error: 'Missing required parameter: phone' });

  try {
    const code = await s.client.requestPairingCode(phone);
    console.log(`[${s.id}] Pairing code issued for +${String(phone).replace(/\D/g, '')}`);
    return res.json({
      ok: true,
      sessionId: s.id,
      engine: WA_ENGINE,
      phone: String(phone).replace(/\D/g, ''),
      code,
      instructions:
        'On the phone: WhatsApp → Settings → Linked devices → Link with phone number, then type this code.',
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: `Pairing code failed: ${err.message}` });
  }
});

/**
 * GET /api/pair/info — the public base URL of this worker (for the admin
 * console sidebar QR + "open portal" links).
 */
app.get('/api/pair/info', (req, res) => {
  const envUrl = process.env.WHATSAPP_PUBLIC_URL || process.env.CLOUDFLARE_TUNNEL_URL || null;
  const base = envUrl || publicPairBaseUrl || `http://localhost:${PORT}`;
  res.json({ ok: true, pairUrl: `${base}/pair` });
});

/**
 * GET /api/pair/link-qr.png — QR code PNG encoding the /pair portal URL so
 * phones can jump straight to the pairing page (admin sidebar asset).
 */
app.get('/api/pair/link-qr.png', async (req, res) => {
  const envUrl = process.env.WHATSAPP_PUBLIC_URL || process.env.CLOUDFLARE_TUNNEL_URL || null;
  const base = envUrl || publicPairBaseUrl || `http://localhost:${PORT}`;
  const pairUrl = `${base}/pair`;
  if (!QRCode) {
    return res.status(503).json({ error: 'qrcode dependency not installed' });
  }
  try {
    const buf = await QRCode.toBuffer(pairUrl, { width: 320, margin: 2 });
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': buf.length,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(buf);
  } catch (err) {
    res.status(500).json({ error: `QR generation failed: ${err.message}` });
  }
});

/**
 * GET /pair — mobile-friendly pairing portal (self-contained page).
 */
app.get('/pair', (req, res) => {
  res.send(renderPairPortalHtml());
});

function renderPairPortalHtml() {
  const cards = SESSION_IDS.map((id, i) => `
    <div class="card" id="card-${id}" data-line="${id}">
      <div class="card-hd">
        <span class="sim">SIM #${i + 1}</span>
        <span class="lid">${id}</span>
        <span class="st st-starting" id="st-${id}">…</span>
      </div>
      <div class="qrwrap" id="qrwrap-${id}">
        <img id="qr-${id}" alt="QR ${id}" style="display:none" />
        <div class="qrmsg" id="msg-${id}">…</div>
      </div>
      <div class="live-screen-wrap" id="live-screen-${id}" style="display:none; flex-direction:column; gap:6px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:10px; color:var(--gold); font-weight:700;">📺 LIVE WHATSAPP SCREEN</span>
          <span style="font-size:9px; color:var(--dim);" id="live-time-${id}"></span>
        </div>
        <img id="live-img-${id}" style="width:100%; border-radius:8px; border:1px solid var(--edge); background:#000;" alt="Live Screen" />
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <div class="hint" id="hint-${id}">—</div>
        <button class="live-btn" id="btn-live-${id}" onclick="toggleLive('${id}')" style="display:none; padding:4px 10px; font-size:10px; border-radius:6px; border:1px solid var(--edge); background:rgba(56,189,248,.12); color:#38bdf8; cursor:pointer; font-weight:600;">👁️ Live Screen</button>
      </div>
    </div>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sierra Estates — WhatsApp Pairing Portal</title>
  <style>
    :root {
      --bg: #0a0e27; --panel: #131a2e; --card: #0f1629; --edge: rgba(148,163,184,.16);
      --gold: #f0c040; --gold-hi: #ffd700; --text: #e8eef7; --dim: #8b96ad;
      --ok: #34d399; --warn: #f5b33c; --bad: #f85149;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    body {
      background: radial-gradient(900px 400px at 80% -10%, rgba(56,189,248,.06), transparent 60%), var(--bg);
      color: var(--text); font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh; padding: 18px 14px 30px;
    }
    header { text-align: center; margin-bottom: 16px; }
    .logo {
      width: 54px; height: 54px; border-radius: 50%; margin: 0 auto 10px;
      background: linear-gradient(135deg, var(--gold-hi), #d9a521); color: #071422;
      display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 17px;
      box-shadow: 0 0 22px rgba(255,215,0,.3); font-family: Consolas, monospace;
    }
    h1 { font-size: 16px; letter-spacing: .03em; }
    h1 .sep { color: var(--gold); padding: 0 3px; }
    .sub { font-size: 11px; color: var(--gold); margin-top: 3px; }
    .langbar { display: flex; justify-content: center; gap: 6px; margin-top: 12px; }
    .langbar button {
      padding: 5px 12px; font-size: 11px; border-radius: 6px; cursor: pointer;
      border: 1px solid var(--edge); background: transparent; color: var(--dim); font-family: inherit;
      transition: all 0.2s ease;
    }
    .langbar button.on { color: var(--gold-hi); border-color: var(--gold); background: rgba(240,192,64,.1); font-weight: 700; }
    .langbar button.reload-btn {
      color: #071422; border-color: var(--gold); background: linear-gradient(135deg, var(--gold-hi), #d9a521);
      font-weight: 700; margin-left: 12px; box-shadow: 0 0 12px rgba(255,215,0,.25);
    }
    .langbar button.reload-btn:hover {
      transform: translateY(-1px); box-shadow: 0 0 16px rgba(255,215,0,.45);
    }
    .battery-banner {
      max-width: 900px; margin: 12px auto 0; background: rgba(240,192,64,.08);
      border: 1px solid rgba(240,192,64,.25); border-radius: 8px; padding: 8px 12px;
      font-size: 11px; color: #f0c040; display: flex; align-items: center; justify-content: center; gap: 8px;
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; max-width: 900px; margin: 0 auto; }
    .card {
      background: var(--card); border: 1px solid var(--edge); border-radius: 12px; padding: 13px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .card-hd { display: flex; align-items: center; gap: 8px; }
    .sim { font-size: 12.5px; font-weight: 700; }
    .lid { font-family: Consolas, monospace; font-size: 9px; color: #5d6880; }
    .st { margin-left: auto; font-size: 9px; padding: 2px 8px; border-radius: 99px; border: 1px solid; font-family: Consolas, monospace; }
    .st-ready { color: var(--ok); border-color: rgba(52,211,153,.4); background: rgba(52,211,153,.08); }
    .st-await_qr, .st-await { color: var(--warn); border-color: rgba(245,179,60,.4); background: rgba(245,179,60,.08); }
    .st-starting { color: var(--dim); border-color: var(--edge); }
    .qrwrap {
      background: #0b1120; border: 1px solid var(--edge); border-radius: 10px;
      padding: 12px; display: flex; align-items: center; justify-content: center; min-height: 200px; position: relative;
    }
    .qrwrap img { width: 176px; height: 176px; background: #fff; border-radius: 8px; padding: 6px; }
    .qrmsg { color: var(--dim); font-size: 11px; text-align: center; line-height: 1.6; padding: 10px; }
    .hint { font-size: 10px; color: var(--dim); text-align: center; line-height: 1.55; }
    footer { text-align: center; margin-top: 20px; font-size: 10px; color: #5d6880; font-family: Consolas, monospace; }
    .pulse { animation: pulse 2.2s ease-in-out infinite; }
    @keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: .45 } }
  </style>
</head>
<body>
  <header>
    <div class="logo">SE</div>
    <h1><span data-i18n="t1">Pair</span><span class="sep">›</span><span data-i18n="t2">Scan</span><span class="sep">›</span><span data-i18n="t3">Connect</span></h1>
    <div class="sub" data-i18n="sub">Sierra Estates 8-line WhatsApp pairing portal</div>
    <div class="langbar">
      <button id="btn-en" class="on" onclick="setLang('en')">🇬🇧 EN</button>
      <button id="btn-ar" onclick="setLang('ar')">🇸🇦 ع</button>
      <button id="btn-reload" class="reload-btn" onclick="reloadQrs(this)">🔄 <span data-i18n="reload">Reload QR</span></button>
    </div>
    <div class="battery-banner">
      <span>🔋</span>
      <span data-i18n="battery">Keep-Alive: On Android, set WhatsApp Battery to 'Unrestricted' in Phone Settings so connection never sleeps.</span>
    </div>
  </header>
  <div class="grid">${cards}</div>
  <footer>Sierra Estates WhatsApp Gateway · pairing portal v1.0</footer>

  <script>
    var L = 'en';
    var I18N = {
      en: {
        t1: 'Pair', t2: 'Scan', t3: 'Connect',
        sub: 'Sierra Estates 8-line WhatsApp pairing portal',
        ready: 'CONNECTED', await: 'SCAN QR', starting: 'STARTING',
        readyMsg: 'This line is paired and operating.',
        awaitMsg: 'Scan this code: WhatsApp › Linked Devices › Link a Device',
        startMsg: 'Waiting for the line to start…',
        hint: 'The QR renews every few seconds — keep the scanner open.',
        reload: 'Reload QR',
        liveBtn: 'Live Screen',
        hideLive: 'Hide Screen',
        battery: 'Keep-Alive: On Android, set WhatsApp Battery to "Unrestricted" in Phone Settings so connection never sleeps.'
      },
      ar: {
        t1: 'ربط', t2: 'امسح', t3: 'اتصل',
        sub: 'بوابة ربط خطوط الواتساب الثمانية — سييرا إستيتس',
        ready: 'متصل', await: 'امسح الكود', starting: 'يبدأ',
        readyMsg: 'هذا الخط مرتبط ويعمل.',
        awaitMsg: 'امسح هذا الكود: واتساب › الأجهزة المرتبطة › ربط جهاز',
        startMsg: 'بانتظار بدء الخط…',
        hint: 'يتجدد الكود كل ثوانٍ — أبقِ الماسح مفتوحًا.',
        reload: 'تحديث الـ QR',
        liveBtn: 'الشاشة الحية',
        hideLive: 'إغلاق الشاشة',
        battery: 'تنبيه: في هواتف أندرويد، اضبط بطارية واتساب على "غير مقيدة" (Unrestricted) لمنع انقطاع الاتصال عند قفل الشاشة.'
      }
    };
    function setLang(l) { L = l; apply(); }
    function T(k) { return (I18N[L] && I18N[L][k]) || k; }
    function apply() {
      document.getElementById('btn-en').className = L === 'en' ? 'on' : '';
      document.getElementById('btn-ar').className = L === 'ar' ? 'on' : '';
      document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = T(el.getAttribute('data-i18n')); });
      document.querySelector('.sub').textContent = T('sub');
      refresh();
    }
    function reloadQrs(btn) {
      if (!btn) btn = document.getElementById('btn-reload');
      btn.disabled = true;
      btn.textContent = '… Reloading';
      fetch('/api/pair/reload', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          setTimeout(function () {
            btn.disabled = false;
            btn.innerHTML = '🔄 <span data-i18n="reload">' + T('reload') + '</span>';
            refresh();
          }, 3500);
        })
        .catch(function () {
          btn.disabled = false;
          btn.innerHTML = '🔄 <span data-i18n="reload">' + T('reload') + '</span>';
        });
    }

    var activeLiveLine = null;
    var liveTimer = null;
    function toggleLive(id) {
      var wrap = document.getElementById('live-screen-' + id);
      var btn = document.getElementById('btn-live-' + id);
      if (!wrap) return;
      if (wrap.style.display === 'flex') {
        wrap.style.display = 'none';
        btn.textContent = '👁️ ' + T('liveBtn');
        if (activeLiveLine === id) { activeLiveLine = null; clearInterval(liveTimer); }
      } else {
        wrap.style.display = 'flex';
        btn.textContent = '❌ ' + T('hideLive');
        activeLiveLine = id;
        updateLiveImg(id);
        clearInterval(liveTimer);
        liveTimer = setInterval(function() {
          if (activeLiveLine) updateLiveImg(activeLiveLine);
        }, 2500);
      }
    }
    function updateLiveImg(id) {
      var img = document.getElementById('live-img-' + id);
      var time = document.getElementById('live-time-' + id);
      if (!img) return;
      img.src = '/api/pair/screenshot/' + encodeURIComponent(id) + '.png?ts=' + Date.now();
      if (time) time.textContent = new Date().toLocaleTimeString();
    }

    function refresh() {
      fetch('/api/pair/status').then(function (r) { return r.json(); }).then(function (d) {
        (d.lines || []).forEach(function (ln) {
          var st = document.getElementById('st-' + ln.id);
          var img = document.getElementById('qr-' + ln.id);
          var msg = document.getElementById('msg-' + ln.id);
          var hint = document.getElementById('hint-' + ln.id);
          var btnLive = document.getElementById('btn-live-' + ln.id);
          if (!st) return;
          if (ln.status === 'ready') {
            st.textContent = T('ready'); st.className = 'st st-ready';
            img.style.display = 'none'; msg.className = 'qrmsg';
            msg.textContent = '✓ ' + T('readyMsg'); hint.textContent = '';
            if (btnLive) btnLive.style.display = 'block';
          } else if (ln.status === 'await_qr' && ln.hasQr) {
            st.textContent = T('await'); st.className = 'st st-await_qr pulse';
            msg.style.display = 'none';
            img.style.display = 'block';
            img.src = '/api/pair/qr/' + encodeURIComponent(ln.id) + '.png?ts=' + Date.now();
            img.className = 'pulse';
            hint.textContent = T('hint');
            if (btnLive) btnLive.style.display = 'none';
          } else {
            st.textContent = T('starting'); st.className = 'st st-starting';
            img.style.display = 'none'; msg.className = 'qrmsg';
            msg.textContent = T('startMsg'); hint.textContent = '';
            if (btnLive) btnLive.style.display = 'none';
          }
        });
      }).catch(function () {});
    }
    setInterval(refresh, 4000);
    apply();
  </script>
</body>
</html>`;
}


app.post('/api/sessions/:sessionId/messages/send-text', async (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: `Session not found` });
  if (s.status !== 'READY' || !s.client) {
    return res.status(503).json({ error: `Session ${s.id} is not ready (status: ${s.status})` });
  }

  const { chatId, text, allowGroup } = req.body;
  const isGroup = String(chatId).includes('@g.us') || String(chatId).startsWith('120363');
  if (isGroup && !allowGroup) {
    return res.status(400).json({ error: 'Safety guard: sending messages to WhatsApp groups is strictly disabled' });
  }
  if (!isGroup && String(chatId).replace(/\D/g, '').length > 15) {
    return res.status(400).json({ error: 'Safety guard: invalid phone number length' });
  }
  if (!chatId || !text) {
    return res.status(400).json({ error: 'Missing required parameters: chatId and text' });
  }

  try {
    const sendPromise = new Promise((resolve, reject) => {
      s.messageQueue.push({ chatId, text, resolve, reject, allowGroup: Boolean(allowGroup) });
      processQueue(s.id);
    });

    const result = await sendPromise;
    if (result && result.ok === false) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: `Send failed: ${err.message}` });
  }
});

/**
 * POST /api/sessions/:sessionId/messages/send-media — one image from an https URL.
 * Session is explicit (never round-robin) so client photos stay on the client line.
 * Body: { chatId, mediaUrl, caption? }. Groups are refused. Shares the per-line
 * daily cap with text sends. The 3-5s jitter of the text queue is NOT applied
 * here: the caller (queue drain) paces rows.
 */
app.post('/api/sessions/:sessionId/messages/send-media', async (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  if (s.status !== 'READY' || !s.client) {
    return res.status(503).json({ error: `Session ${s.id} is not ready (status: ${s.status})` });
  }
  const { chatId, mediaUrl, caption } = req.body || {};
  if (!chatId || !mediaUrl) return res.status(400).json({ error: 'Missing required parameters: chatId and mediaUrl' });
  if (String(chatId).includes('@g.us') || String(chatId).startsWith('120363')) {
    return res.status(400).json({ error: 'Safety guard: media to groups is disabled' });
  }
  if (!/^https:\/\//i.test(String(mediaUrl))) {
    return res.status(400).json({ error: 'mediaUrl must be https' });
  }
  const digits = String(chatId).split('@')[0].replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return res.status(400).json({ error: 'Safety guard: invalid phone number length' });
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  if (s.lastSentDay !== todayStr) { s.sentCountToday = 0; s.lastSentDay = todayStr; }
  const maxDaily = parseInt(process.env.MAX_DAILY_MESSAGES_PER_LINE || '250', 10);
  if (s.sentCountToday >= maxDaily) return res.status(429).json({ error: 'daily_send_cap_reached_safety_lock' });
  try {
    const jid = `${digits}@c.us`;
    const filename = decodeURIComponent(String(mediaUrl).split('?')[0].split('/').pop() || 'photo.jpg');
    const out = await s.client.sendFileFromUrl(jid, String(mediaUrl), filename, String(caption || ''));
    if (typeof out === 'string' && out.startsWith('ERROR:')) {
      return res.status(400).json({ ok: false, error: out });
    }
    s.sentCountToday = (s.sentCountToday || 0) + 1;
    res.json({ ok: true, id: typeof out === 'string' ? out : undefined, session: s.id });
  } catch (err) {
    res.status(500).json({ error: `Media send failed on ${s.id}: ${err.message}` });
  }
});

/**
 * POST /api/messages/send-text — Auto Round-Robin across any ready line
 */
app.post('/api/messages/send-text', async (req, res) => {
  const readySessions = Array.from(sessions.values()).filter(s => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ error: 'No WhatsApp lines are currently in READY status' });
  }

  roundRobinIndex = (roundRobinIndex + 1) % readySessions.length;
  const chosen = readySessions[roundRobinIndex];

  const { chatId, text, allowGroup } = req.body;
  const isGroup = String(chatId).includes('@g.us') || String(chatId).startsWith('120363');
  if (isGroup && !allowGroup) {
    return res.status(400).json({ error: 'Safety guard: sending messages to WhatsApp groups is strictly disabled' });
  }
  if (!isGroup && String(chatId).replace(/\D/g, '').length > 15) {
    return res.status(400).json({ error: 'Safety guard: invalid phone number length' });
  }
  if (!chatId || !text) {
    return res.status(400).json({ error: 'Missing required parameters: chatId and text' });
  }

  try {
    const sendPromise = new Promise((resolve, reject) => {
      chosen.messageQueue.push({ chatId, text, resolve, reject, allowGroup: Boolean(allowGroup) });
      processQueue(chosen.id);
    });

    const result = await sendPromise;
    res.json({ ...result, routedSession: chosen.id });
  } catch (err) {
    res.status(500).json({ error: `Send failed on ${chosen.id}: ${err.message}` });
  }
});

/**
 * POST /api/groups/join — Join group via invite link or code immediately
 */
app.post('/api/groups/join', async (req, res) => {
  const { inviteLink, inviteCode, sessionId } = req.body;
  const rawInput = String(inviteLink || inviteCode || '').trim();
  const codeMatch = rawInput.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
  const code = codeMatch ? codeMatch[1] : rawInput.replace(/[^A-Za-z0-9_-]/g, '');

  if (!code) {
    return res.status(400).json({ ok: false, error: 'invalid_invite_code_or_link' });
  }

  let targetSession = null;
  if (sessionId) {
    targetSession = resolveSession(sessionId);
  } else {
    // Prefer line-3 as authoritative authenticated session, fallback to any ready line
    targetSession = sessions.get('line-3') || Array.from(sessions.values()).find(s => s.status === 'READY' && s.client);
  }

  if (!targetSession || targetSession.status !== 'READY' || !targetSession.client) {
    return res.status(503).json({ ok: false, error: 'no_ready_session_available_to_join_group' });
  }

  const s = targetSession;
  try {
    console.log(`[${s.id}] 🚀 Executing joinGroup for code ${code}...`);

    // 1. Native open-wa client methods
    if (typeof s.client.joinGroupViaLink === 'function') {
      try {
        const joinRes = await s.client.joinGroupViaLink(code);
        if (joinRes && typeof joinRes === 'string' && joinRes.startsWith('ERROR:')) {
          console.warn(`[${s.id}] joinGroupViaLink returned error string: ${joinRes} — trying fallback`);
        } else if (joinRes) {
          return res.json({ ok: true, method: 'joinGroupViaLink', result: joinRes, sessionId: s.id, code });
        }
      } catch (err) {
        console.warn(`[${s.id}] joinGroupViaLink threw: ${err.message}`);
      }
    }
    if (typeof s.client.acceptInvite === 'function') {
      try {
        const joinRes = await s.client.acceptInvite(code);
        if (joinRes && typeof joinRes === 'string' && joinRes.startsWith('ERROR:')) {
          console.warn(`[${s.id}] acceptInvite returned error string: ${joinRes} — trying fallback`);
        } else if (joinRes) {
          return res.json({ ok: true, method: 'acceptInvite', result: joinRes, sessionId: s.id, code });
        }
      } catch (err) {
        console.warn(`[${s.id}] acceptInvite threw: ${err.message}`);
      }
    }

    // 2. Evaluate in WhatsApp Web page context
    if (typeof s.client.evaluate === 'function') {
      const evalRes = await s.client.evaluate(async (inviteCode) => {
        const store = window.Store;
        let groupInfo = null;
        const matchingStoreKeys = store ? Object.keys(store).filter(k => /invite|group/i.test(k)) : [];

        try {
          if (store?.GroupInviteInfo?.sendQueryGroupInviteCode) {
            groupInfo = await store.GroupInviteInfo.sendQueryGroupInviteCode(inviteCode);
          } else if (store?.InviteInfo?.sendQueryGroupInvite) {
            groupInfo = await store.InviteInfo.sendQueryGroupInvite(inviteCode);
          }
        } catch (_) {}

        const groupActionKeys = store?.GroupActions ? Object.keys(store.GroupActions) : [];
        const groupActionProto = store?.GroupActions ? Object.getOwnPropertyNames(Object.getPrototypeOf(store.GroupActions)) : [];

        // Direct join methods
        if (store?.GroupActions?.sendJoinGroupViaInvite) {
          try {
            const r = await store.GroupActions.sendJoinGroupViaInvite(inviteCode);
            return { ok: true, type: 'Store.GroupActions.sendJoinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'Store.GroupActions.sendJoinGroupViaInvite', groupInfo, groupActionKeys, groupActionProto };
          }
        }
        if (store?.GroupActions?.joinGroupViaInvite) {
          try {
            const r = await store.GroupActions.joinGroupViaInvite(inviteCode);
            return { ok: true, type: 'Store.GroupActions.joinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'Store.GroupActions.joinGroupViaInvite', groupInfo, groupActionKeys, groupActionProto };
          }
        }
        if (store?.GroupInvite?.sendJoinGroupViaInvite) {
          try {
            const r = await store.GroupInvite.sendJoinGroupViaInvite(inviteCode);
            return { ok: true, type: 'Store.GroupInvite.sendJoinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'Store.GroupInvite.sendJoinGroupViaInvite', groupInfo };
          }
        }
        if (store?.Invite?.sendJoinGroupViaInvite) {
          try {
            const r = await store.Invite.sendJoinGroupViaInvite(inviteCode);
            return { ok: true, type: 'Store.Invite.sendJoinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'Store.Invite.sendJoinGroupViaInvite', groupInfo };
          }
        }
        if (store?.GroupInviteV4?.joinGroupViaInvite) {
          try {
            const r = await store.GroupInviteV4.joinGroupViaInvite(inviteCode);
            return { ok: true, type: 'Store.GroupInviteV4.joinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'Store.GroupInviteV4.joinGroupViaInvite', groupInfo };
          }
        }

        let reqMatches = [];
        if (typeof require === 'function') {
          const names = [
            'WAWebGroupInviteAction', 'WAWebGroupJoinAction', 'WAWebGroupAcceptInviteAction',
            'WAWebAcceptGroupInviteAction', 'WAWebJoinGroupAction', 'WAWebGroupInviteV4Action',
            'WAWebGroupQueryInviteCodeAction', 'WAWebQueryGroupInviteCodeAction',
            'WAWebGroupInviteInfo', 'WAWebGroupInvite', 'WAWebCmd'
          ];
          for (const n of names) {
            try {
              const mod = require(n);
              if (mod) reqMatches.push({ name: n, keys: Object.keys(mod) });
            } catch (_) {}
          }
        }

        const wapQueryGroupKeys = store?.WapQuery ? Object.keys(store.WapQuery).filter(k => /invite|group|join/i.test(k)) : [];

        // Check if any required module has invite accept function
        for (const m of reqMatches) {
          try {
            const mod = require(m.name);
            for (const fnName of ['joinGroupViaInvite', 'sendJoinGroupViaInvite', 'acceptInvite', 'joinGroupWithInvite', 'acceptGroupInvite']) {
              if (typeof mod[fnName] === 'function') {
                const r = await mod[fnName](inviteCode);
                return { ok: true, type: `${m.name}.${fnName}`, r, groupInfo, reqMatches };
              }
            }
          } catch (err) {
            console.warn('reqModule call error:', err.message);
          }
        }

        if (store?.WapQuery?.joinGroupViaInvite) {
          try {
            const r = await store.WapQuery.joinGroupViaInvite(inviteCode);
            return { ok: true, type: 'store.WapQuery.joinGroupViaInvite', r, groupInfo };
          } catch (e) {
            return { ok: false, error: e.message, type: 'store.WapQuery.joinGroupViaInvite', groupInfo, wapQueryGroupKeys };
          }
        }

        // URL Accept Navigation fallback
        try {
          window.location.href = `https://web.whatsapp.com/accept?code=${inviteCode}`;
          return { ok: true, type: 'location_accept_navigated', groupInfo, matchingStoreKeys, groupActionKeys, reqMatches, wapQueryGroupKeys };
        } catch (e) {
          return { ok: false, error: e.message, matchingStoreKeys, groupActionKeys, reqMatches, wapQueryGroupKeys };
        }
      }, code);

      // Check for popup Join button if navigation fallback was used
      const transportPage = s.client._transport?.page;
      let clicked = false;
      let pageButtons = [];
      if (transportPage && typeof transportPage.evaluate === 'function') {
        await new Promise(r => setTimeout(r, 2500));
        pageButtons = await transportPage.evaluate(() => {
          return Array.from(document.querySelectorAll('button, div[role="button"]')).map(b => (b.innerText || b.textContent || '').trim()).filter(Boolean);
        }).catch(() => []);

        clicked = await transportPage.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('button, div[role="button"]'));
          const joinBtn = btns.find(b => {
            const t = (b.textContent || '').trim().toLowerCase();
            return t.includes('join group') || t.includes('انضمام') || t.includes('الانضمام');
          });
          if (joinBtn) {
            joinBtn.click();
            return true;
          }
          return false;
        }).catch(() => false);
      }

      return res.json({ ok: true, sessionId: s.id, code, evalRes, clickedJoinButton: clicked, pageButtons });
    }

    return res.status(500).json({ ok: false, error: 'no_evaluate_method' });
  } catch (err) {
    console.error(`[${s.id}] Error in /api/groups/join:`, err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/sessions/:sessionId/restart — Restart / re-pair line
 */
/**
 * POST /api/sessions/:sessionId/check-number
 * Silently probes if a phone/chatId exists on WhatsApp (zero messages sent).
 */
app.post('/api/sessions/:sessionId/check-number', async (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  if (s.status !== 'READY' || !s.client) {
    return res.status(503).json({ error: `Session ${s.id} is not ready (status: ${s.status})` });
  }

  const rawPhone = req.body.phone || req.body.chatId || req.body.number;
  if (!rawPhone) {
    return res.status(400).json({ error: 'Missing required parameter: phone, chatId, or number' });
  }

  const formattedChatId = String(rawPhone).includes('@') ? String(rawPhone) : `${String(rawPhone).replace(/[^\d]/g, '')}@c.us`;

  try {
    let result = null;
    if (typeof s.client.checkNumberStatus === 'function') {
      result = await s.client.checkNumberStatus(formattedChatId);
    } else if (typeof s.client.getContact === 'function') {
      result = await s.client.getContact(formattedChatId);
    }

    const exists = Boolean(
      result &&
      (result.status === 200 || result.canReceiveMessage === true || (result.id && result.id._serialized))
    );

    res.json({
      ok: true,
      exists,
      status: result && result.status ? result.status : (exists ? 200 : 404),
      canReceiveMessage: result && result.canReceiveMessage !== undefined ? result.canReceiveMessage : exists,
      isBusiness: Boolean(result && result.isBusiness),
      chatId: formattedChatId,
      session: s.id,
      raw: result
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: `checkNumberStatus failed: ${err.message}`, chatId: formattedChatId, session: s.id });
  }
});

/**
 * POST /api/check-number — Auto Round-Robin check across ready sessions
 */
app.post('/api/check-number', async (req, res) => {
  const readySessions = Array.from(sessions.values()).filter(s => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ error: 'No WhatsApp lines are currently in READY status' });
  }

  roundRobinIndex = (roundRobinIndex + 1) % readySessions.length;
  const chosen = readySessions[roundRobinIndex];

  const rawPhone = req.body.phone || req.body.chatId || req.body.number;
  if (!rawPhone) {
    return res.status(400).json({ error: 'Missing required parameter: phone, chatId, or number' });
  }

  const formattedChatId = String(rawPhone).includes('@') ? String(rawPhone) : `${String(rawPhone).replace(/[^\d]/g, '')}@c.us`;

  try {
    let result = null;
    if (typeof chosen.client.checkNumberStatus === 'function') {
      result = await chosen.client.checkNumberStatus(formattedChatId);
    }
    const exists = Boolean(
      result &&
      (result.status === 200 || result.canReceiveMessage === true || (result.id && result.id._serialized))
    );

    res.json({
      ok: true,
      exists,
      status: result && result.status ? result.status : (exists ? 200 : 404),
      canReceiveMessage: result && result.canReceiveMessage !== undefined ? result.canReceiveMessage : exists,
      isBusiness: Boolean(result && result.isBusiness),
      chatId: formattedChatId,
      session: chosen.id
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: `check-number failed on ${chosen.id}: ${err.message}`, chatId: formattedChatId });
  }
});

/**
 * POST /api/numbers/verify-batch — Verify a batch of candidate numbers silently
 */
app.post('/api/numbers/verify-batch', async (req, res) => {
  const readySessions = Array.from(sessions.values()).filter(s => s.status === 'READY' && s.client);
  if (!readySessions.length) {
    return res.status(503).json({ error: 'No WhatsApp lines are currently in READY status' });
  }

  const numbers = req.body.numbers;
  if (!Array.isArray(numbers) || !numbers.length) {
    return res.status(400).json({ error: 'Missing required parameter: numbers array' });
  }

  const results = [];
  for (let i = 0; i < numbers.length; i++) {
    const raw = numbers[i];
    const target = String(raw).includes('@') ? String(raw) : `${String(raw).replace(/[^\d]/g, '')}@c.us`;
    const chosen = readySessions[i % readySessions.length];
    try {
      let r = null;
      if (typeof chosen.client.checkNumberStatus === 'function') {
        r = await chosen.client.checkNumberStatus(target);
      }
      const exists = Boolean(r && (r.status === 200 || r.canReceiveMessage === true));
      results.push({ number: raw, chatId: target, exists, isBusiness: Boolean(r && r.isBusiness) });
    } catch (e) {
      results.push({ number: raw, chatId: target, exists: false, error: e.message });
    }
    // Safe anti-rate-limit delay between checks
    if (i < numbers.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  res.json({
    ok: true,
    total: numbers.length,
    validCount: results.filter(r => r.exists).length,
    invalidCount: results.filter(r => !r.exists).length,
    results
  });
});

app.post('/api/sessions/:sessionId/restart', async (req, res) => {
  const s = sessions.get(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });

  if (s.keepAliveTimer) {
    clearInterval(s.keepAliveTimer);
    s.keepAliveTimer = null;
  }
  if (s.client) {
    try {
      await s.client.kill();
    } catch (_) {}
    s.client = null;
  }
  s.manualLogout = false;
  s.status = 'RESTARTING';
  s.qrDataUrl = null;
  s.phone = null;

  initSession(s.id);
  res.json({ ok: true, message: `Session ${s.id} restarted` });
});

/**
 * POST /api/sessions/:sessionId/logout — Explicit manual Sign Out ONLY.
 * Requires { confirm: true } in the request body; automatic reconnect/stateChange
 * handlers never invoke credential deletion.
 */
app.post('/api/sessions/:sessionId/logout', async (req, res) => {
  const expectedOpenwaKey = process.env.OPENWA_API_KEY || '';
  if (expectedOpenwaKey) {
    const provided = (
      req.headers['x-api-key'] ||
      req.headers['apikey'] ||
      req.headers['authorization']?.replace(/^Bearer\s+/i, '') ||
      req.query.key ||
      ''
    );
    const allowed = [
      expectedOpenwaKey,
      ADMIN_API_KEY,
      OPERATOR_KEY,
      process.env.WHATSAPP_API_KEY,
      process.env.RUNNER_API_KEY,
    ].filter(Boolean);
    if (!allowed.includes(String(provided))) {
      return res.status(401).json({ error: 'Unauthorized: valid API key required for manual session logout' });
    }
  }

  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: 'Confirmation required: pass { "confirm": true } to sign out' });
  }

  const s = sessions.get(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });

  s.manualLogout = true;
  if (s.keepAliveTimer) {
    clearInterval(s.keepAliveTimer);
    s.keepAliveTimer = null;
  }

  if (s.client) {
    try {
      if (typeof s.client.logout === 'function') {
        await s.client.logout().catch(() => {});
      }
    } catch (_) {}
    try {
      await s.client.kill().catch(() => {});
    } catch (_) {}
    s.client = null;
  }

  s.phone = null;
  s.pushName = null;
  s.qrDataUrl = null;
  s.qrAscii = null;
  s.engineLoaded = false;
  s.status = 'SIGNED_OUT';
  s.error = null;

  const filesToDelete = [
    path.join(AUTH_BASE_DIR, `${s.id}.data.json`),
    path.join(AUTH_BASE_DIR, `${s.id}.data.json.vault`),
    path.join(AUTH_BASE_DIR, `${s.id}.data.json.bak`),
    path.join(AUTH_BASE_DIR, '.vault', `${s.id}.data.json.bak`),
  ];
  for (const fp of filesToDelete) {
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch (_) {}
  }

  // The Baileys driver keeps its credentials in its own folder, and an explicit
  // sign-out is the only thing allowed to clear it.
  if (isBaileysEngine()) {
    try {
      const { baileysAuthDir, clearBaileysAuth } = require('./src/baileys-adapter');
      clearBaileysAuth(baileysAuthDir(AUTH_BASE_DIR, s.id));
    } catch (err) {
      console.warn(`[${s.id}] Could not clear Baileys credentials:`, err.message);
    }
  }

  if (req.body?.reinit === true) {
    s.manualLogout = false;
    initSession(s.id);
  }

  res.json({
    ok: true,
    sessionId: s.id,
    status: s.status === 'READY' ? 'ready' : s.status.toLowerCase(),
    relinkRequired: true,
    manualLogout: true,
  });
});

/**
 * GET/POST/DELETE /api/sessions/:sessionId/webhooks — Per-session webhook subscriptions
 */
app.get('/api/sessions/:sessionId/webhooks', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  res.json({ ok: true, sessionId: s.id, webhooks: s.webhooks || [], bridge: appBridge.status() });
});

app.post('/api/sessions/:sessionId/webhooks', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  const { url, events, headers } = req.body || {};
  if (!url || !/^https?:\/\//i.test(String(url))) {
    return res.status(400).json({ error: 'Valid webhook url is required' });
  }
  s.webhooks = (s.webhooks || []).filter((w) => w.url !== url);
  const entry = {
    url: String(url),
    events: Array.isArray(events) && events.length ? events : ['message.received'],
    headers: headers && typeof headers === 'object' ? headers : {},
    createdAt: new Date().toISOString(),
  };
  s.webhooks.push(entry);
  res.json({ ok: true, sessionId: s.id, webhook: entry, count: s.webhooks.length });
});

app.delete('/api/sessions/:sessionId/webhooks', (req, res) => {
  const s = resolveSession(req.params.sessionId);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  const targetUrl = req.query.url || (req.body && req.body.url);
  if (targetUrl) {
    s.webhooks = (s.webhooks || []).filter((w) => w.url !== targetUrl);
  } else {
    s.webhooks = [];
  }
  res.json({ ok: true, sessionId: s.id, count: s.webhooks.length });
});

app.get('/api/bridge/status', (req, res) => {
  res.json({ ok: true, bridge: appBridge.status() });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * WhatsApp Broker Group RAG Harvester Endpoints
 * ─────────────────────────────────────────────────────────────────────────────
 */

// GET /api/harvester/stream — Server-Sent Events (SSE) for live map alerts
app.get('/api/harvester/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });
  res.write('event: connected\ndata: {"status":"listening"}\n\n');
  harvesterInstance.addSseClient(res);
});

// GET /api/harvester/recent — Recent harvested units with coordinates
app.get('/api/harvester/recent', (req, res) => {
  res.json(harvesterInstance.recentUnits);
});

// GET /api/harvester/stats — Live metrics
app.get('/api/harvester/stats', (req, res) => {
  res.json(harvesterInstance.getStatsSummary());
});

// POST /api/harvester/simulate — Quick testing endpoint to trigger a fake broker drop
app.post('/api/harvester/simulate', async (req, res) => {
  // 2026-12-20: this writes a real harvested unit from a made-up message. It is
  // a test hook, so it answers 404 unless the operator turns it on.
  if (process.env.HARVESTER_SIMULATE !== '1') {
    return res.status(404).json({ ok: false, error: 'not_found' });
  }
  const sampleMessages = [
    'متاح شقة للبيع في ميفيدا التجمع الخامس مساحة 200م 3 غرف الترا سوبر لوكس مطلوب 14.5 مليون كاش تواصل 010000000001',
    'فيلا مستقلة للايجار بماونتن فيو هايد بارك مساحة 450م بحمام سباحة مفروشة مطلوب 85 الف شهريا 010000000002',
    'تاون هاوس للبيع في فيفث سكوير المراسم 250 متر استلام فوري السعر 18 مليون كاش 010000000003',
    'شقة للايجار في الرحاب المرحلة التاسعة 131 متر 3 نوم و 2 حمام اول سكن 30,000 ج 010000000004',
    'بنتهاوس للبيع في بالم هيلز نيو كايرو 280م + 100م روف فيو لاند سكيب مطلوب 22 مليون 010000000005'
  ];
  const text = req.body.text || sampleMessages[Math.floor(Math.random() * sampleMessages.length)];
  const simulatedMsg = {
    body: text,
    author: req.body.sender || '201000000000@c.us',
    sender: { pushname: 'Broker Partner' },
    isGroupMsg: true,
    chat: { name: 'New Cairo Brokers VIP' }
  };
  const unit = await harvesterInstance.handleIncomingMessage('simulated', simulatedMsg);
  res.json({ ok: true, unit });
});

app.use(express.static(path.join(__dirname, 'public')));

const mapLimiter = rateLimit ? rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
}) : (req, res, next) => next();

app.get('/map', mapLimiter, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'map-station.html'));
});

/**
 * Embedded Web Dashboard
 */
app.get('/', (req, res) => {
  res.send(renderDashboardHtml());
});
app.get('/dashboard', (req, res) => {
  res.send(renderDashboardHtml());
});

function renderDashboardHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sierra Estates — 8-Line WhatsApp Gateway</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: #111827;
      --card-border: #1f293d;
      --gold: #d4af37;
      --gold-light: #f3e5ab;
      --text: #f9fafb;
      --text-muted: #9ca3af;
      --green: #10b981;
      --yellow: #f59e0b;
      --red: #ef4444;
      --blue: #3b82f6;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      padding: 24px;
      min-height: 100vh;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--card-border);
      margin-bottom: 24px;
      flex-wrap: wrap;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .logo-badge {
      background: linear-gradient(135deg, var(--gold), #997a15);
      color: #000;
      font-weight: 800;
      font-size: 18px;
      padding: 8px 14px;
      border-radius: 8px;
      letter-spacing: 1px;
    }
    h1 {
      font-size: 22px;
      font-weight: 700;
      color: var(--text);
    }
    .subtitle {
      font-size: 13px;
      color: var(--text-muted);
      margin-top: 2px;
    }
    .stats-bar {
      display: flex;
      gap: 20px;
      background: #151d30;
      padding: 10px 18px;
      border-radius: 10px;
      border: 1px solid var(--card-border);
    }
    .stat-item {
      display: flex;
      flex-direction: column;
    }
    .stat-label {
      font-size: 11px;
      text-transform: uppercase;
      color: var(--text-muted);
      letter-spacing: 0.5px;
    }
    .stat-val {
      font-size: 16px;
      font-weight: 700;
      color: var(--gold-light);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: 20px;
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      position: relative;
      transition: border-color 0.2s, transform 0.2s;
    }
    .card:hover {
      border-color: #2e3e5c;
      transform: translateY(-2px);
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }
    .card-title {
      font-size: 16px;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .badge {
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 6px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .badge-ready { background: rgba(16, 185, 129, 0.2); color: var(--green); border: 1px solid rgba(16, 185, 129, 0.4); }
    .badge-qr { background: rgba(245, 158, 11, 0.2); color: var(--yellow); border: 1px solid rgba(245, 158, 11, 0.4); animation: pulse 2s infinite; }
    .badge-starting { background: rgba(59, 130, 246, 0.2); color: var(--blue); border: 1px solid rgba(59, 130, 246, 0.4); }
    .badge-disconnected { background: rgba(239, 68, 68, 0.2); color: var(--red); border: 1px solid rgba(239, 68, 68, 0.4); }
    @keyframes pulse { 0% { opacity: 0.7; } 50% { opacity: 1; } 100% { opacity: 0.7; } }
    
    .card-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 220px;
      background: #0d121e;
      border-radius: 8px;
      padding: 12px;
      border: 1px dashed #1e293b;
    }
    .qr-img {
      width: 190px;
      height: 190px;
      border-radius: 8px;
      background: #fff;
      padding: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.5);
    }
    .qr-hint {
      margin-top: 10px;
      font-size: 12px;
      color: var(--gold-light);
      text-align: center;
    }
    .ready-info {
      text-align: center;
    }
    .phone-number {
      font-size: 20px;
      font-weight: 700;
      color: #fff;
      margin-top: 8px;
      letter-spacing: 0.5px;
    }
    .push-name {
      font-size: 13px;
      color: var(--text-muted);
      margin-top: 4px;
    }
    .sent-counter {
      margin-top: 14px;
      font-size: 12px;
      color: var(--gold);
      background: rgba(212, 175, 55, 0.1);
      padding: 4px 12px;
      border-radius: 20px;
      display: inline-block;
    }
    .card-footer {
      margin-top: 14px;
      display: flex;
      gap: 8px;
    }
    button {
      flex: 1;
      background: #1f2937;
      color: #fff;
      border: 1px solid #374151;
      padding: 8px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s;
    }
    button:hover {
      background: #374151;
    }
    .btn-test {
      background: rgba(212, 175, 55, 0.2);
      border-color: rgba(212, 175, 55, 0.4);
      color: var(--gold-light);
    }
    .btn-test:hover {
      background: rgba(212, 175, 55, 0.35);
    }
    .test-box {
      margin-top: 10px;
      display: none;
      flex-direction: column;
      gap: 6px;
    }
    .test-box input {
      background: #090d16;
      border: 1px solid var(--card-border);
      color: #fff;
      padding: 6px 10px;
      border-radius: 4px;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <div class="logo-badge">SE</div>
      <div>
        <h1>Sierra Estates — 8-Line WhatsApp Gateway</h1>
        <div class="subtitle">OpenWA Multi-Session Controller · New Cairo Real Estate Outreach</div>
      </div>
    </div>
    <div class="stats-bar">
      <div class="stat-item">
        <span class="stat-label">Lines Online</span>
        <span class="stat-val" id="online-count">0 / 8</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">Total Sent</span>
        <span class="stat-val" id="total-sent">0</span>
      </div>
      <div class="stat-item">
        <span class="stat-label">API Port</span>
        <span class="stat-val">2785</span>
      </div>
    </div>
    <a href="/map" target="_blank" style="text-decoration:none; display:flex; align-items:center; gap:8px; background:linear-gradient(135deg, var(--gold), #997a15); color:#000; font-weight:800; font-size:13px; padding:10px 18px; border-radius:8px; box-shadow:0 4px 15px rgba(212,175,55,0.3); transition:transform 0.2s;">
      🗺️ Launch Live Broker Map Station
    </a>
  </div>

  <div class="grid" id="sessions-grid">
    <!-- Populated dynamically via JS -->
  </div>

  <script>
    async function fetchSessions() {
      try {
        const res = await fetch('/api/sessions');
        if (!res.ok) return;
        const list = await res.json();
        renderSessions(list);
      } catch (err) {
        console.error('Failed to poll sessions:', err);
      }
    }

    // Turns the engine's raw error into one sentence an operator can act on,
    // so the page explains itself without a curl.
    function whyDown(err) {
      const e = String(err || '');
      if (/Cannot find module/i.test(e)) {
        return 'A dependency is missing. Run: npm ci  (in apps/agents/whatsapp-multi-session), then restart the gateway.';
      }
      if (/Could not find (expected )?browser|Failed to launch the browser process/i.test(e)) {
        return 'No usable Chrome. Install Chrome, or set CHROME_BIN to chrome.exe, then restart the line.';
      }
      if (/Target closed|Protocol error|browser has disconnected/i.test(e)) {
        return 'The browser crashed or was closed. Press Restart on this line.';
      }
      if (/SingletonLock|EBUSY|EPERM|profile/i.test(e)) {
        return 'The session profile is locked by another process. Close every chrome.exe and press Restart.';
      }
      if (/Timeout|timed out/i.test(e)) {
        return 'The engine did not answer in time. Press Restart; if it repeats, run the doctor.';
      }
      return '';
    }

    function escapeHtml(v) {
      return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function renderSessions(list) {
      const grid = document.getElementById('sessions-grid');
      let readyCount = 0;
      let totalSentCount = 0;

      grid.innerHTML = list.map(s => {
        if (s.status === 'ready') readyCount++;
        totalSentCount += (s.totalSent || 0);

        let badgeClass = 'badge-disconnected';
        let badgeText = s.status;
        if (s.status === 'ready') { badgeClass = 'badge-ready'; badgeText = 'READY'; }
        else if (s.status === 'scan_qr' || s.hasQr) { badgeClass = 'badge-qr'; badgeText = 'SCAN QR'; }
        else if (s.status === 'starting' || s.status === 'initializing') { badgeClass = 'badge-starting'; badgeText = 'STARTING'; }
        else if (s.status === 'error') { badgeClass = 'badge-disconnected'; badgeText = 'ERROR'; }

        let bodyContent = '';
        if (s.status === 'ready') {
          bodyContent = \`
            <div class="ready-info">
              <div style="font-size: 38px;">📱</div>
              <div class="phone-number">+\${s.phone || 'Connected'}</div>
              <div class="push-name">\${s.pushName || s.name}</div>
              <div class="sent-counter">\${s.totalSent || 0} messages sent</div>
            </div>
          \`;
        } else if (s.hasQr) {
          bodyContent = \`
            <img class="qr-img" src="/api/sessions/\${s.id}" onerror="this.src=''" id="qr-\${s.id}" />
            <div class="qr-hint">Scan with WhatsApp on SIM \${s.name}</div>
          \`;
        } else if (s.error) {
          // Never hide the engine error behind a generic spinner again: the card
          // shows the actual message the worker recorded in s.error.
          bodyContent = \`
            <div style="text-align:center; color: var(--text-muted); font-size: 13px;">
              <div style="font-size: 32px; margin-bottom: 8px;">⚠️</div>
              <div style="color: #f87171; font-weight: 600; margin-bottom: 6px; word-break: break-word;">\${escapeHtml(s.error)}</div>
              \${whyDown(s.error) ? \`<div style="font-size: 12px; color: #fbbf24; margin-bottom: 6px; line-height: 1.4;">\${escapeHtml(whyDown(s.error))}</div>\` : ''}
              <div style="font-size: 11px; color: #64748b;">status: \${escapeHtml(s.status)}</div>
            </div>
          \`;
        } else {
          bodyContent = \`
            <div style="text-align:center; color: var(--text-muted); font-size: 13px;">
              <div style="font-size: 32px; margin-bottom: 8px;">⏳</div>
              <div>Starting browser engine...</div>
              <div style="font-size: 11px; margin-top: 4px; color: #64748b;">status: \${escapeHtml(s.status)} — (Staggered launch)</div>
            </div>
          \`;
        }

        return \`
          <div class="card" id="card-\${s.id}">
            <div class="card-top">
              <div class="card-title">
                <span>SIM \${s.name.replace('line-', '#')}</span>
              </div>
              <span class="badge \${badgeClass}">\${badgeText}</span>
            </div>
            <div class="card-body">
              \${bodyContent}
            </div>
            <div class="card-footer">
              <button onclick="restartSession('\${s.id}')">Restart</button>
              \${s.status === 'ready' ? \`<button class="btn-test" onclick="toggleTestBox('\${s.id}')">Test Send</button>\` : ''}
            </div>
            <div class="test-box" id="test-box-\${s.id}">
              <input type="text" placeholder="Recipient: 2010xxxxxxxx" id="recipient-\${s.id}" />
              <input type="text" placeholder="Message text" id="msg-\${s.id}" value="Sierra Estates test ping" />
              <button class="btn-test" onclick="sendTestMessage('\${s.id}')">Send Test Ping</button>
            </div>
          </div>
        \`;
      }).join('');

      document.getElementById('online-count').textContent = \`\${readyCount} / \${list.length}\`;
      document.getElementById('total-sent').textContent = totalSentCount;

      // Update QR images directly for lines that need them
      list.forEach(async (s) => {
        if (s.hasQr) {
          try {
            const r = await fetch('/api/sessions/' + s.id);
            const d = await r.json();
            const img = document.getElementById('qr-' + s.id);
            if (img && d.qrDataUrl) img.src = d.qrDataUrl;
          } catch (_) {}
        }
      });
    }

    function toggleTestBox(id) {
      const el = document.getElementById('test-box-' + id);
      el.style.display = el.style.display === 'flex' ? 'none' : 'flex';
    }

    async function sendTestMessage(id) {
      const recipient = document.getElementById('recipient-' + id).value.trim();
      const text = document.getElementById('msg-' + id).value.trim();
      if (!recipient || !text) return alert('Please enter phone and message');

      try {
        const res = await fetch(\`/api/sessions/\${id}/messages/send-text\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId: recipient, text })
        });
        const d = await res.json();
        if (res.ok) alert('Message sent successfully! ID: ' + (d.data?.messageId || 'ok'));
        else alert('Failed: ' + (d.error || 'unknown error'));
      } catch (err) {
        alert('Network error: ' + err.message);
      }
    }

    async function restartSession(id) {
      if (!confirm(\`Restart line \${id}?\`)) return;
      await fetch(\`/api/sessions/\${id}/restart\`, { method: 'POST' });
      fetchSessions();
    }

    // Auto-poll every 3.5 seconds
    fetchSessions();
    setInterval(fetchSessions, 3500);
  </script>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Server Boot & Shutdown
// ─────────────────────────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------
// Browser resolution and the startup gate
//
// The engine is @open-wa/wa-automate on Puppeteer: it drives Chromium over CDP.
// It cannot drive Firefox at all, and Puppeteer's own bundled Chromium is frozen
// at the version that shipped with the package (Chrome 131 for puppeteer 23.11),
// which WhatsApp Web answers with an "update your browser" page that nobody on
// the machine can act on.
//
// So the station drives the real Chrome (or Edge) installed on this machine,
// which updates itself, and it refuses to start on anything else. The rules live
// in ./browser-preflight.js so they can be tested without a browser; this file
// only asks it and acts on the answer.
// -----------------------------------------------------------------------------
let browserRuntimeState = null;

/** The one browser this process will drive, resolved and checked once. */
function browserRuntime() {
  if (!browserRuntimeState) {
    browserRuntimeState = browserPreflight.runBrowserPreflight({ requireWhatsApp: false });
  }
  return browserRuntimeState;
}

/** The executable the engine actually started, or '' when it cannot be read. */
async function spawnedBrowserPath(client) {
  try {
    if (!client || typeof client.getPage !== 'function') return '';
    const page = await client.getPage();
    if (!page || typeof page.browser !== 'function') return '';
    const browser = page.browser();
    if (!browser || typeof browser.process !== 'function') return '';
    const proc = browser.process();
    return proc && proc.spawnfile ? String(proc.spawnfile) : '';
  } catch (_) {
    return '';
  }
}

function sameBrowserPath(a, b) {
  const norm = (value) => String(value || '').replace(/\//g, '\\').toLowerCase();
  return Boolean(a) && Boolean(b) && norm(a) === norm(b);
}

/**
 * Refuse to start on a browser that cannot carry WhatsApp, in plain words, and
 * name the browser that will be driven when it can.
 */
function verifyBrowserBeforeStart() {
  const runtime = browserRuntime();
  if (!runtime.ok) {
    process.stderr.write(browserPreflight.formatFailure(runtime));
    process.exit(1);
  }

  console.log(`[startup-check] Browser: ${runtime.name} ${runtime.version} (${runtime.path})`);
  console.log(`[startup-check] Browser source: ${runtime.source}`);

  // The version gate cannot see everything: WhatsApp also refuses engines it
  // considers too far behind even when the number looks fine. Open the page once
  // in a throwaway profile and read what came back. An unsupported-browser page
  // stops the station; an unreachable page is only a warning, because a machine
  // with no network at boot should still come up and reconnect.
  const probe = browserPreflight.checkWhatsApp({
    binPath: runtime.path,
    platform: process.platform,
    userAgent: runtime.userAgent,
    timeoutMs: 25000,
  });
  runtime.whatsappProbe = { ...probe, at: new Date().toISOString() };

  if (probe.ok) {
    console.log(`[startup-check] WhatsApp Web accepted the browser (${probe.ms} ms)`);
    return;
  }
  if (probe.reason === 'unsupported-page') {
    runtime.ok = false;
    runtime.reason = probe.reason;
    runtime.message =
      `web.whatsapp.com answered ${runtime.name} ${runtime.version} with an unsupported-browser page, so the station ` +
      `would sit behind an "update your browser" wall. Update ${runtime.name} (it updates itself, so opening it once is ` +
      `usually enough) or install the current Chrome, then start the station again. Page said: "${probe.detail}"`;
    process.stderr.write(browserPreflight.formatFailure(runtime));
    process.exit(1);
  }
  console.warn(
    `[startup-check] Could not confirm WhatsApp Web in ${runtime.name}: ${probe.reason} (${probe.detail}). ` +
      'Starting anyway; the line reports its own state.',
  );
}

/** What /api/health reports about the browser the station is driving. */
function describeBrowser() {
  // No browser is launched under the WebSocket engine, so there is nothing
  // honest to report here; /api/health carries the engine name instead.
  if (isBaileysEngine()) return null;
  const runtime = browserRuntimeState;
  if (!runtime) return null;
  return {
    name: runtime.name,
    version: runtime.version,
    major: runtime.major,
    engine: runtime.engine,
    path: runtime.path,
    source: runtime.source,
    minMajor: runtime.minMajor,
    bundled: Boolean(runtime.checks && runtime.checks.bundled),
    checkedAt: runtime.checkedAt,
    whatsapp: runtime.whatsappProbe
      ? {
          ok: runtime.whatsappProbe.ok,
          reason: runtime.whatsappProbe.reason,
          ms: runtime.whatsappProbe.ms,
          at: runtime.whatsappProbe.at,
        }
      : null,
  };
}

// The Chrome version gate is the openwa engine's business: baileys launches no
// browser, so there is nothing to check and nothing to refuse.
if (isBaileysEngine()) {
  console.log('[startup-check] Engine: baileys (WebSocket) — no browser is launched, so the Chrome version gate does not apply.');
} else {
  verifyBrowserBeforeStart();
}
const server = app.listen(PORT, () => {
  console.log(`\n═══════════════════════════════════════════════════════════════`);
  console.log(`  Sierra Estates — 8-Line WhatsApp Gateway Active`);
  console.log(`  Dashboard URL: http://localhost:${PORT}`);
  console.log(`  Gateway REST:  http://127.0.0.1:${PORT}/api/sessions`);
  console.log(`  Active Pool:   ${SESSION_IDS.join(', ')}`);
  console.log(
    `  Engine:        ${WA_ENGINE}${isBaileysEngine() ? ' (WebSocket, no browser)' : ' (openwa, WhatsApp Web in Chrome)'}`,
  );
  console.log(`  App Bridge:    ${appBridge.status().enabled ? 'ON' : 'OFF'} → ${appBridge.status().webhookUrl}`);
  console.log(`═══════════════════════════════════════════════════════════════\n`);

  // Pulse the app heartbeat while ≥1 line is READY (honest: no READY
  // lines ⇒ no pulses ⇒ /api/whatsapp/health honestly reports stale).
  appBridge.startHeartbeat(() => Array.from(sessions.values()).some((x) => x.status === 'READY'));

  // Multi-Device keepalive ping: keeps WhatsApp sockets and background Chromium renderer active
  setInterval(async () => {
    for (const [id, s] of sessions.entries()) {
      if (s.status === 'READY' && s.client) {
        try {
          let alive = true;
          if (typeof s.client.isConnected === 'function') {
            alive = await s.client.isConnected();
          } else if (typeof s.client.evaluate === 'function') {
            alive = await s.client.evaluate(() => Boolean(window.Store || document.readyState === 'complete')).catch(() => true);
          }
          if (alive) {
            s.lastActive = new Date().toISOString();
          } else {
            console.warn(`[${id}] Keepalive watchdog: socket is idle or disconnected. Triggering refresh...`);
            if (typeof s.client.refresh === 'function') {
              await s.client.refresh().catch(() => {});
            }
          }
        } catch (pingErr) {
          if (!String(pingErr?.message || '').includes('getConnectionState')) {
            console.warn(`[${id}] Keepalive ping:`, pingErr.message);
          }
        }
      }
    }
  }, 25000);

  startAllSessions();
});

// Graceful cleanup
const cleanShutdown = async () => {
  console.log('\n[Sierra Estates] Shutting down WhatsApp sessions cleanly...');
  server.close();
  for (const [id, s] of sessions.entries()) {
    if (s.client) {
      try {
        await s.client.kill();
      } catch (_) {}
    }
  }
  process.exit(0);
};

process.on('SIGINT', cleanShutdown);
process.on('SIGTERM', cleanShutdown);

