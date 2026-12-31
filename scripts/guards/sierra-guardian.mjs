#!/usr/bin/env node
/**
 * Sierra Guardian (`scripts/guards/sierra-guardian.mjs`).
 *
 * Pre-merge & push enforcement gate:
 *   1. Blocks committed `.env*` (except `*.example`), `.wwebjs_auth`, private keys.
 *   2. Blocks `Owner_Phone` / `owner_phone` exposures in public surfaces/feeds/brochures.
 *   3. Blocks banned legacy refs (SHA-256 matched against `config/sierra-system-manifest.json`),
 *      non-canonical Supabase project refs, and retired platforms (Firebase/Firestore/Vercel).
 *   4. Validates `config/sierra-system-manifest.json` Brand v3.0, Sheet `A:AH`,
 *      Supabase `tyubilswpgmyjiaiyogh`, R2, and Channel Isolation invariants.
 *   5. Runs `inspectSierraEnv` against the current process environment.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectSierraEnv, loadSystemManifest } from '../../lib/env/load-sierra-env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

const sha256 = (value) => crypto.createHash('sha256').update(String(value ?? '')).digest('hex');

const IMMUTABLE_SQL_MIGRATIONS = new Set([
  'supabase/migrations/012_workflow_studio.sql',
  'apps/sierra-estates-realty/supabase/migrations/012_workflow_studio.sql',
  'supabase/migrations/20261015_030_register_owner_outreach_workflow.sql',
  'apps/sierra-estates-realty/supabase/migrations/20261015_030_register_owner_outreach_workflow.sql',
  'supabase/migrations/20261021_034_owner_outreach_template_softening.sql',
  'apps/sierra-estates-realty/supabase/migrations/20261021_034_owner_outreach_template_softening.sql',
  'supabase/migrations/20261228_158_workflow_studio_dead_project_and_link.sql',
  'apps/sierra-estates-realty/supabase/migrations/20261228_158_workflow_studio_dead_project_and_link.sql',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.sql', '.sh', '.py', '.ps1', '.css', '.html', '.example',
]);

const PUBLIC_SURFACE_PREFIXES = [
  'apps/sierra-estates-realty/app/(en)/(site)/',
  'apps/sierra-estates-realty/app/(ar)/ar/',
  'apps/sierra-estates-realty/app/(en)/u/',
  'apps/sierra-estates-realty/components/site/',
  'apps/sierra-estates-realty/components/client/',
  'apps/sierra-estates-realty/app/(en)/api/feeds/',
];

const PUBLIC_OWNER_PHONE_ALLOWED = new Set([
  'apps/sierra-estates-realty/lib/inventory/public-surface.ts',
  'apps/sierra-estates-realty/lib/creative/master-brochure-v3.ts',
  'apps/sierra-estates-realty/lib/creative/instinct-3x3-publisher.ts',
  // Submission form only: accepts owner-supplied phone for intake POST, never displays inventory Owner_Phone.
  'apps/sierra-estates-realty/components/client/AddListingForm.tsx',
]);

const FORBIDDEN_FILE_PATTERNS = [
  { re: /(^|\/)\.env(?!\.example$)(?:\.|$)/i, label: 'committed .env file' },
  { re: /(^|\/)\.wwebjs_auth(\/|$)/i, label: 'committed WhatsApp session (.wwebjs_auth)' },
  { re: /(^|\/)(?:\.firebaserc|firebase\.json|vercel\.json|\.vercel(\/|$))/i, label: 'banned legacy platform config' },
  { re: /(^|\/)apps\/projects-agent(\/|$)/i, label: 'retired Vercel projects-agent app' },
  { re: /packages\/db\/lib\/firebase-compat-supabase\.ts$/i, label: 'removed firebase compat adapter' },
];

const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH |PRIVATE )?KEY-----/;
const OWNER_PHONE_LEAK_RE = /\bOwner_Phone\b|\bowner_phone\b|\bownerPhone\b/;
const SUPABASE_URL_RE = /https:\/\/([a-z0-9]{20})\.supabase\.co/gi;
const DIGIT_ID_RE = /\b\d{9,10}\b/g;

export function validateManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== 'object') {
    return ['manifest is missing or not an object'];
  }
  if (manifest.supabase?.activeRef !== 'tyubilswpgmyjiaiyogh') {
    problems.push(`supabase.activeRef must be tyubilswpgmyjiaiyogh (got ${manifest.supabase?.activeRef})`);
  }
  if (manifest.supabase?.zeroImagesInStorage !== true) {
    problems.push('supabase.zeroImagesInStorage must be true');
  }
  if (manifest.sheet?.workbookId !== '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY') {
    problems.push(`sheet.workbookId mismatch: ${manifest.sheet?.workbookId}`);
  }
  if (String(manifest.sheet?.tabGid) !== '1734301610') {
    problems.push(`sheet.tabGid must be 1734301610 (got ${manifest.sheet?.tabGid})`);
  }
  if (manifest.sheet?.columnRange !== 'A:AH') {
    problems.push(`sheet.columnRange must be A:AH (got ${manifest.sheet?.columnRange})`);
  }
  if (manifest.brand?.slogan !== 'BEST DECISIONS, AI-DRIVEN.') {
    problems.push(`brand.slogan must be "BEST DECISIONS, AI-DRIVEN." without "THE" (got "${manifest.brand?.slogan}")`);
  }
  if (/^THE\s+/i.test(String(manifest.brand?.slogan || ''))) {
    problems.push('brand.slogan must NEVER start with "THE"');
  }
  if (manifest.channels?.['line-2']?.coldOutreachAllowed !== false) {
    problems.push('channels.line-2.coldOutreachAllowed must be false');
  }
  if (manifest.channels?.['line-6']?.liveClientsAllowed !== false || manifest.channels?.['line-7']?.liveClientsAllowed !== false) {
    problems.push('channels.line-6/line-7 liveClientsAllowed must be false');
  }
  if (manifest.brand?.officialLinks?.facebook !== 'https://www.facebook.com/profile.php?id=61566075699031') {
    problems.push('brand.officialLinks.facebook mismatch');
  }
  if (manifest.brand?.officialLinks?.whatsappChannel !== 'https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41') {
    problems.push('brand.officialLinks.whatsappChannel mismatch');
  }
  if (manifest.brand?.officialLinks?.whatsappGroup !== 'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i') {
    problems.push('brand.officialLinks.whatsappGroup mismatch');
  }
  if (!manifest.r2?.publicBaseUrl || String(manifest.r2.publicBaseUrl).includes('supabase.co')) {
    problems.push('r2.publicBaseUrl must point at Cloudflare R2, not Supabase');
  }
  return problems;
}

export function scanFiles({
  files,
  readFile = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'),
  manifest = loadSystemManifest(),
}) {
  const violations = [];
  const allowedRefs = new Set([...(manifest.security?.allowedSupabaseRefs || ['tyubilswpgmyjiaiyogh']), 'example']);
  const bannedHashes = new Set(Object.values(manifest.security?.bannedLegacyRefSha256 || {}));
  const closedRefHash = manifest.security?.bannedLegacyRefSha256?.closedSupabaseRef;
  const retiredGidHash = manifest.security?.bannedLegacyRefSha256?.retiredSheetGidPrimary;

  for (const rel of files) {
    const file = rel.replace(/\\/g, '/');

    for (const rule of FORBIDDEN_FILE_PATTERNS) {
      if (rule.re.test(file)) {
        violations.push({ file, reason: rule.label });
      }
    }

    if (IMMUTABLE_SQL_MIGRATIONS.has(file)) continue;
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    // Skip guardian's own test & huge generated data dumps
    if (file.startsWith('scripts/guards/__tests__/')) continue;
    if (file.startsWith('apps/sierra-estates-realty/data/') && ext === '.json') continue;
    if (file.endsWith('pnpm-lock.yaml')) continue;

    let text;
    try {
      text = readFile(file);
    } catch {
      continue;
    }

    if (PRIVATE_KEY_RE.test(text) && !/\.test\.|__tests__|sheet-read\.test/i.test(file)) {
      violations.push({ file, reason: 'committed private key material detected' });
    }

    // Check banned Supabase URLs/refs (hash-matched)
    for (const m of text.matchAll(SUPABASE_URL_RE)) {
      const ref = m[1].toLowerCase();
      if (!allowedRefs.has(ref)) {
        violations.push({ file, reason: `non-canonical Supabase ref (${ref})` });
      }
      if (closedRefHash && sha256(ref) === closedRefHash) {
        violations.push({ file, reason: 'banned closed Supabase ref detected' });
      }
    }

    // Check retired sheet GIDs (hash-matched) outside docs/archive
    if (!file.startsWith('docs/archive/')) {
      for (const m of text.matchAll(DIGIT_ID_RE)) {
        const token = m[0];
        if (retiredGidHash && sha256(token) === retiredGidHash) {
          violations.push({ file, reason: 'retired sheet GID detected' });
        } else if (bannedHashes.has(sha256(token))) {
          violations.push({ file, reason: 'banned legacy numeric ID detected' });
        }
      }
    }

    // Check Owner_Phone leak on public surfaces
    const isPublicSurface = PUBLIC_SURFACE_PREFIXES.some((p) => file.startsWith(p));
    if (isPublicSurface && !PUBLIC_OWNER_PHONE_ALLOWED.has(file) && OWNER_PHONE_LEAK_RE.test(text)) {
      violations.push({ file, reason: 'Owner_Phone reference on public surface' });
    }
  }

  return violations;
}

function listTrackedFiles(rootDir = REPO_ROOT) {
  const raw = execFileSync('git', ['ls-files'], { cwd: rootDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  return raw.split(/\r?\n/).filter(Boolean);
}

async function main() {
  const manifestPath = path.join(REPO_ROOT, 'config', 'sierra-system-manifest.json');
  const manifest = loadSystemManifest(manifestPath);

  const manifestProblems = validateManifest(manifest);
  const files = listTrackedFiles(REPO_ROOT);
  const fileViolations = scanFiles({ files, manifest });
  const envCheck = inspectSierraEnv(process.env, manifest);

  const allProblems = [
    ...manifestProblems.map((p) => ({ file: 'config/sierra-system-manifest.json', reason: p })),
    ...fileViolations,
    ...envCheck.violations.map((v) => ({ file: `env:${v.key}`, reason: v.reason })),
  ];

  if (allProblems.length > 0) {
    console.error(`FAIL sierra-guardian — ${allProblems.length} violation(s):`);
    for (const p of allProblems.slice(0, 40)) {
      console.error(`  ${p.file}: ${p.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `PASS sierra-guardian — ${files.length} tracked files scanned, manifest v${manifest.version} valid, ref=${manifest.supabase.activeRef}, sheet=${manifest.sheet.workbookId}:${manifest.sheet.tabGid} (${manifest.sheet.columnRange}), slogan="${manifest.brand.slogan}"`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`sierra-guardian error: ${err.message}`);
    process.exit(1);
  });
}
