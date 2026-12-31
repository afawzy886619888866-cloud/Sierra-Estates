#!/usr/bin/env node
/**
 * Report Sierra Guardian pre-merge branch / PR status to Supabase `public.system_state`
 * and Telegram. Never fails the workflow when optional secrets are absent (e.g. fork PRs
 * or local `--dry-run` checks).
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ACTIVE_REF = 'tyubilswpgmyjiaiyogh';

export async function reportGuardianStatus({
  status = process.env.GUARDIAN_STATUS || 'unknown',
  branch = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || 'local',
  prNumber = process.env.PR_NUMBER ? Number(process.env.PR_NUMBER) : null,
  commitSha = process.env.GITHUB_SHA || '',
  runUrl = process.env.RUN_URL || '',
  dryRun = process.argv.includes('--dry-run'),
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const supabaseUrl = String(env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const tgToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = String(env.TELEGRAM_ADMIN_CHAT_ID || env.TELEGRAM_CHAT_ID || '').trim();

  const stateKey = prNumber ? `guardian:pr:${prNumber}` : `guardian:branch:${branch}`;
  const payload = {
    state_key: stateKey,
    category: prNumber ? 'open_pr' : 'active_branch',
    status,
    branch_name: branch,
    pr_number: Number.isFinite(prNumber) && prNumber > 0 ? prNumber : null,
    commit_sha: commitSha.slice(0, 40) || null,
    details: { runUrl: runUrl || null, reportedAt: new Date().toISOString() },
    updated_by: 'sierra-guardian',
    updated_at: new Date().toISOString(),
  };

  if (dryRun) {
    return { dryRun: true, stateKey, payload, supabaseWritten: false, telegramSent: false };
  }

  let supabaseWritten = false;
  if (supabaseUrl && supabaseKey && supabaseUrl.includes(ACTIVE_REF)) {
    try {
      const res = await fetchImpl(`${supabaseUrl}/rest/v1/system_state?on_conflict=state_key`, {
        method: 'POST',
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(payload),
      });
      supabaseWritten = res.ok;
    } catch {
      supabaseWritten = false;
    }
  }

  let telegramSent = false;
  if (tgToken && tgChat) {
    const icon = status === 'success' ? '✅' : '🚨';
    const text = [
      `${icon} <b>Sierra Guardian — Pre-Merge Check: ${status.toUpperCase()}</b>`,
      `<b>Branch:</b> ${branch}`,
      prNumber ? `<b>PR:</b> #${prNumber}` : '',
      commitSha ? `<b>SHA:</b> <code>${commitSha.slice(0, 8)}</code>` : '',
      runUrl ? `<b>Run:</b> ${runUrl}` : '',
    ].filter(Boolean).join('\n');
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: tgChat, text, parse_mode: 'HTML' }),
      });
      telegramSent = res.ok;
    } catch {
      telegramSent = false;
    }
  }

  return { dryRun: false, stateKey, payload, supabaseWritten, telegramSent };
}

async function main() {
  const res = await reportGuardianStatus();
  console.log(JSON.stringify(res));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`report-guardian-status error: ${err.message}`);
    process.exit(1);
  });
}
