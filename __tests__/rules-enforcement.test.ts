/**
 * RULES.md, enforced. One test per rule; each runs the guard that owns it.
 *
 * The guards are plain Node modules under scripts/guards so the same code runs
 * here and from `node scripts/guards/run-all.mjs` in CI. A test that cannot fail
 * is not a test: every one of these was broken on purpose before it was called
 * done, and the red output is recorded in RULES.md next to the rule.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const RULES = [
  'r01-invented-product-data',
  'r02-contact-literals',
  'r03-ok-true-from-catch',
  'r04-derived-identifier',
  'r05-bounded-read-as-filter',
  'r06-green-skip',
  'r07-host-local-read',
  'r08-copy-numbers',
  'r09-single-backend',
  'r10-env-contract',
  'r11-status-honesty',
  'r12-locale-stylesheets',
  'r13-ci-check-attached',
  'r14-contact-in-ci',
];

describe('RULES.md is enforced', () => {
  for (const rule of RULES) {
    it(`${rule} holds`, () => {
      let stdout = '';
      try {
        stdout = execFileSync('node', ['scripts/guards/run-all.mjs', rule], {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch (err) {
        const failure = err as { stdout?: string; stderr?: string };
        throw new Error(`${rule} is broken:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`);
      }
      expect(stdout).toContain(`PASS ${rule}`);
    });
  }
});
