'use strict';

/**
 * Sierra Estates — WhatsApp station browser preflight
 * ───────────────────────────────────────────────────
 * The station drives WhatsApp Web with @open-wa/wa-automate, which is
 * Puppeteer-based. Puppeteer's bundled Chromium is frozen at the version that
 * shipped with the package: it never updates, and WhatsApp Web refuses engines
 * that fall behind. So the station runs on a real, self-updating browser
 * (Google Chrome or Microsoft Edge) and proves it can reach WhatsApp before it
 * opens a single line.
 *
 * What this module answers, once, at startup:
 *   1. which browser will the station drive, and is it a real system browser
 *      (not the copy inside node_modules)?
 *   2. what version is it, and is that version new enough for WhatsApp Web?
 *   3. can that browser actually open https://web.whatsapp.com/ with the user
 *      agent the station will present?
 *
 * A "no" is loud: the caller exits with the plain message from formatFailure()
 * instead of sitting there with an old engine that never loads WhatsApp.
 *
 * Why not Firefox: this engine injects into the Chromium page through
 * Puppeteer's CDP session. Puppeteer cannot drive Firefox with that protocol
 * (its Firefox support is a different, WebDriver BiDi path that wa-automate
 * does not use), so a Firefox binary here would fail inside the library, not at
 * startup. The preflight says so in plain words rather than letting it fail
 * later.
 *
 * Run it by hand on the station machine:
 *   node browser-preflight.js            # human-readable
 *   node browser-preflight.js --json     # machine-readable
 *   node browser-preflight.js --no-whatsapp   # skip the network check
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WHATSAPP_URL = 'https://web.whatsapp.com/';
const DEFAULT_MIN_MAJOR = 120;

/** Environment variables that pin a browser, most specific first. */
const BROWSER_ENV_KEYS = [
  'WHATSAPP_BROWSER_PATH',
  'CHROME_BIN',
  'PUPPETEER_EXECUTABLE_PATH',
  'CHROME_PATH',
];

/** Text WhatsApp Web shows instead of the app when the engine is too old. */
const UNSUPPORTED_PAGE_PATTERNS = [
  /update your browser/i,
  /browser is not supported/i,
  /browser isn'?t supported/i,
  /unsupported browser/i,
  /upgrade your browser/i,
  /latest version of (?:google )?chrome/i,
  /works with the latest version of/i,
];

/** The engine drives Chromium. These are the names that can work. */
const CHROMIUM_ENGINES = new Set(['chrome', 'edge', 'chromium', 'brave']);

