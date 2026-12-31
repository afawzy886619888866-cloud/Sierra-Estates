/**
 * R56 — session material is never tracked (RULES.md).
 *
 * A WhatsApp Web pairing QR is a live credential for the linked phone: whoever
 * scans it is that number. Two pairing screenshots were committed under
 * apps/agents/whatsapp-multi-session/logs/ and stayed in a public repository
 * until 31 Dec, when #1784 removed them and ignored the directory. The ignore
 * rules are the fix; this guard is what makes them hold for a file that was
 * force-added, or for a new session directory nobody remembered to ignore.
 *
 * It reads the tracked tree, not the ignore file: a path that is ignored but
 * already tracked is exactly the case that stays broken.
 */
import { trackedFiles } from './lib.mjs';

export const id = 'r56';
export const title = 'no pairing QR, session directory or runtime log is tracked';

const SESSION_MATERIAL = [
  {
    re: /(^|\/)qr(_[^/]*)?\.(png|jpe?g|webp)$/i,
    why: 'a QR image in the tree: a pairing code is a live credential for a phone, not a screenshot',
  },
  {
    re: /(^|\/)whatsapp_qr[^/]*\.(png|jpe?g|webp)$/i,
    why: 'a WhatsApp pairing QR was committed by name',
  },
  {
    re: /(^|\/)whatsapp-auth\//i,
    why: 'a WhatsApp auth directory holds the session keys themselves',
  },
  {
    re: /(^|\/)logs\/[^/]+\.(png|jpe?g|webp|log)$/i,
    why: 'runtime output under a logs/ directory: session screenshots and logs belong to the machine that produced them',
  },
  { re: /\.log$/i, why: 'a runtime log is not source' },
];

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    for (const rule of SESSION_MATERIAL) {
      if (rule.re.test(file)) violations.push({ file, line: 1, why: rule.why });
    }
  }
  return violations;
}
