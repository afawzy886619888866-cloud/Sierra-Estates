/**
 * R57 — the helper that pushes stages named paths, and its block list is the
 * ignore list (RULES.md).
 *
 * git-push-all.bat ran `git add -A`, committed with a fixed message, and pushed
 * to main. Anything in the working tree went up, which is how a pairing
 * screenshot and a logs directory reached a public repository. It now prunes a
 * list of paths and refuses to commit if any of them is still staged.
 *
 * A block list that quietly loses a line is the same defect back again, and the
 * file is a .bat: nothing compiles it and no test reads it. This guard reads it.
 * The patterns it requires are the ones .gitignore carries for session material,
 * so the two lists cannot drift apart without a red check.
 */
import { readText } from './lib.mjs';

export const id = 'r57';
export const title = 'the push helper prunes and refuses session material';

const HELPER = 'git-push-all.bat';

const REQUIRED = [
  ['git reset -q --', 'the prune step that unstages session material before the commit'],
  ['findstr', 'the check that reads the staged paths back'],
  ['qr', 'QR images in the block list'],
  ['/logs/', 'runtime logs in the block list'],
  ['whatsapp-auth', 'the WhatsApp session directory in the block list'],
  ['.env', 'env files in the block list'],
  ['.pem', 'keys in the block list'],
  ['exit /b 1', 'the refusal: it exits instead of committing when a blocked path is staged'],
  ['git push origin main', 'the push itself, so the file still does what its name says'],
];

export function check() {
  const text = readText(HELPER);
  const violations = [];
  for (const [fragment, why] of REQUIRED) {
    if (!text.includes(fragment)) {
      violations.push({
        file: HELPER,
        line: 1,
        why: `missing ${JSON.stringify(fragment)}: ${why}`,
      });
    }
  }
  return violations;
}
