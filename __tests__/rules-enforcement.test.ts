/**
 * RULES.md, enforced. One test per guard; each runs the guard that owns a rule.
 *
 * The guards are plain Node modules under scripts/guards so the same code runs
 * here and from `node scripts/guards/run-all.mjs` in CI. A test that cannot fail
 * is not a test: every one of these was broken on purpose before it was called
 * done, and the red output is recorded in RULES.md next to the rule.
 *
 * 2026-12-23: this file used to carry a hand-written list that stopped at r14
 * while the runner registered twenty-seven guards. r16, r19, r20 and everything
 * from r30 up were never invoked by the test suite, so a guard could be green
 * when run and green when checked while CI would not have noticed if it broke -
 * a rule nobody enforced. The list is now read from the directory, and the two
 * directions are asserted: every guard on disk must be registered in the runner,
 * and every guard the runner registers must exist on disk. A new guard that
 * nobody wires fails here rather than passing quietly.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const GUARDS_DIR = path.join(ROOT, 'scripts', 'guards');
const RUNNER = path.join(GUARDS_DIR, 'run-all.mjs');

/** Every guard on disk, by module name: r01-invented-product-data, … */
const RULES = fs
  .readdirSync(GUARDS_DIR)
  .filter((file) => /^r\d+-[a-z0-9-]+\.mjs$/.test(file))
  .map((file) => file.replace(/\.mjs$/, ''))
  .sort();

/** The guards the runner actually registers, read from its import lines. */
function registeredGuards(): string[] {
  const source = fs.readFileSync(RUNNER, 'utf8');
  return [...source.matchAll(/import \* as r\d+ from '\.\/(r\d+-[a-z0-9-]+)\.mjs'/g)].map((m) => m[1]).sort();
}

describe('RULES.md is enforced', () => {
  it('finds the guards it is meant to run', () => {
    expect(RULES.length).toBeGreaterThan(0);
  });

  it('registers every guard on disk in the runner', () => {
    const registered = new Set(registeredGuards());
    const unregistered = RULES.filter((rule) => !registered.has(rule));
    // A guard that exists but is not in the runner is a file, not a guard.
    expect(unregistered).toEqual([]);
  });

  it('registers no guard that is missing from disk', () => {
    const onDisk = new Set(RULES);
    const missing = registeredGuards().filter((rule) => !onDisk.has(rule));
    expect(missing).toEqual([]);
  });

  for (const rule of RULES) {
    // The runner reports each guard by its own `id`, which is just the number for
    // the oldest guards (r19, r20) and the full module name for the rest. The
    // prefix is the one thing both spellings share.
    const prefix = rule.split('-')[0];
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
      expect(stdout).toContain(`PASS ${prefix}`);
    });
  }
});
