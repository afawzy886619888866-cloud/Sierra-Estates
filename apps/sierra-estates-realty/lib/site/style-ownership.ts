/**
 * Which stylesheet owns which class prefix, and does the route that renders it
 * actually load that stylesheet?
 *
 * The bug this exists for (2026-12-27): /matches and /advice rendered their
 * filter bar as raw HTML because the .af-* rules lived in compounds.css, which
 * only /compounds imports. Nothing failed: the CSS was valid, the build was
 * green, and the markup was correct. Only a phone screenshot caught it.
 *
 * The rule, in the words the owner used: a component's class prefix and the
 * CSS file that defines it are tied together, and a page that renders the
 * markup without the import fails. A route "loads" a stylesheet when its own
 * module, any layout above it, or any component it imports (transitively)
 * imports it - which is exactly what the App Router gives the browser.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';

/** Tokens that belong to a utility vocabulary, not to a component stylesheet. */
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

/** A class token as it appears in markup. */
const CLASS_TOKEN = /^-?[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/;

export type RouteStyles = {
  /** app-relative route path, e.g. "/advice" or "/ar" */
  route: string;
  /** the page module, repo-app relative */
  file: string;
  /** stylesheets the browser gets for this route, as bare file names */
  stylesheets: string[];
};

export type Violation = {
  route: string;
  prefix: string;
  owners: string[];
  examples: string[];
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry === '.next' || entry === '.open-next') continue;
      walk(full, out);
    } else if (/\.(tsx|ts|jsx|js)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** CSS imports of a module, resolved to bare file names. */
export function cssImportsOf(file: string): string[] {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const found = [...source.matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map((m) => m[1]);
  return found.map((spec) => path.basename(spec));
}

/** Local module imports of a module, resolved to absolute paths when they exist. */
function moduleImportsOf(file: string, appRoot: string): string[] {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const specs = [...source.matchAll(/^\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)]
    .map((m) => m[1])
    .filter((s) => s.startsWith('.') || s.startsWith('@/'));
  const out: string[] = [];
  for (const spec of specs) {
    const base = spec.startsWith('@/')
      ? path.join(appRoot, spec.slice(2))
      : path.resolve(path.dirname(file), spec);
    for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
      try {
        if (statSync(candidate).isFile()) {
          out.push(candidate);
          break;
        }
      } catch {
        /* not this one */
      }
    }
  }
  return out;
}

/**
 * Every stylesheet the browser receives for a route: the page's own CSS, every
 * layout above it, and any CSS a transitively imported component pulls in.
 */
export function stylesheetsForRoute(pageFile: string, appRoot: string): string[] {
  const sheets = new Set<string>();
  const seen = new Set<string>();

  // Layouts above the page, outermost first.
  const rel = path.relative(appRoot, path.dirname(pageFile));
  const segments = rel.split(path.sep).filter(Boolean);
  let dir = appRoot;
  const chain = [path.join(appRoot, 'layout.tsx')];
  for (const seg of segments) {
    dir = path.join(dir, seg);
    chain.push(path.join(dir, 'layout.tsx'));
  }
  for (const layout of chain) {
    for (const css of cssImportsOf(layout)) sheets.add(css);
    for (const dep of moduleImportsOf(layout, appRoot)) collect(dep, appRoot, sheets, seen, 0);
  }
  for (const css of cssImportsOf(pageFile)) sheets.add(css);
  collect(pageFile, appRoot, sheets, seen, 0);

  return [...sheets].sort();
}

function collect(file: string, appRoot: string, sheets: Set<string>, seen: Set<string>, depth: number) {
  if (depth > 6 || seen.has(file)) return;
  seen.add(file);
  for (const css of cssImportsOf(file)) sheets.add(css);
  for (const dep of moduleImportsOf(file, appRoot)) collect(dep, appRoot, sheets, seen, depth + 1);
}

/** Class names used in a module's JSX, including template-literal and clsx forms. */
export function classesUsedIn(file: string): string[] {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = new Set<string>();
  const add = (chunk: string) => {
    for (const token of chunk.split(/[\s"'`{}()+?,:]+/)) {
      if (token && CLASS_TOKEN.test(token) && !token.includes('${')) out.add(token);
    }
  };
  // className="a b", className={'a b'}, className={`a ${x} b`}
  for (const m of source.matchAll(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\})/g)) {
    add(m[1] || m[2] || m[3] || m[4] || m[5] || '');
  }
  // clsx('a b', cond && 'c') / cn('a', ...)
  for (const m of source.matchAll(/\b(?:clsx|cn|classNames|twMerge)\(([^)]*)\)/g)) {
    add(m[1].replace(/[A-Za-z_$][\w$]*\s*&&/g, ' '));
  }
  return [...out];
}

