/**
 * The lane declaration a programmatic pull request body must carry.
 *
 * The lane guard is right to demand a `Lane:` line, and three pull requests in
 * one night were red because a script opened them with a body that had none.
 * The fix belongs in the generator, so these tests pin the generator's rules:
 * no domain path is the sync lane, one owner is that owner's fleet lane, and two
 * owners is a disagreement a person settles - never papered over with Cross-lane.
 */

import { describe, it, expect } from 'vitest';

import { laneDeclaration, ownerOf } from '../scripts/lane-declaration.mjs';

describe('ownerOf', () => {
  it('finds the agent whose path contains the file', () => {
    expect(ownerOf('workflows/08-units-sync/sync.js')).toBe('automation');
    expect(ownerOf('apps/sierra-estates-realty/app/(en)/admin/page.tsx')).toBe('admin-console');
  });

  it('returns null for a file no agent claims', () => {
    expect(ownerOf('.claude/skills/savyre-task-input/SKILL.md')).toBeNull();
    expect(ownerOf('sierra_master.py')).toBeNull();
  });
});

describe('laneDeclaration', () => {
  it('declares the sync lane when no domain path is touched', () => {
    const { text, owners } = laneDeclaration(['.claude/skills/a/SKILL.md', 'README.md']);
    expect(owners).toEqual([]);
    expect(text).toContain('Lane: anti-gravity');
    expect(text).toContain('Owner: automation');
    expect(text).toContain('Order: ');
  });

  it('declares the one owner of a single-owner branch', () => {
    const { text } = laneDeclaration(['workflows/09-owner-outreach/outreach.js']);
    expect(text).toBe('Lane: fleet\nOwner: automation\n');
  });

  it('refuses to bless a branch that spans two owners', () => {
    const { text, owners, warning } = laneDeclaration([
      'workflows/09-owner-outreach/outreach.js',
      'apps/sierra-estates-realty/components/site/Hero.tsx',
    ]);
    // Order follows the files given, so compare as a set: the point is that both
    // owners are reported and that no Cross-lane is invented to bless the branch.
    expect([...owners].sort()).toEqual(['automation', 'site-frontend']);
    expect(text).not.toContain('Cross-lane');
    expect(warning).toContain('one branch, one owner');
  });
});
