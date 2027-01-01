#!/usr/bin/env node
/**
 * The owner's word as evidence a lane cannot manufacture.
 *
 * WHY (2027-01-01). The "Owner word required" check reads a file on main. A lane
 * can write that file, so the check stops an accident and not a lane that wants
 * through: measured, a customer-facing pull request's check went from red to
 * green with nothing changed but a JSON file. A record with a `source` field that
 * nobody verifies is a claim with no owner behind it.
 *
 * WHAT THIS ADDS. A record may carry an `attestation`: an Ed25519 signature over
 * the decision's own facts, made by a key that lives where a lane cannot reach
 * it - the assistant runtime that can actually read the owner's channel. CI
 * verifies the signature with the public half, which is all it needs and all it
 * may have.
 *
 * WHAT IT PROVES, EXACTLY. That whoever holds the private key signed THIS
 * decision: this pull request, this head sha, this decision, and this message id.
 * It does not prove the message exists - only the runtime can see the channel -
 * so the runtime is expected to have read the message before signing, and the
 * `source_message_id` it signs is the id it read. A lane cannot produce that
 * signature, so it cannot invent a decision, and it cannot reuse a real one for a
 * different commit.
 *
 * WHAT IT DOES NOT PROVE. That the holder of the key is the owner. It proves the
 * signature came from the one runtime trusted to speak for him, which is the same
 * trust the rest of this system already places in that runtime. The key boundary
 * is the whole security property: if a lane can read the private key, this is
 * decoration, so the key must not live in the repository, in CI secrets, or in
 * any vault a lane can open.
 */
const crypto = require('node:crypto');

const ALG = 'ed25519';

/** The facts the signature covers. Anything not in here is not approved. */
function signedFacts(record) {
  return {
    pr: Number(record.pr),
    head_sha: String(record.head_sha || ''),
    decision: String(record.decision || ''),
    approved_by: String(record.approved_by || ''),
    source_message_id: String(record.source_message_id || ''),
  };
}

/** Deterministic bytes: same facts, same signature input, whatever the key order. */
function canonicalJson(value) {
  return JSON.stringify(value, Object.keys(value).sort());
}

/**
 * Verify a record's attestation.
 *
 * @param {object} record the parsed .github/owner-approvals/<pr>.json
 * @param {(keyId: string) => string|null} readPublicKey PEM for a key id, or null
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
function verifyAttestation(record, readPublicKey) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'no record' };
  const att = record.attestation;
  if (!att || typeof att !== 'object') return { ok: false, reason: 'no attestation' };
  if (att.alg !== ALG) return { ok: false, reason: `unsupported algorithm ${JSON.stringify(att.alg)}` };
  if (!att.key_id) return { ok: false, reason: 'attestation names no key' };
  if (typeof att.signature !== 'string' || !att.signature) return { ok: false, reason: 'no signature' };

  const facts = signedFacts(record);
  if (!facts.source_message_id) return { ok: false, reason: 'no source message id to attest' };
  // The attestation must cover the record it sits in. A signature over different
  // facts is a signature for something else.
  let claimed;
  try {
    claimed = canonicalJson(att.payload || {});
  } catch {
    return { ok: false, reason: 'attestation payload is not serialisable' };
  }
  if (claimed !== canonicalJson(facts)) return { ok: false, reason: 'attestation covers different facts than the record states' };

  const pem = readPublicKey(att.key_id);
  if (!pem) return { ok: false, reason: `no public key for ${JSON.stringify(att.key_id)}` };

  let key;
  try {
    key = crypto.createPublicKey(pem);
  } catch {
    return { ok: false, reason: 'public key is not usable' };
  }
  let sig;
  try {
    sig = Buffer.from(att.signature, 'base64');
  } catch {
    return { ok: false, reason: 'signature is not base64' };
  }
  const data = Buffer.from(claimed, 'utf8');
  const good = key.asymmetricKeyType === 'ed25519'
    ? crypto.verify(null, data, key, sig)
    : false;
  return good ? { ok: true } : { ok: false, reason: 'signature does not verify' };
}

/** Sign, for the runtime that holds the key. Never call this from CI. */
function signAttestation(record, privateKeyPem, keyId) {
  const facts = signedFacts(record);
  const data = Buffer.from(canonicalJson(facts), 'utf8');
  const signature = crypto.sign(null, data, crypto.createPrivateKey(privateKeyPem)).toString('base64');
  return { alg: ALG, key_id: keyId, payload: facts, signature };
}

module.exports = { ALG, signedFacts, canonicalJson, verifyAttestation, signAttestation };
