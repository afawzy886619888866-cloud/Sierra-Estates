/**
 * R13 — a pull request is gated by a check that can attach to it (RULES.md).
 *
 * The failure this exists for (2026-12-21): main had no branch protection and
 * no required status checks, so a pull request could sit there, or merge, with
 * no CI run attached to its head sha and nothing objected. A branch that reads
 * pending while nothing is running looks like patience; it is a hole.
 *
 * Two halves, and only one of them can live in this file. What is checked here
 * is the part the repository can prove on its own:
 *   1. ci.yml still triggers on `pull_request` with no path or branch filter, so
 *      every pull request can have a run on its head sha (a `paths-ignore` here
 *      is how a docs-only pull request ends up with no run at all);
 *   2. ci.yml declares the job name that becomes the required context;
 *   3. the live half, scripts/check-protection.mjs, is wired into a workflow
 *      that runs it with a token that can read protection. A live check nobody
 *      runs is a comment.
 *
 * The live half is not run here: it needs the API and admin rights. It fails
 * loudly when it cannot look, which is the part that keeps it honest.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r13-ci-check-attached';
export const title = 'a pull request can carry a CI run, and something requires it';

const CI = '.github/workflows/ci.yml';
const LIVE = 'scripts/check-protection.mjs';

/** The `on:` block of a workflow, up to the next top-level key. */
function onBlock(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^on:\s*$/.test(l));
  if (start === -1) return null;
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') break;
    out.push(lines[i]);
  }
  return out;
}

export function check() {
  const violations = [];
  const text = readText(CI);
  const block = onBlock(text);

  if (!block) {
    violations.push({ file: CI, line: 1, why: 'ci.yml has no `on:` block this guard can read' });
  } else {
    const idx = block.findIndex((l) => /^\s{2}pull_request:/.test(l));
    if (idx === -1) {
      violations.push({ file: CI, line: 1, why: 'ci.yml does not trigger on pull_request, so a pull request can have no run attached to its head sha' });
    } else {
      const filters = [];
      for (let i = idx + 1; i < block.length; i += 1) {
        if (/^\s{0,2}\S/.test(block[i]) && block[i].trim() !== '') break;
        if (/^\s+(paths|paths-ignore|branches|branches-ignore):/.test(block[i])) filters.push(block[i].trim());
      }
      if (filters.length > 0) {
        violations.push({
          file: CI,
          line: 1,
          why: `pull_request is filtered (${filters.join(', ')}): a pull request that matches no filter gets no run at all, which is the pending-while-nothing-runs hole`,
        });
      }
    }
  }

  if (!/^\s{2,4}name:\s*\S+/m.test(text)) {
    violations.push({ file: CI, line: 1, why: 'no job name in ci.yml, so there is no context to require' });
  }

  if (!trackedFiles().includes(LIVE)) {
    violations.push({ file: LIVE, line: 1, why: 'the live protection check is missing; nothing proves main requires the CI check' });
  }

  const wiring = trackedFiles().filter((f) => f.startsWith('.github/workflows/') && /check-protection\.mjs/.test(readText(f)));
  if (wiring.length === 0) {
    violations.push({ file: '.github/workflows', line: 1, why: 'no workflow runs scripts/check-protection.mjs, so the live half is never checked' });
  } else if (!wiring.some((f) => /secrets\.FLEET_GITHUB_TOKEN/.test(readText(f)))) {
    violations.push({ file: wiring[0], line: 1, why: 'the protection check runs without a token that can read protection, so it can only answer "could not check"' });
  }

  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
