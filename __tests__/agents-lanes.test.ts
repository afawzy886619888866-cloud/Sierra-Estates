/**
 * The lanes: four workers, one repo, no two of them on the same file.
 *
 * These tests pin the rules in OWNERS.md, so the enforcement in
 * .github/workflows/lane-guard.yml cannot quietly stop enforcing them.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, it, expect } from 'vitest';

import { checkLane, parseDeclaration, stripFencedCode, isDependencyBot, LANES } from '../agents/check-lane.mjs';

const ROOT = path.resolve(__dirname, '..');
const FLEET = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));
const LANE_FILE = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'lanes.json'), 'utf8'));

const check = (body: string, files: string[], author?: string) =>
  checkLane({ files, body, fleet: FLEET, lanes: LANE_FILE, author });

const SITE_FILE = 'apps/sierra-estates-realty/components/site/Hero.tsx';
const ADMIN_FILE = 'apps/sierra-estates-realty/app/(en)/admin/page.tsx';
const SHARED_FILE = 'docs/notes.md';

describe('reading the declaration', () => {
  it('reads a plain line, a bulleted line and a bolded line', () => {
    expect(parseDeclaration('Lane: fleet\nOwner: site-frontend').lane).toBe('fleet');
    expect(parseDeclaration('- **Lane:** fleet').lane).toBe('fleet');
    expect(parseDeclaration('**Owner**: site-frontend').owner).toBe('site-frontend');
  });

  it('reads nothing out of a body that says nothing', () => {
    expect(parseDeclaration('Just a description.').lane).toBeNull();
  });
});

describe('the lanes exist', () => {
  it('is fleet, copilot, anti-gravity, dependencies and guards, and nothing else', () => {
    // dependencies joined on 2026-12-21: a dependency bot cannot write a pull
    // request body, so requiring one kept every bump permanently red.
    // guards joined on 2027-01-02: the rule guards and the register were
    // nobody's lane, so a guard-only pull request could not state a true lane
    // and the only line that passed was borrowing copilot's name - green and
    // false. A lane that exists beats an exception that quietly widens.
    expect(LANES).toEqual(['fleet', 'copilot', 'anti-gravity', 'dependencies', 'guards']);
    expect(LANE_FILE.lanes.map((lane: { id: string }) => lane.id)).toEqual(LANES);
  });
});

describe('the guards lane', () => {
  it('passes on the guard scripts and the register files', () => {
    const result = check('Lane: guards', [
      'scripts/guards/r58-harvester-writes-outside-public.mjs',
      'docs/MISTAKES.md',
      'docs/RULES.md',
      'docs/RULES-ENFORCEMENT.md',
    ]);
    expect(result.problems).toEqual([]);
    expect(result.lane).toBe('guards');
  });

  it('fails the moment it touches a domain path', () => {
    const result = check('Lane: guards', ['scripts/guards/run-all.mjs', SITE_FILE]);
    expect(result.problems.join(' ')).toMatch(/is a domain path owned by site-frontend/);
  });
});

describe('a fleet pull request', () => {
  it('passes when the files sit inside the agent it names', () => {
    const result = check('Lane: fleet\nOwner: site-frontend', [SITE_FILE, SHARED_FILE]);
    expect(result.problems).toEqual([]);
    expect(result.touched).toEqual([{ file: SITE_FILE, agent: 'site-frontend' }]);
  });

  it('fails when it names one agent and edits another agent file', () => {
    const result = check('Lane: fleet\nOwner: site-frontend', [SITE_FILE, ADMIN_FILE]);
    expect(result.problems.join(' ')).toMatch(/belongs to admin-console, not to site-frontend/);
  });

  it('fails without an Owner line', () => {
    expect(check('Lane: fleet', [SITE_FILE]).problems.join(' ')).toMatch(/must say "Owner/);
  });

  it('fails when the Owner is not one of the seven', () => {
    expect(check('Lane: fleet\nOwner: nobody', [SITE_FILE]).problems.join(' ')).toMatch(/not one of the seven/);
  });
});

describe('a change that cannot be split', () => {
  it('allows a second owner only when the pull request names it and says why', () => {
    const bare = check('Lane: fleet\nOwner: data-core', ['agents/fleet.json', 'workflows/lib/fleet-dispatch.js']);
    expect(bare.problems.join(' ')).toMatch(/belongs to automation/);

    const declared = check(
      'Lane: fleet\nOwner: data-core\nCross-lane: automation (the task registry must stay in lockstep with the workflow allowlist)',
      ['agents/fleet.json', 'workflows/lib/fleet-dispatch.js'],
    );
    expect(declared.problems).toEqual([]);
  });

  it('names the lane a file is in when a fleet change crosses into another owner', () => {
    const result = check('Lane: fleet\nOwner: data-core', ['agents/fleet.json', ADMIN_FILE]);
    const message = result.problems.join(' ');
    expect(message).toMatch(/belongs to admin-console, not to data-core/);
    expect(message).toMatch(/is in the fleet lane/);
    expect(message).toContain('Cross-lane: admin-console');
  });

  it('still refuses a third owner that nobody named', () => {
    const result = check(
      'Lane: fleet\nOwner: data-core\nCross-lane: automation (lockstep)',
      ['agents/fleet.json', 'workflows/lib/fleet-dispatch.js', ADMIN_FILE],
    );
    expect(result.problems.join(' ')).toMatch(/belongs to admin-console/);
  });
});

describe('the review and anti-gravity lanes', () => {
  it('copilot fails the moment it touches a domain path', () => {
    const result = check('Lane: copilot', [SITE_FILE]);
    expect(result.problems.join(' ')).toMatch(/owned by site-frontend; the copilot lane does not write there/);
  });

  it('copilot passes on tests and docs', () => {
    expect(check('Lane: copilot', ['__tests__/x.test.ts', SHARED_FILE]).problems).toEqual([]);
  });

  it('anti-gravity must name its one order', () => {
    expect(check('Lane: anti-gravity', ['docs/notes.md']).problems.join(' ')).toMatch(/must name its one order/);
  });

  it('anti-gravity may work inside a domain only by naming that domain', () => {
    const bare = check('Lane: anti-gravity\nOrder: the five false-success jobs', ['workflows/07-daily-digest/digest.js']);
    expect(bare.problems.join(' ')).toMatch(/must say "Owner/);

    const delegated = check(
      'Lane: anti-gravity\nOrder: the five false-success jobs\nOwner: automation',
      ['workflows/07-daily-digest/digest.js'],
    );
    expect(delegated.problems).toEqual([]);
    expect(delegated.touched).toEqual([{ file: 'workflows/07-daily-digest/digest.js', agent: 'automation' }]);
  });

  it('anti-gravity crosses into a second owner path only by naming it and saying why', () => {
    // 2026-12-31 (owner ruling): a crossing is allowed when it is declared. What
    // is not allowed is an undeclared one, and the failure has to say which file
    // took the pull request out of lane and which lane that file is in - a guard
    // that only says "cross-lane required" teaches nobody anything.
    const bare = check(
      'Lane: anti-gravity\nOrder: the five false-success jobs\nOwner: automation',
      ['workflows/07-daily-digest/digest.js', ADMIN_FILE],
    );
    const message = bare.problems.join(' ');
    expect(message).toMatch(/belongs to admin-console, not to automation/);
    expect(message).toMatch(/is in the fleet lane/);
    expect(message).toContain('Cross-lane: admin-console');

    const declared = check(
      'Lane: anti-gravity\nOrder: the five false-success jobs\nOwner: automation\nCross-lane: admin-console (the admin token chain is read by the digest)',
      ['workflows/07-daily-digest/digest.js', ADMIN_FILE],
    );
    expect(declared.problems).toEqual([]);
  });
});

describe('a pull request with no lane', () => {
  it('fails, even when it touches no domain path', () => {
    const result = check('A change with no lane line.', [SHARED_FILE]);
    expect(result.problems.join(' ')).toMatch(/no "Lane:" line/);
  });

  it('fails on a lane that does not exist', () => {
    expect(check('Lane: mine', [SHARED_FILE]).problems.join(' ')).toMatch(/is not a lane/);
  });
});

describe('the workflow that runs it', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'lane-guard.yml'), 'utf8');

  it('runs on every pull request and runs the checker', () => {
    expect(workflow).toContain('pull_request:');
    expect(workflow).toContain('node /tmp/base/agents/check-lane.mjs');
  });

  it("runs the base branch's copy of the rule, never the pull request's own", () => {
    // 2026-12-21: the merge ref's copy was what ran, so a pull request could
    // carry a weakened version of the rule it is checked against - and in
    // practice the check kept enforcing a rule main had already changed,
    // because a merge ref pins the script it was computed with.
    // The base BRANCH, not base.sha: base.sha is frozen at the merge ref's
    // computation, so an old pull request would run an old rule - which is
    // exactly what happened to two dependency pull requests on 2026-12-21.
    expect(workflow).toContain('github.event.pull_request.base.ref');
    expect(workflow).not.toContain('github.event.pull_request.base.sha');
    expect(workflow).toContain('git show "$BASE:$f"');
    expect(workflow).toContain('for f in agents/check-lane.mjs agents/fleet.json agents/lanes.json');
    expect(workflow).not.toContain('node agents/check-lane.mjs');
  });

  it('needs no write permission and no secret', () => {
    expect(workflow).toContain('contents: read');
    expect(workflow).not.toContain('secrets.');
  });
});


describe('the dependency lane', () => {
  // Added 2026-12-21. Twelve dependabot pull requests were red on the lane
  // check alone: the guard required a "Lane:" line, and nobody writes a bot's
  // body. The rule exists so two workers do not start the same file, and a bot
  // bumping one package is not a worker competing for a lane.
  const LOCK = 'package.json';
  const MANIFEST = 'pnpm-lock.yaml';

  it('recognises the dependency bot and nobody else', () => {
    expect(isDependencyBot('dependabot[bot]')).toBe(true);
    expect(isDependencyBot('renovate[bot]')).toBe(true);
    expect(isDependencyBot('afawzy886619888866-cloud')).toBe(false);
    expect(isDependencyBot('')).toBe(false);
    expect(isDependencyBot(null)).toBe(false);
  });

  it('passes a dependency bump whose body says nothing, and names its lane', () => {
    const result = check('', [LOCK, MANIFEST], 'dependabot[bot]');
    expect(result.problems).toEqual([]);
    expect(result.lane).toBe('dependencies');
    expect(result.owner).toBe('bot');
  });

  it('is not a hole: the same empty body from a person still fails', () => {
    const result = check('', [LOCK, MANIFEST], 'afawzy886619888866-cloud');
    expect(result.problems.join(' ')).toContain('no "Lane:" line');
    expect(result.lane).toBeNull();
  });

  it('lists the dependency lane among the lanes', () => {
    expect(LANES).toContain('dependencies');
    expect(LANE_FILE.lanes.map((lane: { id: string }) => lane.id)).toContain('dependencies');
  });
});


describe('a fenced example does not declare a lane', () => {
  // 2026-12-21: the guard read the first Lane: line anywhere in the body,
  // including inside a fenced code block, so anyone could pass the lane check
  // by pasting an example - which is how a documentation pull request went
  // green without declaring anything.
  const FILE = 'docs/notes.md';

  it('ignores a Lane: line inside a fence', () => {
    const body = ['Some prose about the change.', '', '```', 'Lane: fleet', 'Owner: data-core', '```'].join('\n');
    const result = check(body, [FILE]);
    expect(result.lane).toBeNull();
    expect(result.problems.join(' ')).toContain('no "Lane:" line');
  });

  it('still reads a declaration in the prose above the fence', () => {
    const body = ['Lane: copilot', '', '```', 'Lane: fleet', '```'].join('\n');
    const result = check(body, [FILE]);
    expect(result.lane).toBe('copilot');
  });

  it('strips fences without touching the rest of the body', () => {
    const text = stripFencedCode('before\n```\nhidden\n```\nafter');
    expect(text).toContain('before');
    expect(text).toContain('after');
    expect(text).not.toContain('hidden');
  });

  it('leaves a body with no fence alone', () => {
    expect(stripFencedCode('Lane: fleet')).toBe('Lane: fleet');
  });
});
