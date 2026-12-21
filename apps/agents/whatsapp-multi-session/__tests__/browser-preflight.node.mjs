'use strict';

/**
 * Tests for the station's browser preflight. No real browser needed: the probes
 * take an injected spawn, so every rule is exercised on its own.
 *
 *   node --test apps/agents/whatsapp-multi-session/__tests__/browser-preflight.node.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

// The station is CommonJS (worker.js), so the module under test is too.
const require = createRequire(import.meta.url);
const preflight = require('../browser-preflight.js');

const WHATSAPP_PAGE =
  '<html><head><title>WhatsApp Web</title></head><body><div id="app">' +
  '<div data-testid="qrcode">Log in to WhatsApp Web</div></div></body></html>';
const OLD_BROWSER_PAGE =
  '<html><body><h1>Update your browser</h1><p>WhatsApp Web works with the latest version of Chrome, Edge, Firefox, or Safari.</p></body></html>';

function fakeSpawn({ stdout = '', stderr = '', calls = [] } = {}) {
  const spawn = (bin, args, options) => {
    calls.push({ bin, args, options });
    return { status: 0, stdout, stderr };
  };
  spawn.calls = calls;
  return spawn;
}

test('an explicit env pin is tried before the system installs', () => {
  const candidates = preflight.candidatePaths({
    platform: 'win32',
    env: { WHATSAPP_BROWSER_PATH: 'D:\\tools\\chrome.exe', ProgramFiles: 'C:\\Program Files' },
    exists: (p) => p === 'D:\\tools\\chrome.exe',
  });
  assert.equal(candidates[0].path, 'D:\\tools\\chrome.exe');
  assert.equal(candidates[0].source, 'env:WHATSAPP_BROWSER_PATH');
  assert.equal(candidates[0].exists, true);
});

test('on Windows Chrome is tried before Edge, and both standard install roots are covered', () => {
  const candidates = preflight.candidatePaths({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
    exists: () => false,
  });
  const paths = candidates.map((c) => c.path.toLowerCase());
  const chromeIndex = paths.findIndex((p) => p.endsWith('google\\chrome\\application\\chrome.exe'));
  const edgeIndex = paths.findIndex((p) => p.endsWith('microsoft\\edge\\application\\msedge.exe'));
  assert.ok(chromeIndex >= 0, 'chrome.exe is a candidate');
  assert.ok(edgeIndex > chromeIndex, 'edge comes after chrome');
  assert.ok(paths.includes('c:\\program files (x86)\\microsoft\\edge\\application\\msedge.exe'));
});

test('engines are recognised from the binary name, including the macOS app path', () => {
  assert.equal(preflight.engineOf('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe').engine, 'chrome');
  assert.equal(preflight.engineOf('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe').engine, 'edge');
  assert.equal(preflight.engineOf('/usr/bin/chromium').engine, 'chromium');
  assert.equal(preflight.engineOf('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome').engine, 'chrome');
  assert.equal(preflight.engineOf('C:\\Program Files\\Mozilla Firefox\\firefox.exe').engine, 'firefox');
});

test('a version is read out of the banners the browsers print', () => {
  assert.deepEqual(preflight.parseVersion('Google Chrome 159.0.8154.58'), { version: '159.0.8154.58', major: 159 });
  assert.deepEqual(preflight.parseVersion('Microsoft Edge 141.0.3537.57\n'), {
    version: '141.0.3537.57',
    major: 141,
  });
  assert.deepEqual(preflight.parseVersion('Chromium 120.0.6099.109 (Official Build)'), {
    version: '120.0.6099.109',
    major: 120,
  });
  assert.equal(preflight.parseVersion('command not found'), null);
});

test('on Windows the version comes from the file, so no window flashes', () => {
  const spawn = fakeSpawn({ stdout: '141.0.3537.57\r\n' });
  const version = preflight.readVersion({ binPath: 'C:\\Program Files\\x\\msedge.exe', platform: 'win32', spawn });
  assert.equal(version.ok, true);
  assert.equal(version.major, 141);
  assert.equal(version.via, 'windows-file-version');
  assert.equal(spawn.calls.length, 1, 'only the file-version probe runs, never the binary itself');
  assert.equal(spawn.calls[0].bin, 'powershell.exe');
  assert.ok(!spawn.calls[0].args.includes('--version'));
});

test('on Linux the version comes from --version', () => {
  const spawn = fakeSpawn({ stdout: 'Google Chrome 159.0.8154.58\n' });
  const version = preflight.readVersion({ binPath: '/usr/bin/google-chrome', platform: 'linux', spawn });
  assert.equal(version.major, 159);
  assert.equal(version.via, 'cli-version');
});

test('the user agent carries the real major version, not a pinned one', () => {
  assert.match(preflight.userAgentFor(159, { platform: 'win32' }), /Chrome\/159\.0\.0\.0/);
  assert.match(preflight.userAgentFor(141, { platform: 'linux' }), /Chrome\/141\.0\.0\.0/);
  assert.match(preflight.userAgentFor(null, { platform: 'win32' }), /Chrome\/131\.0\.0\.0/);
});

test('the page probe reads an old-browser page as a failure', () => {
  const spawn = fakeSpawn({ stdout: OLD_BROWSER_PAGE });
  const result = preflight.checkWhatsApp({ binPath: '/usr/bin/google-chrome', platform: 'linux', spawn });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported-page');
  assert.match(result.detail, /latest version of Chrome/);
});

test('the page probe passes a real WhatsApp login page and skips the station session', () => {
  const spawn = fakeSpawn({ stdout: WHATSAPP_PAGE });
  const result = preflight.checkWhatsApp({
    binPath: '/usr/bin/google-chrome',
    platform: 'linux',
    spawn,
    userAgent: 'UA-TEST',
  });
  assert.equal(result.ok, true);
  const args = spawn.calls[0].args;
  assert.ok(args.some((a) => a === '--headless=new'));
  assert.ok(args.some((a) => a === '--user-agent=UA-TEST'));
  assert.ok(args.some((a) => a.startsWith('--user-data-dir=')), 'a throwaway profile, never the station profile');
  assert.equal(args[args.length - 1], preflight.WHATSAPP_URL);
});

test('an empty page is unreachable, not a silent pass', () => {
  const spawn = fakeSpawn({ stdout: '', stderr: 'ERR_PROXY_CONNECTION_FAILED' });
  const result = preflight.checkWhatsApp({ binPath: '/usr/bin/google-chrome', platform: 'linux', spawn });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unreachable');
  assert.match(result.detail, /ERR_PROXY_CONNECTION_FAILED/);
});

test('no browser at all is a plain, actionable failure', () => {
  const result = preflight.evaluate({ candidate: null });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'browser-not-found');
  assert.match(result.message, /Google Chrome or Microsoft Edge/);
  assert.match(result.message, /Firefox cannot be used/);
});

test('Firefox is refused up front, in words that say why', () => {
  const result = preflight.evaluate({
    candidate: { path: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe', source: 'env:WHATSAPP_BROWSER_PATH' },
    version: { ok: true, version: '145.0', major: 145 },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'firefox-not-supported');
  assert.match(result.message, /cannot drive Firefox/);
});

test('the frozen browser inside node_modules is refused', () => {
  const result = preflight.evaluate({
    candidate: { path: '/app/node_modules/puppeteer/.local-chromium/chrome-linux/chrome', source: 'env:CHROME_BIN' },
    version: { ok: true, version: '110.0.5481.77', major: 110 },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'bundled-browser');
  assert.match(result.message, /never updates/);
});

test('an old engine fails on its version even when it opens the page', () => {
  const result = preflight.evaluate({
    candidate: { path: '/usr/bin/google-chrome', source: 'system' },
    version: { ok: true, version: '110.0.5481.77', major: 110 },
    whatsapp: { ok: true, reason: 'ok', detail: 'opened' },
    minMajor: 120,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'browser-too-old');
  assert.match(result.message, /major 110/);
});

test('a current engine that WhatsApp answers with the old-browser page still fails', () => {
  const result = preflight.evaluate({
    candidate: { path: '/usr/bin/google-chrome', source: 'system' },
    version: { ok: true, version: '159.0.8154.58', major: 159 },
    whatsapp: { ok: false, reason: 'unsupported-page', detail: 'Update your browser' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported-page');
  assert.match(result.message, /unsupported-browser page/);
});

test('a current engine that reaches WhatsApp passes, and records every check', () => {
  const result = preflight.evaluate({
    candidate: { path: '/usr/bin/google-chrome', source: 'system' },
    version: { ok: true, version: '159.0.8154.58', major: 159 },
    whatsapp: { ok: true, reason: 'ok', detail: 'opened https://web.whatsapp.com/', ms: 900 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.engine, 'chrome');
  assert.deepEqual(result.checks, { found: true, bundled: false, version: true, whatsapp: true });
  assert.match(result.message, /Google Chrome 159/);
});

test('the network check can be skipped without losing the version gate', () => {
  const result = preflight.evaluate({
    candidate: { path: '/usr/bin/google-chrome', source: 'system' },
    version: { ok: true, version: '159.0.8154.58', major: 159 },
    requireWhatsApp: false,
  });
  assert.equal(result.ok, true);
  assert.equal(result.checks.whatsapp, false);
});

test('the failure message names the paths that were looked at', () => {
  const result = preflight.evaluate({ candidate: null });
  const text = preflight.formatFailure({
    ...result,
    candidates: [
      { path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', exists: false },
      { path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', exists: true },
    ],
  });
  assert.match(text, /\[     \] C:\\Program Files\\Google\\Chrome\\Application\\chrome\.exe/);
  assert.match(text, /\[found\] C:\\Program Files \(x86\)\\Microsoft\\Edge\\Application\\msedge\.exe/);
  assert.match(text, /Nothing was started and nothing was sent/);
});

test('the preflight picks the first browser that exists and reports it', () => {
  const spawn = (bin, args) => {
    if (args[0] === '--version') return { status: 0, stdout: 'Google Chrome 159.0.8154.58\n' };
    return { status: 0, stdout: WHATSAPP_PAGE };
  };
  const result = preflight.runBrowserPreflight({
    platform: 'linux',
    env: {},
    exists: (p) => p === '/usr/bin/chromium',
    spawn,
  });
  assert.equal(result.ok, true);
  assert.equal(result.path, '/usr/bin/chromium');
  assert.equal(result.engine, 'chromium');
  assert.equal(result.major, 159);
  assert.equal(result.checks.whatsapp, true);
  assert.ok(result.checkedAt);
  assert.ok(path.isAbsolute(result.path));
});

test('a pin inside node_modules is skipped when a real system browser is installed', () => {
  const bundled =
    'C:\\Sierra Estates\\apps\\agents\\whatsapp-multi-session\\node_modules\\puppeteer\\.local-chromium\\chrome-win\\chrome.exe';
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const result = preflight.runBrowserPreflight({
    platform: 'win32',
    env: { PUPPETEER_EXECUTABLE_PATH: bundled, ProgramFiles: 'C:\\Program Files' },
    exists: (p) => p === bundled || p === chrome,
    requireWhatsApp: false,
    spawn: fakeSpawn({ stdout: '159.0.8154.58' }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.path, chrome);
  assert.equal(result.checks.bundled, false);
});

test('when the bundled build is the only browser, it is still refused', () => {
  const bundled = 'C:\\x\\node_modules\\puppeteer\\chrome.exe';
  const result = preflight.runBrowserPreflight({
    platform: 'win32',
    env: { PUPPETEER_EXECUTABLE_PATH: bundled },
    exists: (p) => p === bundled,
    requireWhatsApp: false,
    spawn: fakeSpawn({ stdout: '131.0.6778.204' }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'bundled-browser');
});