/** class -> the stylesheets that define it, from app/site-styles. */
export function classOwnership(appRoot: string): Map<string, Set<string>> {
  const dir = path.join(appRoot, 'app', 'site-styles');
  const owners = new Map<string, Set<string>>();
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.css'));
  } catch {
    return owners;
  }
  for (const file of files) {
    const source = readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    // only the selector part of each rule, never the declarations
    for (const m of source.matchAll(/([^{}]+)\{/g)) {
      const selector = m[1];
      for (const c of selector.matchAll(/\.(-?[A-Za-z][\w-]*)/g)) {
        const name = c[1];
        if (!owners.has(name)) owners.set(name, new Set());
        owners.get(name)!.add(file);
      }
    }
  }
  return owners;
}

/** prefix -> stylesheets that define at least two classes carrying it. */
export function prefixOwnership(owners: Map<string, Set<string>>): Map<string, Set<string>> {
  const byPrefix = new Map<string, Map<string, number>>();
  for (const [cls, files] of owners) {
    const dash = cls.indexOf('-');
    if (dash <= 0) continue;
    const prefix = cls.slice(0, dash);
    if (UTILITY_PREFIXES.has(prefix)) continue;
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, new Map());
    for (const f of files) {
      const counts = byPrefix.get(prefix)!;
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
  }
  const out = new Map<string, Set<string>>();
  for (const [prefix, counts] of byPrefix) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    // Two classes are enough to call it a component namespace; one hyphenated
    // word is not.
    if (total < 2) continue;
    out.set(prefix, new Set(counts.keys()));
  }
  return out;
}

/** Every public page under app/, with the stylesheets it loads. */
export function routes(appRoot: string): RouteStyles[] {
  const appDir = path.join(appRoot, 'app');
  const pages = walk(appDir).filter((f) => /(^|\/)page\.tsx?$/.test(f));
  const out: RouteStyles[] = [];
  for (const file of pages) {
    const rel = path.relative(appDir, file).split(path.sep).join('/');
    if (rel.startsWith('admin/') || rel.startsWith('api/')) continue;
    const route =
      '/' +
      path
        .dirname(rel)
        .split('/')
        .filter((s) => s && s !== '.' && !(s.startsWith('(') && s.endsWith(')')))
        .join('/');
    out.push({ route: route === '/' ? '/' : route.replace(/\/$/, ''), file: path.relative(appRoot, file), stylesheets: stylesheetsForRoute(file, appRoot) });
  }
  return out.sort((a, b) => a.route.localeCompare(b.route));
}

/** The rule: no route may render a prefix whose stylesheet it never loads. */
export function findViolations(appRoot: string): Violation[] {
  const owners = classOwnership(appRoot);
  const prefixes = prefixOwnership(owners);
  const usedByPrefix = new Map<string, Set<string>>();
  for (const [cls] of owners) {
    const dash = cls.indexOf('-');
    if (dash <= 0) continue;
    const prefix = cls.slice(0, dash);
    if (!prefixes.has(prefix)) continue;
    if (!usedByPrefix.has(prefix)) usedByPrefix.set(prefix, new Set());
    usedByPrefix.get(prefix)!.add(cls);
  }

  const violations: Violation[] = [];
  for (const r of routes(appRoot)) {
    // classes the route renders: the page and every module it reaches
    const used = new Set<string>();
    const seen = new Set<string>();
    const stack = [path.join(appRoot, r.file)];
    while (stack.length) {
      const file = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const c of classesUsedIn(file)) used.add(c);
      for (const dep of moduleImportsOf(file, appRoot)) stack.push(dep);
    }
    const loaded = new Set(r.stylesheets);
    const reported = new Set<string>();
    for (const cls of used) {
      const dash = cls.indexOf('-');
      if (dash <= 0) continue;
      const prefix = cls.slice(0, dash);
      const prefixOwners = prefixes.get(prefix);
      if (!prefixOwners || reported.has(prefix)) continue;
      const owned = [...prefixOwners];
      if (owned.some((f) => loaded.has(f))) continue;
      reported.add(prefix);
      violations.push({
        route: r.route,
        prefix,
        owners: owned.sort(),
        examples: [...(usedByPrefix.get(prefix) ?? [])].filter((c) => c.startsWith(prefix + '-')).slice(0, 4).sort(),
      });
    }
  }
  return violations;
}
