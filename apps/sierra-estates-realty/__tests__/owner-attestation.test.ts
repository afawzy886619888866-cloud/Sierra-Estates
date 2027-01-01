/**
 * The owner's word as evidence a lane cannot manufacture (2027-01-01).
 *
 * Measured before this existed: a customer-facing pull request's "Owner word
 * required" check went from red to green with nothing changed but a JSON file on
 * main. A record a lane can write is not a second factor. The attestation is an
 * Ed25519 signature over the decision's own facts, made by the runtime that holds
 * the key and can read the owner's channel, and verified here with the public half.
 *
 * These tests are the forgery cases, because a second factor nobody has tried to
 * forge is a second factor nobody has checked.
 */
import { generateKeyPairSync } from 'node:crypto';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { signAttestation, verifyAttestation, canonicalJson } = require('../../../.github/scripts/owner-attestation.cjs');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { validateRecord } = require('../../../.github/scripts/owner-word-check.cjs');

const SHA = 'b0127eca949430e3138645210850271b64c4c419';
const PR = 1932;

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

const runtimeKey = keypair();
const laneKey = keypair();

function record(overrides: Record<string, unknown> = {}) {
  return {
    pr: PR,
    decision: 'approved',
    head_sha: SHA,
    approved_by: 'main (the main agent), as an operator repair - NOT the owner',
    source: 'main agent instruction, 2027-01-01 03:47 EET',
    source_message_id: 'msg-01ABC',
    ...overrides,
  };
}

function attested(overrides: Record<string, unknown> = {}) {
  const base = record(overrides);
  return { ...base, attestation: signAttestation(base, runtimeKey.priv, 'owner-2027-01') };
}

const keyOf = (pem: string) => (keyId: string) => (keyId === 'owner-2027-01' ? pem : null);
const validate = (rec: unknown, opts: Record<string, unknown> = {}) =>
  validateRecord(rec, { pr: PR, sha: SHA, readPublicKey: keyOf(runtimeKey.pub), ...opts });

describe('owner decision attestation', () => {
  it('accepts a record signed by the owner-decision key for this exact commit', () => {
    const out = validate(attested());
    expect(out.invalid).toBeUndefined();
    expect(out.record).toBeTruthy();
  });

  it('rejects a record whose facts were changed after signing', () => {
    const rec = attested();
    rec.head_sha = 'ffffffffffffffffffffffffffffffffffffffff';
    const out = validate(rec, { sha: rec.head_sha });
    expect(out.invalid).toMatch(/different facts/);
  });

  it('rejects a signature made by another key', () => {
    const base = record();
    const forged = { ...base, attestation: signAttestation(base, laneKey.priv, 'owner-2027-01') };
    const out = validate(forged);
    expect(out.invalid).toMatch(/does not verify/);
  });

  it('rejects a key id with no published public key', () => {
    const base = record();
    const rec = { ...base, attestation: signAttestation(base, laneKey.priv, 'lane-key') };
    const out = validate(rec);
    expect(out.invalid).toMatch(/no public key/);
  });

  it('rejects an attestation that covers a different message id than the record states', () => {
    const rec = attested();
    rec.source_message_id = 'msg-OTHER';
    const out = validate(rec);
    expect(out.invalid).toMatch(/different facts/);
  });

  it('rejects a plain record once attestation is required', () => {
    const out = validate(record(), { requireAttestation: true });
    expect(out.invalid).toMatch(/no attestation/);
  });

  it('still accepts a plain record while attestation is not yet required, so the lock does not block', () => {
    const out = validate(record(), { requireAttestation: false });
    expect(out.invalid).toBeUndefined();
  });

  it('rejects a valid attestation reused for a different pull request', () => {
    const rec = attested();
    const out = validateRecord(rec, { pr: 9999, sha: SHA, readPublicKey: keyOf(runtimeKey.pub) });
    expect(out.invalid).toMatch(/different pull request/);
  });

  it('canonicalises facts so key order cannot change what was signed', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });

  it('says so when a signature is present but nothing requires it', () => {
    const out = validate(attested(), { requireAttestation: false });
    expect(out.record).toBeTruthy();
    expect(out.warning).toMatch(/not set/);
  });

  it('does not warn once attestation is required', () => {
    const out = validate(attested(), { requireAttestation: true });
    expect(out.warning).toBeUndefined();
  });

  it('reports an unsigned record as such rather than passing it', () => {
    const out = verifyAttestation(record(), keyOf(runtimeKey.pub));
    expect(out).toEqual({ ok: false, reason: 'no attestation' });
  });
});
