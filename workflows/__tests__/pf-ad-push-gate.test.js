'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolvePushMode, hasLiveFlag } = require('../lib/pf-ad-push-gate');

const FULL_ENV = {
  PF_AD_PUSH_ENABLED: 'true',
  PF_ATLAS_ENDPOINT: 'https://atlas.example.test/v1/listings',
  PF_API_TOKEN: 'token-value',
};

test('default run is a dry run with every reason listed', () => {
  const { mode, reasons } = resolvePushMode([], {});
  assert.strictEqual(mode, 'dry-run');
  assert.deepStrictEqual(reasons, [
    'missing --live flag',
    'PF_AD_PUSH_ENABLED is not "true"',
    'PF_ATLAS_ENDPOINT is not set',
    'PF_API_TOKEN is not set',
  ]);
});

test('live needs the flag and all three env switches', () => {
  assert.strictEqual(resolvePushMode(['--live'], FULL_ENV).mode, 'live');
  assert.strictEqual(resolvePushMode([], FULL_ENV).mode, 'dry-run');
  assert.strictEqual(resolvePushMode(['--live'], { ...FULL_ENV, PF_AD_PUSH_ENABLED: 'false' }).mode, 'dry-run');
  assert.strictEqual(resolvePushMode(['--live'], { ...FULL_ENV, PF_ATLAS_ENDPOINT: '' }).mode, 'dry-run');
  assert.strictEqual(resolvePushMode(['--live'], { ...FULL_ENV, PF_API_TOKEN: undefined }).mode, 'dry-run');
});

test('PF_AD_PUSH_ENABLED must be exactly true', () => {
  for (const value of ['TRUE', '1', 'yes', ' true ', 'True']) {
    const { mode, reasons } = resolvePushMode(['--live'], { ...FULL_ENV, PF_AD_PUSH_ENABLED: value });
    assert.strictEqual(mode, 'dry-run', `value ${JSON.stringify(value)} must not enable live mode`);
    assert.ok(reasons.includes('PF_AD_PUSH_ENABLED is not "true"'));
  }
  assert.strictEqual(
    resolvePushMode(['--live'], { ...FULL_ENV, PF_AD_PUSH_ENABLED: 'true' }).mode,
    'live',
  );
});

test('the flag is read from anywhere in argv and nowhere else', () => {
  assert.strictEqual(hasLiveFlag(['--limit', '5', '--live']), true);
  assert.strictEqual(hasLiveFlag(['--limit', '5']), false);
  assert.strictEqual(hasLiveFlag(undefined), false);
  assert.strictEqual(hasLiveFlag(['--live-ish']), false);
});
