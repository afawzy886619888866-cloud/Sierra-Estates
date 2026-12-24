import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../../');

function readRel(rel) {
  return fs.readFileSync(path.join(repoRoot, rel), 'utf8');
}

const PROMPT = 'savyre-extension/prompts/stages/s01-task-definition.md';
const TASK_INPUT = 'savyre-extension/chat-runtime-src/skills/savyre-task-input/SKILL.md';
const COMPOSER = 'savyre-extension/chat-runtime-src/skills/savyre-response-composer/SKILL.md';
const GUARD = 'savyre-extension/chat-runtime-src/hooks/savyre-guard.mjs';

/** The string value line of a top-level `const NAME =` in the guard source. */
function guardConst(name) {
  const lines = readRel(GUARD).split('\n');
  const at = lines.findIndex((l) => l.startsWith(`const ${name} =`));
  assert.ok(at >= 0, `${GUARD} must define ${name}`);
  return lines[at + 1];
}

/** The guard's open-ask capture instruction. */
function guardOpenAskLine() {
  const line = readRel(GUARD)
    .split('\n')
    .find((l) => l.includes('THIS TURN (open/exploratory ask)'));
  assert.ok(line, `${GUARD} must keep the open-ask instruction`);
  return line;
}

const PAUSE_RULE =
  /needsDiscuss`?\s*(:\s*)?`?true`?[^\n]{0,200}disagree[^\n]{0,200}partly in place[^\n]{0,120}unclear[^\n]{0,120}reclassif/i;
const NO_HEADINGS = /no (markdown )?headings/i;
const NO_LABELS = /field labels|"Type:"|`Type:`/i;

test('PC-001: Stage 1 docs require a natural opinion even when needsDiscuss is false', () => {
  for (const rel of [PROMPT, TASK_INPUT, COMPOSER]) {
    const text = readRel(rel);
    assert.match(text, /opinion/i, `${rel} must ask for an opinion on suggestions`);
    assert.match(
      text,
      /needsDiscuss\s*(is\s*)?false|including when needsDiscuss is false/i,
      `${rel} must require judgment even when needsDiscuss is false`
    );
    assert.match(text, /push back/i, `${rel} must require pushing back when a suggestion is wrong`);
    assert.match(
      text,
      /do not force[^.\n]{0,40}(agree|disagree)/i,
      `${rel} must not force agree/disagree wording`
    );
  }
});

test('PC-002: Stage 1 docs rewrite stage_input.json only when the ask changes (full enhanced ask)', () => {
  for (const rel of [PROMPT, TASK_INPUT]) {
    const text = readRel(rel);
    assert.match(text, /stage_input\.json/i, `${rel} must mention stage_input.json`);
    assert.match(
      text,
      /only when[^.\n]{0,80}(ask|understanding) changes|when the agreed (ask|understanding) changes/i,
      `${rel} must rewrite only when the ask changes`
    );
    assert.match(
      text,
      /complete enhanced ask|full enhanced (ask|understanding)/i,
      `${rel} must keep the full enhanced ask`
    );
  }
});

/** The Stage 1 prompt's code-check rule: from its heading to the discuss rules. */
function promptCodeCheck() {
  const text = readRel(PROMPT);
  const start = text.indexOf('**Code check');
  const end = text.indexOf('**Discuss only when needed', start);
  assert.ok(start >= 0 && end > start, `${PROMPT} must have a **Code check** rule before **Discuss only when needed**`);
  return text.slice(start, end);
}

test('CC-001: Stage 1 prompt checks the ask against the code before capture, with types and verdicts', () => {
  const rule = promptCodeCheck();
  assert.match(rule, /before[^.\n]{0,80}(first|substantive) reply/i, 'check runs before the first reply');
  assert.match(rule, /before[^.\n]{0,40}(write|writing)[^.\n]{0,20}stage_input\.json/i, 'check runs before stage_input.json');
  for (const type of ['bug', 'enhancement', 'other', 'greenfield']) {
    assert.match(rule, new RegExp(`\\b${type}\\b`, 'i'), `names the ${type} type`);
  }
  assert.match(rule, /what the ask claims about the code/i, 'type comes from what the ask claims, not keywords');
  for (const verdict of ['valid', 'not reproducible', 'unclear', 'needed', 'already in place', 'partly in place']) {
    assert.match(rule, new RegExp(verdict, 'i'), `names the "${verdict}" verdict`);
  }
  assert.match(rule, /unclear[^\n]{0,160}what would settle/i, 'an unclear verdict names what would settle it');
  assert.match(rule, /mixed|each part/i, 'mixed asks get a verdict per part');
  assert.match(rule, /reclassif/i, 'mis-labelled asks are reclassified');
  assert.match(rule, /read-only terminal/i, 'read-only terminal search is allowed');
});

test('CC-002: Stage 1 prompt says the verdict in chat, pauses when the code does not back the ask', () => {
  const rule = promptCodeCheck();
  assert.match(
    rule,
    /needsDiscuss: true`?[^\n]{0,200}disagree[^\n]{0,200}partly in place[^\n]{0,120}unclear[^\n]{0,120}reclassif/i,
    'needsDiscuss true when the verdict disagrees, is partly in place, unclear, or reclassified'
  );
  assert.match(rule, /code confirms the ask/i, 'same-turn draft only when the code confirms the ask');
  assert.match(rule, /no (markdown )?headings/i, 'verdict reply has no headings');
  assert.match(rule, /field labels|"Type:"|`Type:`/i, 'verdict reply has no field labels');
  assert.match(rule, /one or two files/i, 'cites only the deciding files');
  assert.match(rule, /no (separate )?verdict section/i, 'the brief gets no verdict section');
  assert.match(rule, /never (drops|removes|rewrites)[^.\n]{0,60}ask/i, 'a disagreeing verdict never drops the ask');
  assert.match(rule, /correct[^.\n]{0,40}type[^.\n]{0,80}(check again|re-?check)/i, 'user can correct the type and Stage 1 re-checks');
  assert.match(rule, /not\*{0,2} the Stage 2 survey/i, 'still not the Stage 2 survey');
  assert.match(rule, /greenfield/i, 'greenfield still skips the check');
  assert.doesNotMatch(
    rule,
    /In the brief, record the path you found and the direction taken/,
    'the verdict is said in chat, not recorded as a brief section'
  );
});

