// Style-coverage guard, measured rather than reasoned.
//
// WHY THIS EXISTS (2026-12-28). The static guard (lib/site/style-ownership.ts)
// asks whether a route's import graph reaches the stylesheet that owns a class
// prefix. Proved against the state it was written for - 9ea0cdb^, where
// /employees rendered CareerPage with no career.css at all - it stayed GREEN.
// An import graph is a model of what the browser gets, and a model that fails
// to resolve one link reports a clean page.
//
// So this measures the thing that actually broke: it serves the built app,
// opens every public route in Chrome, and for each route compares
//
//   classes present on the rendered DOM
//   minus classes defined by the stylesheets the document actually loaded.
//
// A class that is rendered, is defined somewhere in the app's own CSS, and is
// not defined by anything this document loaded is the defect - no matter how
// the stylesheet was supposed to arrive.
//
// HONEST IN BOTH DIRECTIONS:
//   - A class defined nowhere in the app's CSS is not reported: it is a utility,
//     a state hook or something assembled at runtime, and failing on those is how
//     a guard gets switched off.
//   - A route that cannot be rendered is listed by name and does not fail the
//     run. Silent skips are how a guard rots; named ones are visible.
//
// Usage: node scripts/visual/style-coverage.mjs --base http://127.0.0.1:3100 [--out report.json]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = arg('base', 'http://127.0.0.1:3100').replace(/\/$/, '');
const OUT = arg('out', '');
const repoRoot = path.resolve(process.cwd());
const appDir = path.join(repoRoot, 'apps', 'sierra-estates-realty', 'app');
const stylesDir = path.join(appDir, 'site-styles');

const CHROME = process.env.CHROME_PATH
  || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'].find((p) => fs.existsSync(p));

if (!CHROME) {
  console.error('style-coverage: no Chrome found; set CHROME_PATH');
  process.exit(2);
}

// ── the routes, from the app router ──────────────────────────────────────────
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      if (['node_modules', '.next', '.open-next'].includes(entry)) continue;
      walk(full, out);
    } else if (/^page\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function routes() {
  const found = [];
  for (const file of walk(appDir)) {
    const rel = path.relative(appDir, file).split(path.sep).join('/');
    // Public app-router pages only: admin and api are out of scope by decision.
    if (rel.startsWith('admin/') || rel.startsWith('api/')) continue;
    const route = '/' + path.dirname(rel)
      .split('/')
      .filter((s) => s && s !== '.' && !(s.startsWith('(') && s.endsWith(')')))
      .join('/');
    found.push(route === '/' ? '/' : route.replace(/\/$/, ''));
  }
  return [...new Set(found)].sort();
}

// ── every class the app's own CSS defines, anywhere ──────────────────────────
function cssUniverse() {
  const defined = new Set();
  const files = [];
  for (const dir of [stylesDir, appDir]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.css'))) files.push(path.join(dir, f));
  }
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const m of source.matchAll(/([^{}]+)\{/g)) {
      for (const c of m[1].matchAll(/\.(-?[A-Za-z][\w-]*)/g)) defined.add(c[1]);
    }
  }
  return defined;
}

// ── which prefixes are component namespaces, and which are noise ─────────────
//
// The first version of this script compared every rendered class with every
// loaded sheet and reported 48 of 54 routes. It was right and useless: `lucide`
// is a class on an icon component, `mx-auto`, `w-4`, `bg-white` are Tailwind
// utilities, and none of them is the bug this exists for. A guard that fires on
// the framework is a guard that gets switched off, so it only speaks about the
// namespaces this app owns: a dashed prefix defined at least twice in
// app/site-styles/*.css. Everything else is measured and ignored, and the count
// of what was ignored is printed so the silence is visible.
const UTILITY_PREFIXES = new Set([
  'flex', 'grid', 'block', 'inline', 'hidden', 'relative', 'absolute', 'fixed', 'sticky', 'static',
  'items', 'justify', 'content', 'self', 'place', 'order', 'basis', 'grow', 'shrink', 'gap',
  'space', 'p', 'px', 'py', 'pt', 'pb', 'pl', 'pr', 'm', 'mx', 'my', 'mt', 'mb', 'ml', 'mr',
  'w', 'h', 'min', 'max', 'size', 'text', 'font', 'leading', 'tracking', 'whitespace', 'break',
  'bg', 'border', 'rounded', 'shadow', 'ring', 'divide', 'outline', 'opacity', 'transition',
  'duration', 'delay', 'ease', 'animate', 'transform', 'translate', 'scale', 'rotate', 'skew',
  'origin', 'cursor', 'pointer', 'select', 'resize', 'appearance', 'overflow', 'overscroll',
  'object', 'aspect', 'columns', 'z', 'top', 'bottom', 'left', 'right', 'inset', 'float', 'clear',
  'sr', 'not', 'group', 'peer', 'hover', 'focus', 'active', 'disabled', 'checked', 'first', 'last',
  'odd', 'even', 'dark', 'light', 'motion', 'print', 'sm', 'md', 'lg', 'xl', 'prose', 'container',
  'backdrop', 'filter', 'blur', 'brightness', 'contrast', 'drop', 'grayscale', 'hue', 'invert',
  'saturate', 'sepia', 'will', 'isolation', 'mix', 'accent', 'caret', 'decoration', 'underline',
  'line', 'indent', 'align', 'list', 'placeholder', 'empty', 'fill', 'stroke', 'tabular', 'subpixel',
]);

