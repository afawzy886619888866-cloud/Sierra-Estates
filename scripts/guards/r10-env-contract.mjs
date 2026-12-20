/**
 * R10 — every name the code reads is declared, and no value is ever written
 * down (RULES.md).
 *
 * The failures: the Jira pair (workflows read JIRA_BASE_URL / JIRA_USER_EMAIL,
 * the env file declared JIRA_HOST / JIRA_EMAIL) and, before that, scheduled
 * jobs reading a Supabase URL the repo no longer named. A setting with two
 * spellings is a setting that goes missing.
 *
 * What this can and cannot see: it reads the repo. It cannot read the GitHub
 * secret store, so it proves the names agree with each other, not that a value
 * exists. `scripts/check-secrets-presence.mjs` is the operator-side check that
 * lists what the store is missing. Neither ever prints a value.
 */
import { main, matches, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r10-env-contract';
export const title = 'every name the code reads is declared in the env contract';

const CONTRACT = '.github/env-contract.json';
const SECRETISH = /(SECRET|TOKEN|PASSWORD|PASSCODE|CREDENTIAL|PRIVATE_KEY|API_KEY|_KEY$)/;
const isPublicName = (n) => n.startsWith('NEXT_PUBLIC_') || n.startsWith('VITE_');
const IGNORED = new Set(['X', 'outputs']);

export function check() {
  const violations = [];
  const contract = JSON.parse(readText(CONTRACT));
  const secretNames = new Set(contract.secrets.map((s) => s.name));
  const variableNames = new Set(contract.variables.map((v) => v.name));

  // A contract entry carries a name, a kind, where it lives and why. Never a value.
  for (const entry of [...contract.secrets, ...contract.variables]) {
    for (const key of Object.keys(entry)) {
      if (!['name', 'kind', 'where', 'note'].includes(key)) {
        violations.push({ file: CONTRACT, line: 1, why: `${entry.name} carries a field "${key}" — the contract holds names only` });
      }
    }
  }

  const referenced = new Set();

  // 1 + 2: what the workflows read.
  for (const file of trackedFiles().filter((f) => f.startsWith('.github/workflows/'))) {
    const text = readText(file);
    for (const m of matches(text, /secrets\.([A-Za-z0-9_]+)/g)) {
      const name = m.groups[1];
      if (IGNORED.has(name)) continue;
      referenced.add(name);
      if (!secretNames.has(name)) {
        violations.push({ file, line: 1, why: `workflow reads secret ${name}, which ${CONTRACT} does not declare` });
      }
    }
    for (const m of matches(text, /vars\.([A-Za-z0-9_]+)/g)) {
      const name = m.groups[1];
      if (IGNORED.has(name)) continue;
      referenced.add(name);
      if (!variableNames.has(name)) {
        violations.push({ file, line: 1, why: `workflow reads variable ${name}, which ${CONTRACT} does not declare` });
      }
    }
  }

  // 3: what the code reads, for the names that are credentials.
  for (const file of trackedFiles()) {
    if (!/\.(ts|tsx|js|mjs|cjs|mts|py)$/.test(file)) continue;
    if (/(^|\/)(node_modules|\.next)\//.test(file)) continue;
    const text = readText(file);
    for (const re of [/process\.env\.([A-Z0-9_]+)/g, /process\.env\[['"]([A-Z0-9_]+)['"]\]/g, /import\.meta\.env\.([A-Z0-9_]+)/g]) {
      for (const m of matches(text, re)) {
        const name = m.groups[1];
        referenced.add(name);
        if (!SECRETISH.test(name) || isPublicName(name)) continue;
        if (!secretNames.has(name)) {
          violations.push({ file, line: 1, why: `code reads ${name}, which ${CONTRACT} does not declare` });
        }
      }
    }
  }

  // 4: a declared name nothing reads is a stale name.
  for (const entry of [...contract.secrets, ...contract.variables]) {
    if (!referenced.has(entry.name)) {
      violations.push({ file: CONTRACT, line: 1, why: `${entry.name} is declared but nothing in the repo reads it` });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
