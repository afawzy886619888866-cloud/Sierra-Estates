/**
 * The already-deployed check, tested where the failure it was written for can
 * actually happen: a successful deployment record plus a site that will not
 * answer.
 *
 * 2027-01-02. The gate used to skip on exactly that pair ("could not confirm,
 * skipping as before"), so a deploy that should have run quietly did not and
 * the run stayed green. The cases below fail if that inversion comes back.
 *
 *   node --test scripts/__tests__/already-deployed.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { decide, readServedCommit } from '../deploy/already-deployed.mjs';

const SHA = 'bfa6a0d5ae95a6e48f895e1feb188305c031185e';
const OTHER = '20fcea153043a3357744bf83bb561ec41ae874d8';

test('the decision itself: unreadable never means already deployed', () => {
  const cases = [
    // [description, input, expected decision]
    ['no answer from the site', { sha: SHA, servedCommit: '', servedError: 'connect ECONNREFUSED', recordSaysSuccess: true }, 'deploy'],
    ['a 503 from the site', { sha: SHA, servedCommit: '', servedError: 'HTTP 503', recordSaysSuccess: true }, 'deploy'],
    ['an artifact that carries no sha', { sha: SHA, servedCommit: '', servedError: 'the artifact does not carry a sha', recordSaysSuccess: true }, 'deploy'],
    ['a record but no successful status', { sha: SHA, servedCommit: SHA, recordSaysSuccess: false }, 'deploy'],
    ['no sha to compare against', { sha: '', servedCommit: SHA, recordSaysSuccess: true }, 'deploy'],
    ['the site serves a different commit', { sha: SHA, servedCommit: OTHER, recordSaysSuccess: true }, 'deploy'],
    ['the site serves this commit', { sha: SHA, servedCommit: SHA, recordSaysSuccess: true }, 'skip'],
  ];

  for (const [description, input, expected] of cases) {
    const verdict = decide(input);
    assert.equal(verdict.decision, expected, `${description} should ${expected}, got ${verdict.decision} (${verdict.reason})`);
  }
});

test('a successful record plus an unreachable site deploys, which is the case that was wrong', async () => {
  // 127.0.0.1:9 refuses connections: this is the "cannot read /api/version" the
  // gate used to turn into a skip.
  const { commit, error } = await readServedCommit('http://127.0.0.1:9/api/version', 2000);
  assert.equal(commit, '', 'an unreachable site must not report a commit');
  assert.notEqual(error, '', 'an unreachable site must report why');

  const verdict = decide({ sha: SHA, servedCommit: commit, servedError: error, recordSaysSuccess: true });
  assert.equal(verdict.decision, 'deploy');
  assert.match(verdict.reason, /^version-unreadable:/);
});

test('a successful record plus a site that serves the sha still skips', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ commit: SHA, builtAt: '1-1' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const { commit, error } = await readServedCommit(`http://127.0.0.1:${port}/api/version`, 2000);
    assert.equal(commit, SHA);
    assert.equal(error, '');

    const verdict = decide({ sha: SHA, servedCommit: commit, servedError: error, recordSaysSuccess: true });
    assert.equal(verdict.decision, 'skip');
    assert.equal(verdict.reason, 'already-deployed-and-serving');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('an artifact answering "unknown" is a failure to prove, not a match', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ commit: 'unknown', builtAt: 'unknown' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const { commit, error } = await readServedCommit(`http://127.0.0.1:${port}/api/version`, 2000);
    assert.equal(commit, '', 'unknown is not a commit');
    assert.match(error, /does not carry a sha/);
    const verdict = decide({ sha: 'unknown', servedCommit: commit, servedError: error, recordSaysSuccess: true });
    assert.equal(verdict.decision, 'deploy');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
