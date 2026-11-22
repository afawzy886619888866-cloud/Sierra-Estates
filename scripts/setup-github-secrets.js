/**
 * GitHub Actions environment & secrets provisioner (zero-exposure).
 *
 * Values are read from the operator's local environment (.env.local / .env).
 * This script intentionally contains no project credentials, tokens, service
 * keys, or bootstrap passwords, and never prints secret values to stdout.
 *
 * Flags:
 *   --dry-run             Show key readiness (READY / MISSING + alias source) only
 *   --repo <owner/repo>   Target a specific GitHub repository
 *   --all-repos           Sync to both origin and fork repositories
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const relPath of [
  '../.env.local',
  '../.env',
  '../apps/sierra-estates-realty/.env.local',
  '../workflows/.env',
]) {
  const fullPath = path.resolve(__dirname, relPath);
  if (!fs.existsSync(fullPath)) continue;
  const parsed = dotenv.parse(fs.readFileSync(fullPath, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    const val = typeof v === 'string' ? v.trim() : '';
    if (val && !(process.env[k] && process.env[k].trim())) {
      process.env[k] = val;
    }
  }
}

// Remove GITHUB_TOKEN / GH_TOKEN from env so gh CLI uses the authenticated keyring
delete process.env.GITHUB_TOKEN;
delete process.env.GH_TOKEN;

// Ensure GitHub CLI is in PATH on Windows
if (process.platform === 'win32') {
  process.env.PATH = 'C:\\Program Files\\GitHub CLI;' + process.env.PATH;
}

const DEFAULT_REPOS = [
  'afawzy886619888866-cloud/Sierra-Estates',
  'sierrablue8866-droid/Sierra-Estates',
];

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const ALL_REPOS = args.includes('--all-repos');
const ONLY_SECRETS = args.includes('--only-secrets');
const repoFlagIndex = args.indexOf('--repo');
const customRepo = repoFlagIndex >= 0 ? args[repoFlagIndex + 1] : '';

const TARGET_REPOS = ALL_REPOS
  ? DEFAULT_REPOS
  : [customRepo || process.env.GITHUB_REPOSITORY || DEFAULT_REPOS[0]];

const ALIAS_RESOLVERS = {
  SUPABASE_URL: ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'VITE_SUPABASE_URL'],
  VITE_SUPABASE_URL: ['VITE_SUPABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'],
  VITE_SUPABASE_ANON_KEY: ['VITE_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  ADMIN_PASSCODE: ['ADMIN_PASSCODE', 'ADMIN_PASSWORD', 'ADMIN_BOOTSTRAP_PASSWORD'],
  VITE_GOOGLE_OAUTH_CLIENT_ID: ['VITE_GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_CLIENT_ID'],
  GOOGLE_SHEET_ID: ['GOOGLE_SHEET_ID', 'MASTER_SHEET_ID', 'INVENTORY_SHEET_ID', 'UNITS_SHEET_ID'],
};

const VARIABLES = [
  'MAINTAINER_EMAIL',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_ZONE_ID',
  'SUPABASE_PROJECT_REF',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'NEXT_PUBLIC_SITE_URL',
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_DEFAULT_LOCALE',
  'ALLOWED_ORIGINS',
  'GOOGLE_CLOUD_LOCATION',
  'AWS_REGION',
  'BRANDING_TAG',
  'DEEPSEEK_API_URL',
  'PF_COMPANY_ID',
  'OPENMEMORY_URL',
  'N8N_BASE_URL',
  'PROPERTY_FINDER_API_BASE',
  'BROKER_INBOX_SHEET_ID',
  'INVENTORY_SHEET_ID',
  'INVENTORY_SHEET_GID',
  'MASTER_SHEET_ID',
  'UNITS_SHEET_ID',
  'UNITS_SHEET_GID',
  'SENDGRID_FROM_EMAIL',
  'SENDER_EMAIL',
  'WHATSAPP_PHONE_NUMBER_ID',
  'LEAD_NOTIFY_WHATSAPP_NUMBER',
  'NEXT_PUBLIC_WHATSAPP_NUMBER',
  'WHATSAPP_DEFAULT_PHONE',
  'WHATSAPP_PROVIDER',
  'WABA_NUMBER_1',
  'WABA_NUMBER_2',
  'WABA_NUMBER_3',
  'WABA_NUMBER_4',
  'NEXT_PUBLIC_TELEGRAM_BOT_USERNAME',
  'NEXT_PUBLIC_INTELLIGENCE_OS_URL',
  'TWILIO_MESSAGING_SERVICE_SID',
  'AI_PROVIDER',
  'SUPABASE_PROPERTY_MEDIA_BUCKET',
  'SUPABASE_MEDIA_BUCKET',
  'AIRTABLE_BASE_ID',
  'AIRTABLE_TABLE_NAME',
  'AIRTABLE_SCRAPER_TABLE',
  'NEXT_PUBLIC_CLIENT_URL',
  'NEXT_PUBLIC_ADMIN_URL',
  'CLIENT_HOST',
  'ADMIN_HOST',
  'COOKIE_DOMAIN',
  'NEXT_PUBLIC_CONTACT_PHONE',
  'NEXT_PUBLIC_APP_ENV',
  'ULTRAMSG_INSTANCE_ID',
  'WHATSAPP_GATEWAY_URL',
  'OPENWA_HOST',
  'OPENWA_PORT',
  'OPENWA_SESSION_ID',
  'OPENWA_SESSION_IDS',
];

const SECRETS = [
  'CLOUDFLARE_API_TOKEN',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ADMIN_PASSCODE',
  'ADMIN_BOOTSTRAP_PASSWORD',
  'VITE_GOOGLE_OAUTH_CLIENT_ID',
  'SESSION_SECRET',
  'SBR_SECRET_KEY',
  'SIERRA_SECRET_KEY',
  'CRON_SECRET',
  'ADMIN_API_KEY',
  'ANTIGRAVITY_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_HR_CHAT_ID',
  'TELEGRAM_GENERAL_CHAT_ID',
  'GOOGLE_AI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENAI_API_KEY',
  'GOOGLE_SERVICE_ACCOUNT_KEY',
  'GOOGLE_SHEET_ID',
  'INVENTORY_SHEET_ID',
  'MASTER_SHEET_ID',
  'SHEETS_WEBAPP_URL',
  'SHEETS_WEBAPP_SECRET',
  'WF_SHEET_WRITE_URL',
  'WF_SHEET_WRITE_SECRET',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_API_URL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'SERPER_API_KEY',
  'TAVILY_API_KEY',
  'JINA_API_KEY',
  'RESEND_API_KEY',
  'PROPERTY_FINDER_API_KEY',
  'PROPERTY_FINDER_API_SECRET',
  'PROPERTY_FINDER_AUTH_TOKEN',
  'PF_API_KEY',
  'PF_API_SECRET',
  'PF_WEBHOOK_SECRET',
  'WHATSAPP_API_TOKEN',
  'WHATSAPP_API_URL',
  'WHATSAPP_GATEWAY_URL',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_META_TOKEN',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_API_KEY',
  'WHATSAPP_WEBHOOK_SECRET',
  'ULTRAMSG_TOKEN',
  'WHATSAPP_GATEWAY_TOKEN',
  'OPENCLAW_API_KEY',
  'OPENCLAW_TOKEN',
  'OPENWA_ADMIN_API_KEY',
  'OPENWA_OPERATOR_KEY',
  'OPENWA_SESSION_ID',
  'OPENWA_SESSION_IDS',
  'ORCHESTRATOR_TOKEN',
  'WA_VERIFY_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'SENDGRID_API_KEY',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'N8N_API_KEY',
  'N8N_WEBHOOK_KEY',
  'PROPERTY_FINDER_JWT_TOKEN',
  'PF_JWT_TOKEN',
  'AIRTABLE_API_KEY',
  'SUPABASE_ACCESS_TOKEN',
];

function resolveEnvValue(key) {
  const candidates = ALIAS_RESOLVERS[key] || [key];
  for (const candidate of candidates) {
    const raw = process.env[candidate];
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed) {
      return {
        value: trimmed,
        sourceKey: candidate,
        aliased: candidate !== key,
      };
    }
  }
  return { value: '', sourceKey: null, aliased: false };
}

function setGitHubValue(repo, kind, key) {
  const resolved = resolveEnvValue(key);
  if (!resolved.value) {
    console.log(`[MISSING] ${kind} ${key}`);
    return;
  }

  const aliasNote = resolved.aliased ? ` (via ${resolved.sourceKey})` : '';
  if (DRY_RUN) {
    console.log(`[READY]   ${kind} ${key}${aliasNote}`);
    return;
  }

  try {
    execFileSync('gh', [kind, 'set', key, '--repo', repo], {
      input: `${resolved.value}\n`,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    console.log(`✅ Configured ${kind} ${key}${aliasNote} in ${repo}.`);
  } catch (err) {
    console.warn(`⚠️ Failed to configure ${kind} ${key} in ${repo}: ${err.message}`);
  }
}

if (!DRY_RUN) {
  try {
    execFileSync('gh', ['auth', 'status'], { stdio: 'ignore' });
  } catch {
    console.error('❌ GitHub CLI (`gh`) is not authenticated.');
    console.error('Run `gh auth login -h github.com` first, then run `pnpm env:push` (or `node scripts/setup-github-secrets.js --all-repos`).');
    process.exit(1);
  }
}

for (const repo of TARGET_REPOS) {
  console.log(`\n=== Target Repository: ${repo} ${DRY_RUN ? '(DRY RUN)' : ''} ===`);
  if (!ONLY_SECRETS) {
    for (const key of VARIABLES) setGitHubValue(repo, 'variable', key);
  }
  for (const key of SECRETS) setGitHubValue(repo, 'secret', key);
}