test('CC-003: Stage 1 code-check rule names no language, framework or tool stack', () => {
  const rule = promptCodeCheck();
  assert.doesNotMatch(
    rule,
    /\b(TypeScript|JavaScript|Python|React|Angular|Vue|Django|Rails|jest|pytest|mocha|npm|pip|Maven|Gradle)\b/i
  );
});

test('CC-004: task-input skill carries the code check, verdicts and pause rule', () => {
  const text = readRel(TASK_INPUT);
  for (const type of ['bug', 'enhancement', 'other', 'greenfield']) {
    assert.match(text, new RegExp(`\\b${type}\\b`, 'i'), `names the ${type} type`);
  }
  for (const verdict of ['valid', 'not reproducible', 'unclear', 'needed', 'already in place', 'partly in place']) {
    assert.match(text, new RegExp(verdict, 'i'), `names the "${verdict}" verdict`);
  }
  assert.match(text, /before[^.\n]{0,40}(write|writing)[^.\n]{0,20}stage_input\.json/i, 'check runs before capture');
  assert.match(text, PAUSE_RULE, 'needsDiscuss true when the code does not back the ask');
  assert.match(text, NO_HEADINGS, 'verdict reply has no headings');
  assert.match(text, NO_LABELS, 'verdict reply has no field labels');
  assert.match(text, /no (separate )?verdict section/i, 'the brief gets no verdict section');
});

test('CC-005: composer skill says a Stage 1 verdict in plain sentences with no headings or labels', () => {
  const text = readRel(COMPOSER);
  assert.match(text, /Stage 1[^\n]{0,40}verdict[^\n]{0,120}plain sentences/i);
  assert.match(text, NO_HEADINGS);
  assert.match(text, NO_LABELS);
});

test('CC-006: guard capture instruction runs the code check before stage_input.json and sets needsDiscuss from it', () => {
  const line = guardConst('TALK_FROM_ASSIGNED_THEN_CONFIRM');
  assert.match(line, /code check/i);
  assert.match(line, /before (write|writing)[^.\n]{0,20}stage_input\.json/i);
  assert.match(line, /verdict/i);
  assert.match(line, PAUSE_RULE);
});

test('CC-007: guard after-confirm instruction says the verdict in chat, not in the brief', () => {
  const line = guardConst('TALK_AFTER_CONFIRM_THEN_DRAFT');
  assert.doesNotMatch(line, /Record the path found and the direction taken in the brief/);
  assert.match(line, /verdict in chat/i);
  assert.match(line, /no (separate )?verdict section/i);
  assert.match(line, NO_HEADINGS);
  assert.match(line, NO_LABELS);
  assert.match(line, /code confirms[^.\n]{0,40}ask/i, 'same-turn draft only when the code confirms the ask');
  assert.match(line, /not the Stage 2 survey/);
});