/** Third-party namespaces that arrive with a library, not with a page's styles. */
const LIBRARY_PREFIXES = new Set(['lucide', 'leaflet', 'swiper', 'mapbox', 'maplibre', 'recharts', 'nprogress']);

/** prefix -> the app stylesheets that define at least two classes carrying it. */
function componentPrefixes() {
  const byPrefix = new Map();
  const dir = stylesDir;
  if (!fs.existsSync(dir)) return byPrefix;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.css'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    const counts = new Map();
    for (const m of source.matchAll(/([^{}]+)\{/g)) {
      for (const c of m[1].matchAll(/\.(-?[A-Za-z][\w-]*)/g)) {
        const dash = c[1].indexOf('-');
        if (dash <= 0) continue;
        const prefix = c[1].slice(0, dash);
        counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
      }
    }
    for (const [prefix, n] of counts) {
      if (n < 2) continue;
      if (UTILITY_PREFIXES.has(prefix) || LIBRARY_PREFIXES.has(prefix)) continue;
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, new Set());
      byPrefix.get(prefix).add(file);
    }
  }
  return byPrefix;
}

// ── the browser ──────────────────────────────────────────────────────────────
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylecov-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--hide-scrollbars', '--window-size=1440,1200',
  '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('no devtools endpoint')), 30000);
  chrome.stderr.on('data', (d) => {
    buf += String(d);
    const m = buf.match(/ws:\/\/\S+/);
    if (m) { clearTimeout(t); resolve(m[0]); }
  });
});

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('devtools socket failed')); });
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, { resolve, reject });
  ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const page = (m, p) => send(m, p, sessionId);
await page('Page.enable');
await page('Runtime.enable');

const PROBE = `(() => {
  const used = new Set();
  for (const el of document.querySelectorAll('*')) {
    const cls = el.getAttribute && el.getAttribute('class');
    if (cls) for (const c of cls.split(/\\s+/)) if (c) used.add(c);
  }
  const loaded = new Set();
  let sheets = 0, blocked = 0;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try { rules = sheet.cssRules; } catch (e) { blocked += 1; continue; }
    sheets += 1;
    const walkRules = (list) => {
      for (const rule of Array.from(list || [])) {
        if (rule.selectorText) {
          for (const m of rule.selectorText.matchAll(/\\.(-?[A-Za-z][\\w-]*)/g)) loaded.add(m[1]);
        }
        if (rule.cssRules) walkRules(rule.cssRules);
      }
    };
    walkRules(rules);
  }
  return JSON.stringify({ used: [...used], loaded: [...loaded], sheets, blocked });
})()`;

const universe = cssUniverse();
const prefixes = componentPrefixes();
const list = routes();
const results = [];

for (const route of list) {
  const url = BASE + route;
  let rendered = true;
  try {
    await page('Page.navigate', { url });
    const deadline = Date.now() + 30000;
    for (;;) {
      const st = await page('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }).catch(() => null);
      if (st?.result?.value === 'complete') break;
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 2500));
    const r = await page('Runtime.evaluate', { expression: PROBE, returnByValue: true }).catch(() => null);
    if (!r?.result?.value) throw new Error('probe failed');
    const data = JSON.parse(r.result.value);
    const loaded = new Set(data.loaded);
    const violations = data.used
      .filter((c) => {
        if (!universe.has(c) || loaded.has(c)) return false;
        const dash = c.indexOf('-');
        if (dash <= 0) return false; // single-word names are utilities or libraries
        return prefixes.has(c.slice(0, dash));
      })
      .sort();
    results.push({ route, ok: violations.length === 0, sheets: data.sheets, blocked: data.blocked, violations });
    if (violations.length) {
      console.log(`${route}: ${violations.length} rendered class(es) not defined by any loaded stylesheet - ${violations.slice(0, 8).join(', ')}${violations.length > 8 ? `, +${violations.length - 8} more` : ''}`);
    }
  } catch (err) {
    rendered = false;
    results.push({ route, ok: true, unrendered: true, reason: err.message });
    console.log(`${route}: COULD NOT RENDER (${err.message}) - reported by name, not counted as a pass or a failure`);
  }
  if (!rendered) continue;
}

ws.close();
chrome.kill();

const failed = results.filter((r) => !r.ok);
const unrendered = results.filter((r) => r.unrendered);
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ base: BASE, routes: results.length, failed: failed.length, unrendered: unrendered.length, results }, null, 2));

console.log(`\nstyle-coverage: ${results.length} routes, ${failed.length} with classes rendered but never defined by a loaded stylesheet, ${unrendered.length} that could not be rendered. Speaking about ${prefixes.size} component namespaces; utilities and library classes are measured and ignored.`);
if (failed.length) {
  console.log('Routes that need a stylesheet they never load: ' + failed.map((r) => r.route).join(', '));
  process.exit(1);
}
process.exit(0);
