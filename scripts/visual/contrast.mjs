#!/usr/bin/env node
/**
 * Runtime contrast check.
 *
 * Why this exists: a static rule can tell you a stylesheet is not imported. It
 * cannot tell you that a label is painted white on a white card, because that
 * can come from an inline style, a hardcoded colour, or two theme sources
 * disagreeing. /add-listing shipped white-on-white in the light theme with no
 * missing import and no orphan class; only a rendered page shows it.
 *
 * For every public route, at each width and theme, it walks the rendered text
 * and computes the WCAG contrast ratio between the text colour and the first
 * painted background behind it. Anything under 2:1 is unreadable rather than
 * merely low-contrast, and fails the run.
 *
 * No dependencies: it drives Chrome over the DevTools protocol with Node's
 * built-in WebSocket, so it needs no puppeteer in the lockfile.
 *
 * Usage:
 *   node scripts/visual/contrast.mjs                     # local server on :3100
 *   node scripts/visual/contrast.mjs --base https://sierra-estates.net
 *   node scripts/visual/contrast.mjs --routes /,/add-listing --widths 390 --themes light
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routes as allRoutes } from './routes.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = flag('base', 'http://127.0.0.1:3100').replace(/\/$/, '');
const WIDTHS = flag('widths', '390').split(',').map(Number);
const THEMES = flag('themes', 'light,dark').split(',');
const LIMIT = Number(flag('limit', '0'));
const ONLY = flag('routes', '');
const OUT = flag('out', 'contrast-report.json');
const THRESHOLD = Number(flag('threshold', '2'));

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const allowlistPath = path.join(repoRoot, 'scripts/visual/contrast-allowlist.json');
const allowlist = fs.existsSync(allowlistPath) ? JSON.parse(fs.readFileSync(allowlistPath, 'utf8')) : [];
for (const entry of allowlist) {
  if (!entry.reason || String(entry.reason).trim().length < 10) {
    console.error(`contrast-allowlist.json: every entry needs a real reason. Offending entry: ${JSON.stringify(entry)}`);
    process.exit(2);
  }
}

let routes = allRoutes(repoRoot).filter((r) => !r.startsWith('/admin'));
if (ONLY) routes = ONLY.split(',').map((s) => s.trim()).filter(Boolean);
// Sharding keeps one CI job short: the browser is slow enough that 52 routes
// across two themes is half an hour in a single runner.
const SHARD = flag('shard', '1/1').split('/').map(Number);
if (SHARD[1] > 1) routes = routes.filter((_, i) => i % SHARD[1] === SHARD[0] - 1);
if (LIMIT) routes = routes.slice(0, LIMIT);

const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'].find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('No Chrome found. Set CHROME_PATH.');
  process.exit(2);
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrast-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const timer = setTimeout(() => reject(new Error('Chrome did not report a DevTools endpoint')), 20000);
  chrome.stderr.on('data', (d) => {
    buf += String(d);
    const m = buf.match(/ws:\/\/\S+/);
    if (m) { clearTimeout(timer); resolve(m[0]); }
  });
});

const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools socket failed')); });

let msgId = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(`${msg.error.message} (${msg.error.code})`)) : resolve(msg.result);
  } else {
    for (const listener of listeners) listener(msg);
  }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++msgId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const once = (method) => new Promise((resolve) => {
  const listener = (msg) => { if (msg.method === method) { listeners.delete(listener); resolve(msg.params); } };
  listeners.add(listener);
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
await page('Page.enable');
await page('Runtime.enable');

const COLLECT = `(() => {
  const parse = (value) => {
    const fromParts = (parts) => {
      const p = parts.filter(Boolean).map(Number);
      if (p.length < 3 || p.some((n) => Number.isNaN(n))) return null;
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    let s = String(value || '').trim();
    let m = /rgba?\\(([^)]+)\\)/.exec(s);
    if (m) return fromParts(m[1].split(/[,\\s/]+/));
    m = /^#([0-9a-f]{3,8})$/i.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.replace(/(.)/g, '$1$1');
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    // Chrome reports Tailwind v4 palette colours as oklch()/lab() (the
    // fillStyle getter echoes the same lab() string back, so a string
    // round-trip converts nothing) and its opacity modifiers as color-mix()
    // — none of which match the rgb() shape above, so every Tailwind
    // palette background was invisible to the walker and its text was
    // measured against a surface further up the tree (the phantom
    // light-edition-on-dark-body findings on /masterplan). Paint the colour
    // into a 1×1 sRGB canvas and read the bytes back: getImageData converts
    // any colour the browser accepts, wide-gamut included, exactly the way
    // it reaches the screen. A detached probe resolves color-mix() first,
    // because canvas will not take it raw.
    if (!s) return null;
    const ctx = (parse.ctx = parse.ctx || (() => {
      const c = document.createElement('canvas');
      c.width = 1; c.height = 1;
      return c.getContext('2d', { willReadFrequently: true });
    })());
    if (s.includes('color-mix(')) {
      const probe = (parse.probe = parse.probe || document.createElement('span'));
      probe.style.backgroundColor = '';
      probe.style.backgroundColor = s;
      s = getComputedStyle(probe).backgroundColor || s;
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#010203';
    ctx.fillStyle = s;
    if (ctx.fillStyle === '#010203') return null;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  };
  const over = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const effectiveBg = (el) => {
    const stack = [];
    let node = el;
    while (node) {
      const cs = getComputedStyle(node);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) {
        stack.push(c);
        if (c.a >= 1) break;
      }
      node = node.parentElement;
    }
    const white = { r: 255, g: 255, b: 255, a: 1 };
    return stack.reverse().reduce((acc, c) => over(c, acc), white);
  };
  const describe = (el) => {
    const cls = (el.className && String(el.className).trim().split(/\\s+/).slice(0, 2).join('.')) || '';
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '');
  };
  const out = [];
  for (const el of Array.from(document.querySelectorAll('body *'))) {
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'CANVAS'].includes(el.tagName)) continue;
    // SVG text paints with fill/stroke, not the CSS color property, and it
    // sits on vector shapes the ancestor walk cannot see. Measuring its
    // inherited color reported phantom failures for labels whose fill was
    // fine (CartographicMap's theme-aware #FDE047 dark labels read as dark
    // stone ink at 1.04:1). The walker guards HTML text; vector labels are
    // out of its model until it can sample the pixels behind them.
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue;
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .join(' ')
      .trim();
    if (!own) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.15) continue;
    if (cs.webkitTextFillColor === 'rgba(0, 0, 0, 0)' && cs.backgroundClip === 'text') continue;
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = effectiveBg(el);
    if (!bg) continue;
    const painted = over(fg, bg);
    const r = ratio(painted, bg);
    if (r < ${THRESHOLD}) {
      out.push({
        selector: describe(el),
        text: own.slice(0, 48),
        ratio: Math.round(r * 100) / 100,
        color: cs.color,
        background: 'rgb(' + Math.round(bg.r) + ', ' + Math.round(bg.g) + ', ' + Math.round(bg.b) + ')',
        fontSize: cs.fontSize,
      });
    }
  }
  return out.slice(0, 25);
})()`;

const findings = [];
for (const route of routes) {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      const url = BASE + route;
      await page('Emulation.setDeviceMetricsOverride', {
        width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600,
      });
      // Set the theme before the app boots so we do not need a second load per
      // configuration: the site reads hzp-theme from localStorage on mount.
      const preload = await page('Page.addScriptToEvaluateOnNewDocument', {
        source: `try { localStorage.setItem('hzp-theme', ${JSON.stringify(theme)}); } catch (e) {}`,
      });
      await page('Page.navigate', { url }).catch(() => {});
      // Wait for the document to settle by polling readyState rather than
      // listening for a load event: a missed event costs the full timeout, and
      // this site keeps long requests open behind the page.
      const deadline = Date.now() + 12000;
      for (;;) {
        const state = await page('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }).catch(() => null);
        if ((state && state.result && state.result.value) === 'complete') break;
        if (Date.now() > deadline) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await new Promise((r) => setTimeout(r, 600));
      const result = await page('Runtime.evaluate', { expression: COLLECT, returnByValue: true }).catch(() => null);
      await page('Page.removeScriptToEvaluateOnNewDocument', { identifier: preload.identifier }).catch(() => {});
      const hits = (result && result.result && result.result.value) || [];
      for (const hit of hits) findings.push({ route, width, theme, ...hit });
      process.stdout.write(hits.length ? 'x' : '.');
    }
  }
}
process.stdout.write('\n');

const isAllowed = (f) => allowlist.some((entry) => {
  if (entry.route && entry.route !== '*' && entry.route !== f.route) return false;
  if (entry.selector && !f.selector.includes(entry.selector)) return false;
  if (entry.text && !f.text.includes(entry.text)) return false;
  return true;
});

const real = findings.filter((f) => !isAllowed(f));
fs.writeFileSync(OUT, JSON.stringify({ base: BASE, threshold: THRESHOLD, findings, allowed: findings.length - real.length }, null, 1));

ws.close();
chrome.kill();

if (!real.length) {
  console.log(`contrast: ${routes.length} routes, no unreadable text under ${THRESHOLD}:1 (${findings.length - real.length} allowlisted)`);
  process.exit(0);
}
console.error(`contrast: ${real.length} unreadable text runs on ${new Set(real.map((f) => f.route)).size} routes`);
for (const f of real.slice(0, 60)) {
  console.error(`  ${f.route} @${f.width} ${f.theme}: "${f.text}" ${f.color} on ${f.background} = ${f.ratio}:1  (${f.selector})`);
}
console.error(`full report: ${OUT}`);
process.exit(1);
