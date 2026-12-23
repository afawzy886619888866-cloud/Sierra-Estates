/**
 * R17 — the guard can fail.
 *
 * `__tests__/rules-enforcement.test.ts` runs every guard on the tree, which
 * proves the guard is green today. It does not prove the guard would ever go
 * red: a check whose figure-finder was quietly deleted would keep passing that
 * test forever. This file is the red half, kept in CI so it cannot be lost.
 *
 * Each case writes a report into a fixture tree that looks like the repo to the
 * guard - `agents/run-agent.mjs` declaring where reports land, and the reports
 * themselves - then runs the guard against it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { check } from '../scripts/guards/r17-unsourced-figures.mjs';

const roots: string[] = [];

/** A repo-shaped fixture: one declared job, writing to agents/reports. */
function fixture(reports: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r17-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'agents', 'reports'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'agents', 'run-agent.mjs'),
    "export const JOBS = {\n  'data-core': {\n    audit: {\n      writes: 'agents/reports',\n    },\n  },\n};\n",
  );
  for (const [name, body] of Object.entries(reports)) {
    fs.writeFileSync(path.join(root, 'agents', 'reports', name), body);
  }
  return root;
}

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe('R17 fails on a figure with no source', () => {
  it('names the figure and the line it sits on', () => {
    const root = fixture({
      'brief-2026-12-23.md': [
        '# Inventory brief',
        '',
        '1,287 sale-at-rent rows came off the site overnight, and 280 were reclassified.',
        '',
      ].join('\n'),
    });
    const found = check(root);
    expect(found).toHaveLength(1);
    expect(found[0].file).toBe('agents/reports/brief-2026-12-23.md');
    expect(found[0].line).toBe(3);
    expect(found[0].why).toContain('1,287');
    expect(found[0].why).toContain('280');
  });

  it('fails on a money figure in prose with nothing behind it', () => {
    const root = fixture({
      'prices.md': '# Prices\n\nThe median in Mivida is now 8,296,000 EGP.\n',
    });
    const found = check(root);
    expect(found).toHaveLength(1);
    expect(found[0].why).toContain('8,296,000');
  });
});

describe('R17 passes when the figure carries its source', () => {
  it('accepts a table name beside the number', () => {
    const root = fixture({
      'audit.md': '# Outbound\n\nOutbound shows 11,027 failed sends in `whatsapp_queue`.\n',
    });
    expect(check(root)).toEqual([]);
  });

  it('accepts the honest answer instead of a number', () => {
    const root = fixture({
      'credit.md': '# Credit expiry\n\nThe expiry is not confirmed: the page did not load.\n',
    });
    expect(check(root)).toEqual([]);
  });
});

describe('R17 does not cry wolf on ordinary prose', () => {
  it('passes a year and a count of items in a list', () => {
    const root = fixture({
      'state.md': [
        '# Where the work stands',
        '',
        'In 2026 the book grew, and the three lanes below are the ones that need a check.',
        'Two of the 4 items in the list below are blocked.',
        '',
      ].join('\n'),
    });
    expect(check(root)).toEqual([]);
  });

  it('passes a machine table that carries one source line for the block', () => {
    const root = fixture({
      'catalogue.md': [
        '# Catalogue by source',
        '',
        'source: GET listings?select=id,sync_source&limit=1000',
        '',
        '| source | listings |',
        '|---|---|',
        '| Master Workbook | 12,276 |',
        '',
      ].join('\n'),
    });
    expect(check(root)).toEqual([]);
  });
});

describe('R17 cannot pass by scanning nothing', () => {
  it('fails when a declared report directory holds no report', () => {
    const root = fixture({});
    const found = check(root);
    expect(found).toHaveLength(1);
    expect(found[0].why).toContain('would pass without reading a report');
  });
});