function envValue(env, key) {
  const value = env && env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function windowsCandidates(env) {
  const programFiles = envValue(env, 'ProgramFiles') || envValue(env, 'PROGRAMFILES') || 'C:\\Program Files';
  const programFilesX86 =
    envValue(env, 'ProgramFiles(x86)') || envValue(env, 'PROGRAMFILES(X86)') || 'C:\\Program Files (x86)';
  const localAppData = envValue(env, 'LOCALAPPDATA') || envValue(env, 'LocalAppData') || '';

  const chrome = [
    path.win32.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.win32.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  if (localAppData) {
    chrome.push(path.win32.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }

  // Edge ships with Windows 10 and 11 and updates itself, so it is the browser
  // a machine has even when nobody installed Chrome.
  const edge = [
    path.win32.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.win32.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  if (localAppData) {
    edge.push(path.win32.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  }

  return [...chrome, ...edge];
}

function darwinCandidates(env) {
  const home = envValue(env, 'HOME') || '';
  const list = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  if (home) {
    list.push(path.join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'));
    list.push(path.join(home, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'));
  }
  return list;
}

function linuxCandidates() {
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
}

/**
 * Every path the station will consider, in the order it will try them: an
 * explicit environment pin first, then the system installs for this platform.
 *
 * @param {{platform?: string, env?: object, exists?: (p: string) => boolean}} [options]
 * @returns {{path: string, source: string, exists: boolean}[]}
 */
function candidatePaths({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const candidates = [];

  for (const key of BROWSER_ENV_KEYS) {
    const value = envValue(env, key);
    if (value) candidates.push({ path: value, source: `env:${key}` });
  }

  const systemPaths =
    platform === 'win32' ? windowsCandidates(env) : platform === 'darwin' ? darwinCandidates(env) : linuxCandidates();
  for (const value of systemPaths) candidates.push({ path: value, source: 'system' });

  const seen = new Set();
  const unique = [];
  for (const candidate of candidates) {
    const key = platform === 'win32' ? candidate.path.toLowerCase() : candidate.path;
    if (seen.has(key)) continue;
    seen.add(key);
    let present = false;
    try {
      present = Boolean(exists(candidate.path));
    } catch (_) {
      present = false;
    }
    unique.push({ ...candidate, exists: present });
  }
  return unique;
}

/**
 * Which engine a binary is, from its file name. The engine decides whether the
 * station can drive it at all.
 */
function engineOf(binPath) {
  const base = String(binPath || '')
    .split(/[\\/]/)
    .pop()
    .toLowerCase();
  if (base.startsWith('msedge') || base === 'edge') return { engine: 'edge', name: 'Microsoft Edge' };
  if (base.includes('chromium')) return { engine: 'chromium', name: 'Chromium' };
  if (base.includes('brave')) return { engine: 'brave', name: 'Brave' };
  if (base.includes('chrome')) return { engine: 'chrome', name: 'Google Chrome' };
  if (base.includes('firefox')) return { engine: 'firefox', name: 'Firefox' };
  if (base.includes('iexplore')) return { engine: 'iexplore', name: 'Internet Explorer' };
  return { engine: 'unknown', name: base || 'unknown' };
}

/** Pull "131.0.6778.86" out of a version banner or a file-version string. */
function parseVersion(text) {
  const match = /(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text || ''));
  if (!match) return null;
  const parts = match.slice(1).filter((part) => part !== undefined);
  return { version: parts.join('.'), major: Number(match[1]) };
}

/**
 * Read the browser's version. On Windows the version comes from the file's own
 * version resource, because a GUI binary there prints nothing to a console and
 * launching it with --version can flash a window.
 */
function readVersion({ binPath, platform = process.platform, spawn = spawnSync } = {}) {
  if (platform === 'win32') {
    const literal = String(binPath).replace(/'/g, "''");
    const script = `(Get-Item -LiteralPath '${literal}').VersionInfo.ProductVersion`;
    const out = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    });
    // A machine with no PowerShell on PATH (or a policy that removed it) is not
    // a browser failure: skip this probe and let the CLI probe answer.
    const helperMissing = Boolean(out && out.error && (out.error.code === 'ENOENT' || out.error.code === 'EINVAL'));
    if (!helperMissing) {
      const parsed = parseVersion(out && out.stdout);
      if (parsed) return { ok: true, via: 'windows-file-version', ...parsed };
    }
  }

  const out = spawn(binPath, ['--version'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  const parsed = parseVersion(out && (out.stdout || out.stderr));
  if (parsed) return { ok: true, via: 'cli-version', ...parsed };

  return {
    ok: false,
    detail: `could not read a version from ${binPath} (${String((out && (out.stderr || out.stdout)) || 'no output')
      .trim()
      .slice(0, 200)})`,
  };
}

/**
 * The user agent the station will present to WhatsApp Web. It is built from the
 * browser's real major version instead of a pinned string: WhatsApp judges the
 * engine partly by the version in this header, so a stale pinned agent reads as
 * an old browser even when the engine is new.
 */
function userAgentFor(major, { platform = process.platform } = {}) {
  const osToken =
    platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64';
  const version = Number.isFinite(Number(major)) && Number(major) > 0 ? Number(major) : 131;
  return `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;
}

/** A short, safe look at what the page actually said. */
function pageExcerpt(html) {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 200);
}

/**
 * Open web.whatsapp.com in the resolved browser, headless, in a throwaway
 * profile, and read what came back. Nothing here touches the station's own
 * session or stored logins.
 */
function checkWhatsApp({ binPath, platform = process.platform, spawn = spawnSync, userAgent, timeoutMs = 45000 } = {}) {
  const started = Date.now();
  let profileDir = null;
  try {
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-browser-preflight-'));
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--mute-audio',
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=20000',
      '--dump-dom',
    ];
    if (userAgent) args.push(`--user-agent=${userAgent}`);
    if (platform === 'linux') args.push('--no-sandbox');
    args.push(WHATSAPP_URL);

    const out = spawn(binPath, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    const html = String((out && out.stdout) || '');
    const ms = Date.now() - started;

    if (!html.trim()) {
      const stderr = String((out && out.stderr) || '').trim().slice(0, 200);
      return {
        ok: false,
        reason: 'unreachable',
        detail: stderr || 'the browser returned an empty page',
        ms,
      };
    }

    if (UNSUPPORTED_PAGE_PATTERNS.some((pattern) => pattern.test(html))) {
      return {
        ok: false,
        reason: 'unsupported-page',
        detail: pageExcerpt(html),
        ms,
      };
    }

    if (!/whatsapp/i.test(html)) {
      return {
        ok: false,
        reason: 'unrecognized-page',
        detail: pageExcerpt(html) || 'no WhatsApp content in the page',
        ms,
      };
    }

    return { ok: true, reason: 'ok', detail: `opened ${WHATSAPP_URL}`, ms };
  } catch (err) {
    return {
      ok: false,
      reason: 'unreachable',
      detail: String((err && err.message) || err).slice(0, 200),
      ms: Date.now() - started,
    };
  } finally {
    if (profileDir) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }
}

/**
 * The verdict, as a pure function of what was found. Kept separate from the
 * probe so the rules can be tested without a browser on the machine.
 */
function evaluate({
  candidate,
  version,
  whatsapp,
  minMajor = DEFAULT_MIN_MAJOR,
  requireWhatsApp = true,
  allowBundled = false,
} = {}) {
  const result = {
    ok: false,
    reason: null,
    message: '',
    path: candidate ? candidate.path : null,
    source: candidate ? candidate.source : null,
    engine: 'unknown',
    name: 'unknown',
    version: version && version.ok ? version.version : null,
    major: version && version.ok ? version.major : null,
    minMajor,
    checks: { found: Boolean(candidate), bundled: false, version: Boolean(version && version.ok), whatsapp: false },
    whatsapp: whatsapp ? { ok: Boolean(whatsapp.ok), reason: whatsapp.reason || null, detail: whatsapp.detail || null, ms: whatsapp.ms || null } : null,
  };

  if (!candidate) {
    result.reason = 'browser-not-found';
    result.message =
      'No updatable browser found. The station needs Google Chrome or Microsoft Edge installed, because both update themselves. ' +
      'Firefox cannot be used here: the station engine (@open-wa/wa-automate on Puppeteer) drives Chromium only. ' +
      'Install Chrome or Edge, or set WHATSAPP_BROWSER_PATH to chrome.exe or msedge.exe.';
    return result;
  }

  const { engine, name } = engineOf(candidate.path);
  result.engine = engine;
  result.name = name;
  result.checks.bundled = /[\\/]node_modules[\\/]/.test(candidate.path);

  if (!CHROMIUM_ENGINES.has(engine)) {
    result.reason = engine === 'firefox' ? 'firefox-not-supported' : 'unsupported-engine';
    result.message =
      engine === 'firefox'
        ? `The station was pointed at Firefox (${candidate.path}). It cannot drive Firefox: the engine speaks Chromium's protocol, ` +
          'so Firefox fails inside the library instead of at startup. Install Google Chrome or Microsoft Edge, or point ' +
          'WHATSAPP_BROWSER_PATH at chrome.exe or msedge.exe.'
        : `The station was pointed at ${name} (${candidate.path}), which is not a Chromium browser it can drive. ` +
          'Point WHATSAPP_BROWSER_PATH at Chrome or Edge.';
    return result;
  }

  if (result.checks.bundled && !allowBundled) {
    result.reason = 'bundled-browser';
    result.message =
      `The browser resolved to the copy bundled inside node_modules (${candidate.path}). That copy is frozen at the version ` +
      'that shipped with the package, never updates, and WhatsApp Web refuses it. Point the station at the system Chrome or Edge ' +
      '(or set WHATSAPP_BROWSER_PATH).';
    return result;
  }

  if (!version || !version.ok) {
    result.reason = 'version-unknown';
    result.message =
      `Could not read the version of ${name} at ${candidate.path}${version && version.detail ? ` (${version.detail})` : ''}. ` +
      'Without a version the station cannot tell whether WhatsApp Web will accept it, so it stops here.';
    return result;
  }

  if (result.major < minMajor) {
    result.reason = 'browser-too-old';
    result.message =
      `Browser too old: ${name} ${result.version} (major ${result.major}) is below the minimum ${minMajor} this station requires. ` +
      'WhatsApp Web refuses engines that far behind. Update ' +
      `${name} (it updates itself, so opening it once is usually enough) or install the current Chrome or Edge.`;
    return result;
  }

  if (requireWhatsApp) {
    if (!whatsapp || !whatsapp.ok) {
      result.reason = whatsapp && whatsapp.reason ? whatsapp.reason : 'whatsapp-unreachable';
      if (result.reason === 'unsupported-page') {
        result.message =
          `web.whatsapp.com answered ${name} ${result.version} with an unsupported-browser page. The engine is too old for ` +
          `WhatsApp Web even though it opened. Update ${name}, or install the current Chrome or Edge. Page said: "${whatsapp.detail}"`;
      } else if (result.reason === 'unrecognized-page') {
        result.message =
          `web.whatsapp.com opened in ${name} ${result.version}, but the page did not look like WhatsApp ` +
          `(${whatsapp.detail}). Something sits between this machine and WhatsApp; the station will not start on a page it cannot identify.`;
      } else {
        result.message =
          `The browser (${name} ${result.version}) could not open ${WHATSAPP_URL}: ${whatsapp ? whatsapp.detail : 'no result'}. ` +
          'Check this machine\'s network or proxy, then start the station again.';
      }
      return result;
    }
    result.checks.whatsapp = true;
  }

  result.ok = true;
  result.reason = 'ok';
  result.message = `${name} ${result.version} can open ${WHATSAPP_URL}.`;
  return result;
}

/**
 * Resolve the browser, read its version, and prove it can reach WhatsApp.
 *
 * @param {object} [options]
 * @param {string} [options.platform]  defaults to process.platform
 * @param {object} [options.env]       defaults to process.env
 * @param {number} [options.minMajor]  defaults to WHATSAPP_MIN_BROWSER_MAJOR, then MIN_BROWSER_MAJOR, then 120
 * @param {boolean} [options.requireWhatsApp] defaults to true
 * @param {boolean} [options.allowBundled]    defaults to WHATSAPP_BROWSER_ALLOW_BUNDLED=1
 * @param {Function} [options.spawn]
 * @param {Function} [options.exists]
 */
function runBrowserPreflight(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const minMajor =
    Number(options.minMajor || env.WHATSAPP_MIN_BROWSER_MAJOR || env.MIN_BROWSER_MAJOR || DEFAULT_MIN_MAJOR) ||
    DEFAULT_MIN_MAJOR;
  const requireWhatsApp = options.requireWhatsApp !== false;
  const allowBundled =
    options.allowBundled === true || String(env.WHATSAPP_BROWSER_ALLOW_BUNDLED || '').toLowerCase() === '1';
  const spawn = options.spawn || spawnSync;

  const candidates = candidatePaths({ platform, env, exists: options.exists || fs.existsSync });
  // A system browser always wins over a pin that points inside node_modules. A
  // machine whose .env still carries PUPPETEER_EXECUTABLE_PATH (or any pin) at
  // the bundled build should end up on Chrome, not refuse to start while a
  // perfectly good Chrome sits on the same disk. If nothing else is installed,
  // the bundled candidate is reported and refused with its own message.
  const present = candidates.filter((candidate) => candidate.exists);
  const found = present.find((candidate) => !/[\\/]node_modules[\\/]/.test(candidate.path)) || present[0] || null;

  const version = found ? readVersion({ binPath: found.path, platform, spawn }) : null;
  const userAgent = userAgentFor(version && version.ok ? version.major : null, { platform });
  const whatsapp =
    found && requireWhatsApp ? checkWhatsApp({ binPath: found.path, platform, spawn, userAgent }) : null;

  const result = evaluate({ candidate: found, version, whatsapp, minMajor, requireWhatsApp, allowBundled });
  result.checkedAt = new Date().toISOString();
  result.platform = platform;
  result.userAgent = userAgent;
  result.candidates = candidates.map((candidate) => ({ path: candidate.path, source: candidate.source, exists: candidate.exists }));
  return result;
}

/** The message a person reads when the station refuses to start. */
function formatFailure(result) {
  const lines = [
    '',
    '═══════════════════════════════════════════════════════════════',
    '  WhatsApp station stopped: the browser is not usable',
    '═══════════════════════════════════════════════════════════════',
    `  ${result.message}`,
    '',
  ];
  if (result.candidates && result.candidates.length) {
    lines.push('  Browsers looked for:');
    for (const candidate of result.candidates.slice(0, 8)) {
      lines.push(`    ${candidate.exists ? '[found]' : '[     ]'} ${candidate.path}`);
    }
    lines.push('');
  }
  lines.push('  Fix it, then start the station again. Nothing was started and nothing was sent.');
  lines.push('═══════════════════════════════════════════════════════════════');
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  DEFAULT_MIN_MAJOR,
  WHATSAPP_URL,
  BROWSER_ENV_KEYS,
  UNSUPPORTED_PAGE_PATTERNS,
  candidatePaths,
  engineOf,
  parseVersion,
  readVersion,
  userAgentFor,
  checkWhatsApp,
  evaluate,
  runBrowserPreflight,
  formatFailure,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const requireWhatsApp = !argv.includes('--no-whatsapp');
  const minIndex = argv.indexOf('--min-major');
  const minMajor = minIndex >= 0 ? Number(argv[minIndex + 1]) : undefined;

  const result = runBrowserPreflight({ requireWhatsApp, minMajor });
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    process.stdout.write(
      `browser ok: ${result.name} ${result.version} (${result.path})\n` +
        `  source: ${result.source}\n` +
        `  user agent: ${result.userAgent}\n` +
        `  whatsapp: ${result.whatsapp ? result.whatsapp.detail : 'not checked'} (${result.whatsapp ? result.whatsapp.ms : 0} ms)\n`,
    );
  } else {
    process.stderr.write(formatFailure(result));
  }
  process.exit(result.ok ? 0 : 1);
}
