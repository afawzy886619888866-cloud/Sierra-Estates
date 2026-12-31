import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest, scanFiles } from '../sierra-guardian.mjs';
import { loadSystemManifest, validateSierraEnv, SierraEnvKillSwitchError } from '../../../lib/env/load-sierra-env.mjs';
import { reportGuardianStatus } from '../report-guardian-status.mjs';

test('sierra-system-manifest.json passes all Brand v3.0, Sheet A:AH, R2, and Channel Isolation checks', () => {
  const manifest = loadSystemManifest();
  assert.deepEqual(validateManifest(manifest), []);

  // Rejects slogan starting with "THE"
  const bad = structuredClone(manifest);
  bad.brand.slogan = 'THE BEST DECISIONS, AI-DRIVEN.';
  const problems = validateManifest(bad);
  assert.ok(problems.some((p) => p.includes('slogan')));
});

test('validateSierraEnv trips fail-fast kill-switch + Telegram alert on banned refs or platforms', async () => {
  const deadRef = Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString();
  const deadGid = Buffer.from('MTEyNzk1ODYwNg==', 'base64').toString();
  let telegramHits = 0;
  const fakeFetch = async () => {
    telegramHits++;
    return { ok: true, status: 200 };
  };

  await assert.rejects(
    () =>
      validateSierraEnv(
        {
          NEXT_PUBLIC_SUPABASE_URL: `https://${deadRef}.supabase.co`,
          TELEGRAM_BOT_TOKEN: 'tg-tok',
          TELEGRAM_ADMIN_CHAT_ID: '100',
        },
        { fetchImpl: fakeFetch },
      ),
    SierraEnvKillSwitchError,
  );
  assert.equal(telegramHits, 1);

  await assert.rejects(
    () =>
      validateSierraEnv(
        { MASTER_SHEET_GID: deadGid },
        { dryRun: true },
      ),
    SierraEnvKillSwitchError,
  );

  await assert.rejects(
    () =>
      validateSierraEnv(
        { FIREBASE_API_KEY: 'abc' },
        { dryRun: true },
      ),
    SierraEnvKillSwitchError,
  );

  const ok = await validateSierraEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://tyubilswpgmyjiaiyogh.supabase.co',
      MASTER_SHEET_GID: '1734301610',
    },
    { dryRun: true },
  );
  assert.equal(ok.ok, true);
});

test('scanFiles blocks committed .env, .wwebjs_auth, Owner_Phone leaks, and banned legacy refs', () => {
  const deadRef = Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString();
  const contents = {
    '.env.production': 'SECRET=1',
    '.wwebjs_auth/session/Default': 'token',
    'apps/sierra-estates-realty/app/(en)/(site)/leak.tsx': 'export const x = row.Owner_Phone;',
    'apps/sierra-estates-realty/lib/bad.ts': `export const u = "https://${deadRef}.supabase.co";`,
    'apps/sierra-estates-realty/lib/clean.ts': 'export const u = "https://tyubilswpgmyjiaiyogh.supabase.co";',
  };
  const violations = scanFiles({
    files: Object.keys(contents),
    readFile: (f) => contents[f],
  });
  assert.ok(violations.some((v) => v.file === '.env.production'));
  assert.ok(violations.some((v) => v.file === '.wwebjs_auth/session/Default'));
  assert.ok(violations.some((v) => v.file.endsWith('leak.tsx') && v.reason.includes('Owner_Phone')));
  assert.ok(violations.some((v) => v.file.endsWith('bad.ts')));
  assert.ok(!violations.some((v) => v.file.endsWith('clean.ts')));
});

test('reportGuardianStatus runs cleanly in dry-run mode', async () => {
  const res = await reportGuardianStatus({
    status: 'success',
    branch: 'feat/test',
    prNumber: 999,
    commitSha: 'abcdef123456',
    dryRun: true,
  });
  assert.equal(res.dryRun, true);
  assert.equal(res.stateKey, 'guardian:pr:999');
  assert.equal(res.payload.category, 'open_pr');
});
