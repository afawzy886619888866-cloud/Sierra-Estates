import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('Cloudflare deployment contract', () => {
  const ROOT_DIR = path.resolve(__dirname, '..');
  const WORKFLOWS_DIR = path.join(ROOT_DIR, '.github', 'workflows');
  const REALTY_APP_DIR = path.join(ROOT_DIR, 'apps', 'sierra-estates-realty');

  it('uses the existing unified Worker configuration and production workflow', () => {
    expect(fs.existsSync(path.join(REALTY_APP_DIR, 'wrangler.jsonc'))).toBe(true);
    expect(fs.existsSync(path.join(WORKFLOWS_DIR, 'deploy-cloudflare.yml'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT_DIR, 'deploy', 'wrangler.jsonc'))).toBe(true);
  });

  it('keeps provider-only configuration, scripts, and assets out of the repo', () => {
    const removedPaths = [
      'vercel.json', '.vercelignore', '.vercel', 'public/vercel.svg',
      'scripts/cleanup-vercel-deployments.mjs', 'scripts/deploy-vercel.sh',
      'scripts/vercel-ignore-build.sh', 'apps/sierra-estates-realty/scripts/vercel-build.sh',
      'apps/sierra-estates-realty/types/speed-insights.d.ts',
    ];
    for (const relativePath of removedPaths) {
      expect(fs.existsSync(path.join(ROOT_DIR, relativePath)), `${relativePath} must be absent`).toBe(false);
    }
  });

  it('keeps direct package dependencies and active workspace configuration provider-neutral', () => {
    const manifests = [
      JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')),
      JSON.parse(fs.readFileSync(path.join(REALTY_APP_DIR, 'package.json'), 'utf8')),
    ];
    const directProviderDeps = manifests.flatMap((pkg) =>
      ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((section) =>
        Object.keys(pkg[section] || {}).filter((name) => name.startsWith('@vercel/')),
      ),
    );
    expect(directProviderDeps).toEqual([]);
    expect(fs.readFileSync(path.join(ROOT_DIR, 'pnpm-workspace.yaml'), 'utf8')).not.toContain("'@vercel/*'");
  });

  it('exposes an explicit Cloudflare production deploy command', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const appPkg = JSON.parse(fs.readFileSync(path.join(REALTY_APP_DIR, 'package.json'), 'utf8'));
    expect(rootPkg.scripts['deploy:prod']).toContain('sierra-estates-client-page');
    expect(appPkg.scripts['deploy:cf']).toContain('build:cf');
    expect(appPkg.scripts['deploy:cf']).toContain('wrangler deploy');
    expect(fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'deploy-production.sh'), 'utf8')).toContain('pnpm deploy:prod');
  });

  it('deploy-cloudflare.yml fails closed without credentials and checks the live app', () => {
    const workflow = fs.readFileSync(path.join(WORKFLOWS_DIR, 'deploy-cloudflare.yml'), 'utf8');
    expect(workflow).toContain('::error::Missing CLOUDFLARE_API_TOKEN secret or CLOUDFLARE_ACCOUNT_ID variable.');
    expect(workflow).toContain('ALLOW_CREATE_NEW_WORKER');
    expect(workflow).toContain('https://sierra-estates.net/api/health');
    expect(workflow).toContain('CI gate (production) · audit + block');
  });

  it('does not expose server credentials as browser-visible variables', () => {
    const forbiddenNames = ['NEXT_PUBLIC_' + 'GEMINI_API_KEY', 'NEXT_PUBLIC_' + 'TELEGRAM_BOT_TOKEN'];
    for (const file of [path.join(ROOT_DIR, '.env.example'), path.join(ROOT_DIR, 'turbo.json')]) {
      const content = fs.readFileSync(file, 'utf8');
      for (const forbiddenName of forbiddenNames) expect(content).not.toContain(forbiddenName);
    }
  });

  it('keeps legacy Firebase deployment configs decommissioned in favor of Supabase', () => {
    expect(fs.existsSync(path.join(ROOT_DIR, 'firebase.json'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT_DIR, '.firebaserc'))).toBe(false);
    expect(fs.existsSync(path.join(WORKFLOWS_DIR, 'deploy-supabase.yml'))).toBe(true);
  });
});
