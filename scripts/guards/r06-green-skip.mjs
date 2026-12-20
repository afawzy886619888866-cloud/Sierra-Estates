/**
 * R6 — a run that did nothing must not report success, and a deploy gate must
 * decide on the commit that ships (RULES.md).
 *
 * Two failures, both on 2026-12-18 and 2026-12-20 in the same file: the gate
 * skipped when the CI run that triggered it was not main's head, so four runs
 * in a row read green while a merged feature sat undeployed; and a skipped
 * deploy reported success. These assertions are narrow on purpose: they name
 * the three properties that make the gate honest.
 */
import { main, readText, isEntrypoint } from './lib.mjs';

export const id = 'r06-green-skip';
export const title = 'no green skip, and the deploy gate decides on main\'s head';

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

  // 2. What ships is main's head, read from the API.
  if (!/commits\/main/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the gate does not read main\'s head; it cannot know which commit ships' });
  }

  // 3. The gate must not be gated on the run that triggered it.
  if (/workflow_run\.head_sha/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the gate compares against the triggering run\'s sha instead of main\'s head' });
  }

  // 4. The deploy job runs only when the gate said so.
  if (!/needs\.gate\.outputs\.proceed\s*==\s*'true'/.test(text)) {
    violations.push({ file: FILE, line: 1, why: 'the deploy job does not require the gate\'s proceed output' });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
