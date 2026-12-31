/**
 * R30 — a deploy is proven by the served commit, read from the served bytes
 * (RULES.md).
 *
 * The failure (2026-12-22, 15:15): the deploy reported gate=success
 * deploy=success and shipped 0ff8b31f while main's head was d2bdb18. It shipped
 * a commit older than the one it set out to ship and called it a pass. The
 * read-back that existed warned and exited 0 on every path where it could not
 * read the tag, so on the one day it mattered it could not fail.
 *
 * The rule has three parts, and this guard holds all three:
 *
 *   1. the artifact names the commit it was built from, so the served bytes can
 *      be asked (app/(en)/api/version/route.ts, fed by NEXT_PUBLIC_BUILD_SHA at
 *      build time);
 *   2. the deploy asks the served bytes and fails on a mismatch
 *      (scripts/verify-served-commit.mjs in the deploy workflow);
 *   3. no verification step in the deploy may pass on a path where it could not
 *      verify. A warning followed by exit 0 inside a step whose name says
 *      verify is the exact shape that failed here, and it is refused.
 */
import { isEntrypoint, main, readText, trackedFiles } from './lib.mjs';

export const id = 'r30-deploy-proves-served-commit';
export const title = 'a deploy is proven by the served commit, not by its own report';

const WORKFLOW = '.github/workflows/deploy-cloudflare.yml';
const ROUTE = 'apps/sierra-estates-realty/app/(en)/api/version/route.ts';
const SCRIPT = 'scripts/verify-served-commit.mjs';
const VERIFY_STEP = /name:\s*(?:Verify|Prove|Read-back)/i;

export function check() {
  const violations = [];
  const files = new Set(trackedFiles());

  for (const [file, why] of [
    [ROUTE, 'the served bytes do not name the commit they were built from, so nothing can ask what is serving'],
    [SCRIPT, 'the comparison between the requested commit and the served one does not exist'],
  ]) {
    if (!files.has(file)) violations.push({ file, line: 1, why });
  }
  if (violations.length) return violations;

  const route = readText(ROUTE);
  if (!/process\.env\.NEXT_PUBLIC_BUILD_SHA/.test(route)) {
    violations.push({ file: ROUTE, line: 1, why: 'the version route does not read the build sha, so it cannot answer with the commit it was built from' });
  }
  if (/commit:\s*['"][0-9a-f]{7,40}['"]/.test(route)) {
    violations.push({ file: ROUTE, line: 1, why: 'the version route answers with a written-down sha instead of the one it was built from' });
  }

  const workflow = readText(WORKFLOW);
  if (!workflow.includes('scripts/verify-served-commit.mjs')) {
    violations.push({ file: WORKFLOW, line: 1, why: 'the deploy never runs the served-commit check, so a green deploy still proves nothing' });
  }
  if (!/NEXT_PUBLIC_BUILD_SHA:/.test(workflow)) {
    violations.push({ file: WORKFLOW, line: 1, why: 'the build step does not set the commit it is building, so the artifact cannot name it' });
  }

  for (const step of steps(workflow)) {
    const nameIndex = step.lines.findIndex((l) => VERIFY_STEP.test(l));
    if (nameIndex === -1) continue;
    const body = step.lines.join('\n');
    if (/continue-on-error:\s*true/.test(body)) {
      violations.push({ file: WORKFLOW, line: step.start + 1, why: 'a verification step is allowed to fail without failing the run' });
    }
    for (let i = 0; i < step.lines.length; i += 1) {
      if (!/::warning::/.test(step.lines[i])) continue;
      for (let j = i + 1; j < Math.min(i + 8, step.lines.length); j += 1) {
        if (/^\s*exit 0\s*$/.test(step.lines[j])) {
          violations.push({
            file: WORKFLOW,
            line: step.start + j + 1,
            why: 'a verification step warns and then exits 0, so it passes on the path where it could not verify',
          });
          break;
        }
      }
    }
  }
  return violations;
}

/** Split the workflow into steps by the `- name:` boundary. */
function steps(text) {
  const lines = text.split('\n');
  const out = [];
  let current = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^ {6}- (?:name:|uses:)/.test(lines[i])) {
      if (current) out.push(current);
      current = { start: i, lines: [lines[i]] };
    } else if (current) {
      current.lines.push(lines[i]);
    }
  }
  if (current) out.push(current);
  return out;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
