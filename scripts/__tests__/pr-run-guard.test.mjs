/**
 * The PR run guard's decision, tested where it matters: a head old enough to
 * have run CI, with no run behind it.
 *
 *   node --test scripts/__tests__/pr-run-guard.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { decide } = require('../../.github/scripts/pr-run-guard.cjs');

test('a head with a workflow run is fine, however old', () => {
  const v = decide({ hasRun: true, headAgeMinutes: 600, graceMinutes: 10 });
  assert.equal(v.ok, true);
});

test('a head inside the grace window is left alone', () => {
  const v = decide({ hasRun: false, headAgeMinutes: 3, graceMinutes: 10 });
  assert.equal(v.ok, true, 'a push attaches its run a few seconds later; red here would be red on every push');
  assert.match(v.reason, /grace/);
});

test('a head past the grace window with no run is a failure', () => {
  const v = decide({ hasRun: false, headAgeMinutes: 11, graceMinutes: 10 });
  assert.equal(v.ok, false);
  assert.match(v.reason, /no workflow run/);
});

test('the boundary is the grace window, and it is exclusive', () => {
  assert.equal(decide({ hasRun: false, headAgeMinutes: 10, graceMinutes: 10 }).ok, false);
  assert.equal(decide({ hasRun: false, headAgeMinutes: 9, graceMinutes: 10 }).ok, true);
});
