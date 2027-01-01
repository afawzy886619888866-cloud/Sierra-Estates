/**
 * Tests: Supabase migration chain reconciliation + deploy workflow contract
 * (2026-10-25).
 *
 * The "Deploy Supabase (schema + migrations)" workflow historically ran
 * ONLY apply-supabase-schema.mjs (schema.sql) — migrations 031–036 could
 * never reach production through it, and push events even attempted REAL
 * applies by default (inputs.dry_run is empty on push). All 7 recorded runs
 * failed at the credential gate because the SUPABASE_DB_URL secret does not
 * exist in the repository.
 *
 * 2026-10-31 completion: runs #8–#10 (Oct 27–31) proved the event-aware
 * routing was never actually wired — push events still took the apply path
 * because an absent inputs.dry_run coerces to false. The step conditions are
 * now explicitly event-aware (push = validate-only; apply requires an
 * explicit workflow_dispatch with dry_run=false), and this contract pins
 * that routing so it cannot silently regress.
 *
 * Pinned here:
 *   · the new chain applier (apply-supabase-migrations.mjs) derives ledger
 *     versions with G2 parity — 031/032/033 map to the versions already
 *     recorded in production (20261019031000/32000/33000), so reconciliation
 *     skips them instead of re-applying;
 *   · every derived version is unique and the chain validates statically
 *     (dry-run exits 0, no credentials, no network);
 *   · the workflow now applies schema AND migrations on the real path,
 *     gates credentials on the apply branch only, and defaults push events
 *     to safe dry-run validation;
 *   · migrations 031–036 exist and carry their advertised content.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const APPLIER = path.join(ROOT, 'scripts', 'apply-supabase-migrations.mjs');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'deploy-supabase.yml');

function dryRunOutput(): string {
  return execFileSync('node', [APPLIER, '--dry-run'], { encoding: 'utf8', cwd: ROOT });
}

describe('apply-supabase-migrations.mjs — chain + ledger reconciliation', () => {
  it('dry-run validates the whole chain statically (exit 0, no credentials)', () => {
    const out = dryRunOutput();
    expect(out).toContain('static validation passed');
    expect(out).toContain('no network call was made');
  });

  it('derives ledger versions with G2 parity for 031/032/033', () => {
    const out = dryRunOutput();
    // These exact versions are already recorded in the production ledger
    // (G2 evidence) — parity means the applier will SKIP them, never
    // re-apply, on its first real run.
    expect(out).toContain('20261019031000  20261019_031_stable_listing_codes.sql');
    expect(out).toContain('20261019032000  20261019_032_domain_parity_and_code_immutability.sql');
    expect(out).toContain('20261019033000  20261019_033_owner_outreach_audit_log.sql');
  });

  it('derives unique versions across the whole chain (incl. 019/019c, 020a/020b)', () => {
    const out = dryRunOutput();
    const versions = [...out.matchAll(/^\s+(\d{5,14})\s+\S+\.sql$/gm)].map((m) => m[1]);
    expect(versions.length).toBeGreaterThanOrEqual(34);
    expect(new Set(versions).size).toBe(versions.length);
    // collision disambiguation stays ordered: 019 < 019c
    expect(versions.indexOf('20261002019000')).toBeLessThan(versions.indexOf('20261002019001'));
    expect(versions).toContain('20261003020000');
    expect(versions).toContain('20261003020001');
  });

  it('covers migrations 031–036 in the chain', () => {
    const out = dryRunOutput();
    for (const f of [
      '20261019_031_stable_listing_codes.sql',
      '20261019_032_domain_parity_and_code_immutability.sql',
      '20261019_033_owner_outreach_audit_log.sql',
      '20261021_034_owner_outreach_template_softening.sql',
      '20261021_035_listing_self_transition_guard.sql',
      '20261025_036_security_definer_search_path.sql',
    ]) {
      expect(out).toContain(f);
      expect(fs.existsSync(path.join(MIGRATIONS, f))).toBe(true);
    }
  });

  it('reads the live ledger FIRST and skips already-recorded migrations (source contract)', () => {
    const code = fs.readFileSync(APPLIER, 'utf8');
    // ONE ledger, the one with the real history: public.schema_migrations is
    // written by the runtime applier (app/(en)/api/cron/apply-migrations/route.ts)
    // and keyed by file name + checksum. The Supabase CLI table this script
    // used to read does not exist on the project, which is why every real
    // apply died before running a migration.
    expect(code).toContain('SELECT name, checksum FROM public.schema_migrations');
    expect(code).not.toContain('FROM supabase_migrations.schema_migrations');
    expect(code).toContain('already-in-ledger');
    // Applies strictly in order and STOPS at the first failure.
    expect(code).toContain('stop at the first failure');
    expect(code).toContain('break; // stop at the first failure');
  });
});

describe('deploy-supabase.yml — workflow contract', () => {
  const wf = fs.readFileSync(WORKFLOW, 'utf8');

  it('APPLIES on a push to main touching supabase/** (no silent validate-only path)', () => {
    // 2026-12-21: the old contract pinned "push = validate-only", which is
    // exactly how a merged migration reported success without being applied.
    expect(wf).toContain("'supabase/**'");
    expect(wf).toContain("if: ${{ github.event_name == 'push' || inputs.dry_run != true }}");
    expect(wf).not.toContain("github.event_name == 'push' || inputs.dry_run != false");
  });

  it('applies and then verifies the ledger on the real path', () => {
    expect(wf).toContain('node scripts/apply-supabase-migrations.mjs');
    expect(wf).toContain('apply-supabase-migrations.mjs --verify');
  });

  it('validates the chain with NO credentials when a dry run is requested', () => {
    expect(wf).toContain('Validate migration chain (dry run — no credentials needed)');
    expect(wf).toContain("if: ${{ github.event_name == 'workflow_dispatch' && inputs.dry_run == true }}");
  });

  it('fails loudly when the apply path has no credential', () => {
    expect(wf).toContain('Require SUPABASE_ACCESS_TOKEN (fail loudly — apply path)');
    expect(wf).toContain('exit 1');
    expect(wf).toContain('A migration that was not applied must never look applied');
  });
});

describe('apply-supabase-migrations.mjs — the ledger is verified, not assumed', () => {
  const code = fs.readFileSync(APPLIER, 'utf8');

  it('has a --verify mode that exits non-zero on pending or drifted files', () => {
    expect(code).toContain('const VERIFY = process.argv.includes');
    expect(code).toContain('NOT in the live ledger');
    expect(code).toContain('different checksum');
    expect(code).toContain('process.exit(1)');
  });

  it('can print a one-time baseline for files applied by hand', () => {
    expect(code).toContain('--baseline-sql');
    expect(code).toContain('ON CONFLICT (name) DO NOTHING');
  });

  it('the runtime applier fails instead of skipping a changed, already-recorded file', () => {
    const route = fs.readFileSync(
      path.join(ROOT, 'apps/sierra-estates-realty/app/(en)/api/cron/apply-migrations/route.ts'),
      'utf8',
    );
    expect(route).toContain('mismatched.push(file)');
    expect(route).toContain('checksum_mismatch');
    // A missing bundle is a failure, never a silent success. The sentence
    // changed on 2026-12-21 (RULES.md R7: the route names what it looked for
    // and where), so the test asserts the failure, not the old wording.
    expect(route).toContain("error: 'migrations_directory_missing'");
    expect(route).toContain('status: 503');
  });
});

describe('migrations 031–036 — advertised content present', () => {
  it('031 mints stable codes via a Postgres sequence and preserves existing codes', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS, '20261019_031_stable_listing_codes.sql'), 'utf8');
    expect(sql).toMatch(/CREATE SEQUENCE IF NOT EXISTS/i);
    expect(sql).toMatch(/code IS NULL OR TRIM\(code\) = ''/);
  });

  it('032 adds the domain-parity columns (sources/status_history)', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS, '20261019_032_domain_parity_and_code_immutability.sql'), 'utf8');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS status_history/);
  });

  it('033 creates the owner_outreach_log audit table with RLS', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS, '20261019_033_owner_outreach_audit_log.sql'), 'utf8');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.owner_outreach_log/i);
    expect(sql).toMatch(/ROW LEVEL SECURITY/i);
  });

  it('036 pins search_path on the SECURITY DEFINER functions', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS, '20261025_036_security_definer_search_path.sql'), 'utf8');
    expect(sql).toMatch(/ALTER FUNCTION public\.flag_stale_listings\(\)\s+SET search_path = public, pg_temp/);
    expect(sql).toMatch(/ALTER FUNCTION public\.listing_status_guard\(\)\s+SET search_path = public, pg_temp/);
  });
});

describe('classifyLedger — the allowlist is a decision, not a hole', () => {
  // Imported from the applier itself, so this tests the code that runs, not a copy.
  const checksumOf = (f: string) => 'sum:' + f;

  it('reports an unlisted drift as drift (and the deploy fails on it)', async () => {
    const mod = await import('../scripts/apply-supabase-migrations.mjs');
    const files = ['a.sql', 'b.sql'];
    const live = new Map([
      ['a.sql', 'sum:a.sql'],
      ['b.sql', 'OLD'], // recorded, but the file on disk changed
    ]);
    const out = mod.classifyLedger(files, live, new Set<string>(), checksumOf);
    expect(out.pending).toEqual([]);
    expect(out.drifted).toEqual(['b.sql']);
    expect(out.driftedAccepted).toEqual([]);
  });

  it('accepts only what the allowlist names', async () => {
    const mod = await import('../scripts/apply-supabase-migrations.mjs');
    const files = ['a.sql', 'b.sql', 'c.sql'];
    const live = new Map([
      ['a.sql', 'sum:a.sql'],
      ['b.sql', 'OLD'],
      ['c.sql', 'OLD'],
    ]);
    const out = mod.classifyLedger(files, live, new Set(['b.sql']), checksumOf);
    expect(out.driftedAccepted).toEqual(['b.sql']);
    expect(out.drifted).toEqual(['c.sql']); // c is NOT listed, so it still fails
  });

  it('reports an unrecorded file as pending', async () => {
    const mod = await import('../scripts/apply-supabase-migrations.mjs');
    const out = mod.classifyLedger(['new.sql'], new Map(), new Set<string>(), checksumOf);
    expect(out.pending).toEqual(['new.sql']);
  });

  // 2026-12-22: 095 joins the list, and the reason is written here because this
  // list is a decision and not a hole. 20261221_095 was added by #617 and edited
  // by #618 twenty-nine minutes later, after the first version had already been
  // recorded as applied, so the deploy refused every run on a checksum mismatch.
  // Checked against production read-only on 22 December 2026:
  // public.rpc_apply_listing_patches exists (returns integer, plpgsql,
  // search_path public, statement_timeout 30s); a case-insensitive search of its
  // live pg_get_functiondef for "location" returns false; and public.listings has
  // no location, address, lat or lng column. The live function is the corrected
  // one, so the repo file is right and the recorded checksum is the pre-fix file.
  // Decided by Ahmed on that evidence, relayed by main, 22 December 2026.
  // A fifth entry is still a decision: change this list deliberately, never to
  // make a red run green.
  //
  // The fourth, 20261120_052_listing_waiting_list.sql, was added 22 December 2026
  // on the same evidence standard as the third: applied 2026-12-21 with checksum
  // 5ee5292ec0d7693d, then edited on 22 December by bcbb676c (#705) in a single
  // comment line (the dead number -> 01133892192). No DDL changed. Read-only
  // check of production on 22 December: the live table carries all 17 columns,
  // six indexes including the ivfflat embedding index, six constraints including
  // both CHECKs and the listings foreign key, RLS on with both staff policies,
  // plus whatsapp_station_groups with its four seeded rows and
  // match_waiting_list_gemini. The live shape is the file's shape.
  // Five since 2027-01-01. The fifth is 167's header-only drift (commit 243c2f6d
  // corrected "Migration 166" to "Migration 167" after the file had been applied,
  // and deploy run 53157743966 refused it, correctly). The list is a decision, so
  // this assertion is the place a new decision has to be written down: changing
  // the file without changing this test fails here, on purpose.
  it('the shipped allowlist names exactly the five reviewed files', () => {
    const listed = fs
      .readFileSync(path.join(MIGRATIONS, '.ledger-drift-accepted'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean);
    expect(listed.sort()).toEqual([
      '012_workflow_studio.sql',
      '20261101_041_close_view_rls_bypass_and_pii_columns.sql',
      '20261120_052_listing_waiting_list.sql',
      '20261221_095_patch_rpc_sync_columns.sql',
      '20261231_167_broker_source_cannot_publish.sql',
    ]);
  });
});
