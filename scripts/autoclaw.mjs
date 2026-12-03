#!/usr/bin/env node
/**
<<<<<<< HEAD
 * AutoClaw Autonomous Assistant Hub for Sierra Estates
 * Provides unified tooling for GitHub, Supabase, and agent tasks.
=======
 * AutoClaw status helper for GitHub Actions and Sierra Estates deployments.
 * Cloudflare Worker releases are reported from the Deploy Cloudflare workflow.
>>>>>>> origin/backup/vercel-removal-wip-20261128
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key] = match;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile(path.join(ROOT, 'tools/autoclaw/.env'));
loadEnvFile(path.join(ROOT, '.env'));
loadEnvFile(path.join(ROOT, '.env.local'));

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const REPO = 'afawzy886619888866-cloud/Sierra-Estates';
const command = process.argv[2] || 'status';
const githubHeaders = {
  Authorization: `Bearer ${GITHUB_TOKEN || ''}`,
  'User-Agent': 'AutoClaw-Agent',
  Accept: 'application/vnd.github+json',
};

async function checkStatus() {
  console.log('🐾 [AutoClaw Status Check]');
  console.log('──────────────────────────────────────────────────────');
  if (!GITHUB_TOKEN) {
    console.log('⚠️ GitHub: GITHUB_TOKEN not configured.');
  } else {
    try {
      const res = await fetch('https://api.github.com/user', { headers: githubHeaders });
      if (res.ok) {
        const user = await res.json();
        console.log(`✅ GitHub: Connected as ${user.login} (ID: ${user.id})`);
      } else {
        console.log(`❌ GitHub: Auth error (${res.status})`);
      }
    } catch (error) {
      console.log(`❌ GitHub: Network error (${error.message})`);
    }
  }
<<<<<<< HEAD

  // 2. Workspace
  const ws = 'H:/Sierra Estates';
  console.log(`📁 Workspace: ${ws} (Exists: ${fs.existsSync(ws)})`);
  console.log('──────────────────────────────────────────────────────');
}

=======
  console.log('☁️ Cloudflare: Production releases are managed by .github/workflows/deploy-cloudflare.yml.');
  console.log(`📁 Workspace: ${ROOT} (Exists: ${fs.existsSync(ROOT)})`);
  console.log('──────────────────────────────────────────────────────');
}

async function listDeployments() {
  if (!GITHUB_TOKEN) throw new Error('GITHUB_TOKEN or GH_TOKEN is required to read workflow runs.');
  const url = `https://api.github.com/repos/${REPO}/actions/workflows/deploy-cloudflare.yml/runs?per_page=5`;
  const res = await fetch(url, { headers: githubHeaders });
  if (!res.ok) throw new Error(`GitHub Actions API error: ${res.status}`);
  const data = await res.json();
  console.log('☁️ [Recent Cloudflare Worker deployments]');
  for (const run of data.workflow_runs || []) {
    console.log(` • [${run.status}/${run.conclusion || 'running'}] ${run.head_sha?.slice(0, 12)} (${new Date(run.created_at).toLocaleString()}) -> ${run.html_url}`);
  }
}

>>>>>>> origin/backup/vercel-removal-wip-20261128
async function listGithubRuns() {
  if (!GITHUB_TOKEN) throw new Error('GITHUB_TOKEN or GH_TOKEN is required to read workflow runs.');
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?per_page=5`, { headers: githubHeaders });
  if (!res.ok) throw new Error(`GitHub Actions API error: ${res.status}`);
  const data = await res.json();
  console.log('⚙️ [Recent GitHub Actions runs]');
  for (const run of data.workflow_runs || []) {
    console.log(` • [${run.status}/${run.conclusion || 'running'}] ${run.name} (#${run.run_number}) -> ${run.html_url}`);
  }
}

async function main() {
  switch (command) {
    case 'status':
      await checkStatus();
      break;
<<<<<<< HEAD
=======
    case 'deployments':
    case 'cloudflare:deployments':
      await listDeployments();
      break;
>>>>>>> origin/backup/vercel-removal-wip-20261128
    case 'runs':
    case 'github:runs':
      await listGithubRuns();
      break;
    case 'help':
    default:
<<<<<<< HEAD
      console.log(`
🐾 AutoClaw Commands:
  node autoclaw.mjs status               - Check tokens & connection status
  node autoclaw.mjs github:runs          - List recent GitHub Actions runs
`);
=======
      console.log(`\n🐾 AutoClaw Commands:
  node autoclaw.mjs status                    - Check GitHub and deployment status
  node autoclaw.mjs cloudflare:deployments    - List recent Cloudflare Worker releases
  node autoclaw.mjs github:runs               - List recent GitHub Actions runs\n`);
>>>>>>> origin/backup/vercel-removal-wip-20261128
      if (command !== 'help') await checkStatus();
      break;
  }
}

main().catch((error) => {
  console.error('AutoClaw failed:', error.message);
  process.exitCode = 1;
});
