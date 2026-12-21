/**
 * R14 — a CI job that can print a contact writes it to a file, not to the log.
 *
 * The failure this exists for (2026-12-21): this repository is public, and the
 * daily brief prints the owners we contacted and their phone numbers. Both
 * steps in brain-brief.yml were safe — one redirected stdout to a file, the
 * other ran with BRAIN_FIXTURE_PHONES=1 — but only because the person who wrote
 * them thought about it. The rule lived in a paragraph of ops/brain/README.md
 * and in that person's head, which is the state a rule is in just before it
 * stops being followed: the next section added to the brief would have printed
 * real names and numbers into a log anyone can read, and nothing would have
 * objected.
 *
 * What is checked: in every workflow file, a step whose command invokes a
 * report entrypoint — ops/brain/daily-brief.mjs, scripts/generate-daily-briefing.ts,
 * ops/owners/run.mjs, or the pnpm alias brain:brief — must either redirect
 * stdout to a file inside that step, or set BRAIN_FIXTURE_PHONES=1. The fixture
 * counts in the step's own `env:` or in the job's, because a job-level env
 * applies to every step of it. A comment that names an entrypoint is not an
 * invocation.
 *
 * The fixture is not a courtesy: it replaces every number and every name one
 * for one, so the logged brief and the delivered brief agree on every count.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r14-contact-in-ci';
export const title = 'a report entrypoint in CI writes to a file or runs the contact fixture';

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/** Entrypoints whose output can carry a real person. */
const ENTRYPOINTS = [
  'ops/brain/daily-brief.mjs',
  'scripts/generate-daily-briefing.ts',
  'ops/owners/run.mjs',
  'brain:brief',
];

/** `BRAIN_FIXTURE_PHONES: '1'` in env, or `BRAIN_FIXTURE_PHONES=1` in a command. */
const FIXTURE = /BRAIN_FIXTURE_PHONES\s*[:=]\s*['"]?1(?![\d.])/;

/** A stdout redirect: `>` or `>>` followed by a path. Not `2>&1`, not `2> err`. */
const STDOUT_TO_FILE = /(?<![\d&])>>?\s*[^\s|&;)]+/;

const indentOf = (line) => line.match(/^ */)[0].length;

/** Start lines of the steps in a workflow: `- name:`, `- uses:`, `- run:` … */
function stepStarts(lines) {
  const out = [];
  lines.forEach((line, i) => {
    if (/^\s*-\s+(name|uses|run|id):/.test(line)) out.push({ index: i, indent: indentOf(line) });
  });
  return out;
}

/** The step block containing line `i`, or null. */
function stepAt(lines, starts, i) {
  for (let s = starts.length - 1; s >= 0; s -= 1) {
    const { index, indent } = starts[s];
    if (index > i) continue;
    const next = starts.slice(s + 1).find((x) => x.indent === indent);
    const end = next ? next.index : lines.length;
    if (i >= index && i < end) return { start: index, end };
  }
  return null;
}

/** The job block containing line `i` (a key at two spaces). */
function jobAt(lines, i) {
  let start = 0;
  for (let l = i; l >= 0; l -= 1) {
    if (/^ {2}[\w-]+:\s*$/.test(lines[l])) {
      start = l;
      break;
    }
  }
  let end = lines.length;
  for (let l = start + 1; l < lines.length; l += 1) {
    if (/^ {2}[\w-]+:\s*$/.test(lines[l]) || /^\S/.test(lines[l])) {
      end = l;
      break;
    }
  }
  return { start, end };
}

export function check() {
  const violations = [];
  for (const file of trackedFiles().filter((f) => WORKFLOW.test(f))) {
    const lines = readText(file).split('\n');
    const starts = stepStarts(lines);
    lines.forEach((line, i) => {
      if (line.trim().startsWith('#')) return; // a comment is not a run
      const hit = ENTRYPOINTS.find((e) => line.includes(e));
      if (!hit) return;
      const step = stepAt(lines, starts, i);
      if (!step) {
        violations.push({
          file,
          line: i + 1,
          why: `${hit} is invoked outside a step this guard can read; a step is the unit that can carry a redirect or the fixture`,
        });
        return;
      }
      // The command, including its `\`-continued lines.
      let cmd = '';
      for (let l = i; l < step.end; l += 1) {
        cmd += `${lines[l]} `;
        if (!lines[l].trimEnd().endsWith('\\')) break;
      }
      const job = jobAt(lines, step.start);
      const withFixture =
        FIXTURE.test(lines.slice(step.start, step.end).join('\n')) ||
        FIXTURE.test(lines.slice(job.start, job.end).join('\n'));
      if (withFixture) return;
      if (STDOUT_TO_FILE.test(cmd)) return;
      violations.push({
        file,
        line: i + 1,
        why: `${hit} prints to the public log: this step neither redirects stdout to a file nor sets BRAIN_FIXTURE_PHONES=1, so a real contact would be published`,
      });
    });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