test('CC-008: guard open-ask instruction gives the verdict before discussing directions', () => {
  assert.match(guardOpenAskLine(), /verdict[^\n]{0,120}(before|then)[^\n]{0,80}(discuss|directions)/i);
});

test('PC-003: Stage 1 docs require “Here is the refined ask.” and dynamic functional labels', () => {
  for (const rel of [PROMPT, TASK_INPUT, COMPOSER]) {
    const text = readRel(rel);
    assert.match(text, /Here is the refined ask\./, `${rel} must include the refined-ask intro`);
    assert.match(
      text,
      /functional label|do not (force|require) Product/i,
      `${rel} must allow dynamic functional labels (not a fixed Product/UX/API/Data/Stack-only set)`
    );
    assert.match(
      text,
      /sentence or (two|points)|prose or points|scannable/i,
      `${rel} must allow prose or points for the restatement`
    );
  }
});

/** The guard's shared always-check-and-report rule. */
function guardAlwaysRule() {
  const line = readRel(GUARD)
    .split('\n')
    .find((l) => l.startsWith('export const STAGE01_CODE_CHECK_ALWAYS ='));
  assert.ok(line, `${GUARD} must export STAGE01_CODE_CHECK_ALWAYS`);
  const lines = readRel(GUARD).split('\n');
  return lines[lines.indexOf(line) + 1];
}

test('CC-009: guard always-rule reports every outcome, per item, and never defers to Stage 2', () => {
  const rule = guardAlwaysRule();
  for (const verdict of ['valid', 'not reproducible', 'unclear', 'needed', 'already in place', 'partly in place']) {
    assert.match(rule, new RegExp(verdict, 'i'), `names the "${verdict}" verdict`);
  }
  assert.match(rule, /whatever the outcome/i, 'reports the finding whatever it is');
  assert.match(rule, /several bugs or changes[^.\n]{0,60}each/i, 'one verdict per listed bug or change');
  assert.match(rule, /never defer[^.\n]{0,40}(Code Discovery|Stage 2)/i, 'never defers the check to Stage 2');
  assert.match(rule, /never ask permission/i, 'never asks permission to look');
  assert.match(rule, /greenfield/i, 'greenfield is the only skip');
  assert.match(rule, PAUSE_RULE, 'needsDiscuss true when the code does not back the ask');
});

test('CC-010: every Stage 1 capture and follow-up instruction carries the always-rule', () => {
  assert.match(guardConst('TALK_FROM_ASSIGNED_THEN_CONFIRM'), /^\s*STAGE01_CODE_CHECK_ALWAYS \+/);
  assert.match(guardConst('TALK_AFTER_CONFIRM_THEN_DRAFT'), /^\s*STAGE01_CODE_CHECK_ALWAYS \+/);
  const silent = readRel(GUARD)
    .split('\n')
    .filter((l) => l.includes('Stage 01 silent: Assigned task is on disk'));
  assert.equal(silent.length, 2, 'panel-capture open and clear instructions both exist');
  for (const line of silent) {
    assert.match(line, /\$\{STAGE01_CODE_CHECK_ALWAYS\}/, 'panel-capture instruction carries the always-rule');
  }
});

test('CC-011: panel-captured clear ask checks the code before the brief and can flip needsDiscuss', () => {
  const line = readRel(GUARD)
    .split('\n')
    .find((l) => l.includes('Stage 01 silent: Assigned task is on disk (clear ask)'));
  assert.match(line, /code check FIRST/);
  assert.match(line, /rewrite stage_input\.json with needsDiscuss true[^.\n]{0,40}do NOT write task_brief\.md/);
  assert.match(line, /Only when the code confirms the ask: write task_brief\.md/);
});

test('CC-012: Stage 1 prompt, skill and Claude template all say to always report and never defer', () => {
  const CLAUDE_TEMPLATE = 'savyre-extension/prompts/global/workflow-claude-instructions.md';
  for (const rel of [PROMPT, TASK_INPUT, CLAUDE_TEMPLATE]) {
    const text = readRel(rel);
    assert.match(text, /whatever the outcome/i, `${rel} must report the finding whatever it is`);
    assert.match(text, /(never|do not) (defer|say)[^.\n]{0,80}(Code Discovery|Stage 2)/i, `${rel} must not defer to Stage 2`);
    assert.match(text, /(never|do not) ask permission to look/i, `${rel} must not ask permission to look`);
  }
});
// Savyre: FS-003 AC-011 AC-012 AC-015
// Savyre: FS-004 AC-011 AC-014
// Savyre: FS-006 AC-009 AC-011
