/**
 * R6 — a run that did nothing must not report success, and a deploy ships a
 * commit that is green and still on main (RULES.md).
 *
 * The failures, both in .github/workflows/deploy-cloudflare.yml: on 2026-12-18
 * the gate skipped unless the run that triggered it was green on the
 * triggering sha, so four runs in a row read green while a merged feature sat
 * undeployed; on 2026-12-20 a skipped deploy reported success.
 *
 * The gate's policy changed again on 2026-12-21 (main, commits e1a85c53 ..
 * 5d7d3810): an automatic deploy ships the commit ci.yml just finished on, and
 * refuses when that commit has left main. That is a deliberate decision, not
 * the old bug — the old bug was deciding on a run instead of on the commit.
 * So this guard asserts the properties that make the gate honest rather than
 * one implementation of them:
 *   1. every skip also writes proceed=false;
 *   2. the gate reads main's head from the API;
 *   3. the sha it ships is compared against main's head, and a sha that has
 *      left main is skipped;
 *   4. a CI result that is not success for that sha is skipped;
 *   5. the deploy job runs only when the gate said proceed=true;
 *   6. a commit older than the one production already runs is refused, so an
 *      out-of-order deploy cannot revert a live fix (2026-12-23).
 * What must never come back: a skip that reads green, and a deploy that ships
 * a commit nobody tested.
 */
import { main, readText, isEntrypoint } from './lib.mjs';

export const id = 'r06-green-skip';
export const title = 'no green skip, and a deploy ships a green commit still on main';

const FILE = '.github/workflows/deploy-cloudflare.yml';

export function check() {
  const text = readText(FILE);
  const lines = text.split('\n');
  const violations = [];

  // 1. Every skip decision also says proceed=false.
  lines.forEach((line, i) => {
    if (!/echo\s+"skip_reason=/.test(line)) return;
    const window = lines.slice(Math.max(0, i - 4), i + 2).join('\n');
    if (!/echo\s+"proceed=false"/.test(window)) {
      violations.push({ file: FILE, line: i + 1, why: 'a skip_reason is written without proceed=false — the run would read green' });
    }
  });

  // 2. Main's head comes from the API, so the gate can say what ships.
  if (!/commits\/main/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the gate does not read main\'s head; it cannot know which commit ships' });
  }

  // 3. The shipped sha is compared against main's head, and a stale one skips.
  if (!/compare\/\$\{[A-Z_]+\}\.\.\.\$\{[A-Z_]+\}/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the gate does not compare the sha it ships against main\'s head — a commit that has left main could ship' });
  }
  if (!/skip_reason=stale-sha/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'nothing skips a sha that is no longer on main' });
  }

  // 4. A CI result that is not success blocks the deploy.
  if (!/"\$\{RESULT\}"\s*!=\s*"success"/.test(text) || !/skip_reason=ci-not-green/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the gate does not refuse a commit whose CI is not green' });
  }

  // 5. The deploy job runs only when the gate said so.
  if (!/needs\.gate\.outputs\.proceed\s*==\s*'true'/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the deploy job does not require the gate\'s proceed output' });
  }

  // 6. Production never moves backwards (2026-12-23). Two merges minutes apart
  //    can finish CI in either order, so the older commit can deploy last and
  //    silently revert the newer one. The gate must refuse a commit that is not
  //    ahead of what production already runs, and say so as newer-deployed,
  //    which the outcome job reports as a correct no-op rather than a failure.
  if (!/skip_reason=newer-deployed/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'nothing refuses a commit older than the one production already runs, so an out-of-order deploy could revert a live fix' });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
