'use strict';

/**
 * SIERRA ESTATES — THE /api/pair/status CONTRACT, IN ONE PLACE
 * ─────────────────────────────────────────────────────────────────────────────
 * The mobile pairing portal (/pair), the admin QR strip and the gateway's own
 * dashboard all read this payload, so its shape is a contract: a line is
 * `{ id, status, hasQr }` and the status word is one of the values below.
 * Pulling it out of worker.js means the contract can be tested without booting
 * the gateway or launching an engine.
 *
 * status words
 *   ready      the line is connected and can send
 *   await_qr   a QR is showing, waiting for a scan
 *   starting   the line is coming up (also the answer for an unknown line)
 *   anything else is the session's own state, lower-cased: initializing,
 *   authenticating, disconnected, signed_out, error, restarting
 */

const STATUS_WORDS = {
  READY: 'ready',
  AWAITING_QR: 'await_qr',
};

function statusWord(session) {
  if (!session) return 'starting';
  const raw = String(session.status || 'starting');
  if (STATUS_WORDS[raw]) return STATUS_WORDS[raw];
  return raw.toLowerCase();
}

/**
 * @param {string[]} sessionIds  configured lines, in display order
 * @param {Map<string, object>|Record<string, object>} sessions
 */
function buildPairStatusPayload(sessionIds, sessions) {
  const get = (id) => (sessions && typeof sessions.get === 'function' ? sessions.get(id) : sessions && sessions[id]);
  const ids = Array.isArray(sessionIds) ? sessionIds : [];
  return {
    ok: true,
    lines: ids.map((id) => {
      const session = get(id);
      return {
        id,
        status: statusWord(session),
        hasQr: Boolean(session && session.qrDataUrl),
      };
    }),
  };
}

module.exports = { buildPairStatusPayload, statusWord };
