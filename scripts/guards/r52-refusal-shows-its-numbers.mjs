/**
 * R52 — a publish gate that refuses says what the count is made of (RULES.md).
 *
 * The snapshot builder refuses to overwrite a good snapshot when the photographed
 * pool falls under its floor. That refusal is the only thing a person sees from a
 * failed nightly run, so it has to carry the count, the floor, and the per-rule
 * breakdown that explains the count. It did not: the breakdown line printed after
 * the throw, so the failing path said "only 75 units have a photo (< 100)" and
 * nothing else. Three nights of that message could not tell a collapsed catalogue
 * from a photo test that stopped recognising our own media host.
 *
 * The check is ordering, because the defect was ordering: the line that explains
 * the count has to be reached before the gate refuses, and the refusal itself has
 * to name what the count is made of.
 */
import { readText } from './lib.mjs';

export const id = 'r52';
export const title = 'a publish gate that refuses prints the numbers it compared';

const BUILDER = 'scripts/inventory/snapshot-to-kv.mts';

/** How far below the gate's condition its throw may sit. */
const WINDOW = 6;

export function check() {
  const violations = [];
  const lines = readText(BUILDER).split('\n');

  const gateIndex = lines.findIndex(
    (line) => /if\s*\(/.test(line) && /MIN_VISIBLE_UNITS/.test(line),
  );

  if (gateIndex === -1) {
    violations.push({
      file: BUILDER,
      line: 1,
      why: 'no gate on MIN_VISIBLE_UNITS was found: the floor is gone or moved, and this guard can no longer prove the failing path explains itself',
    });
    return violations;
  }

  const refusal = lines.slice(gateIndex, gateIndex + WINDOW).join('\n');
  if (!/throw new Error/.test(refusal)) {
    violations.push({
      file: BUILDER,
      line: gateIndex + 1,
      why: 'the floor is read but nothing refuses on it, so the guard cannot see what a failing run prints',
    });
  }
  if (!/droppedByRule/.test(refusal)) {
    violations.push({
      file: BUILDER,
      line: gateIndex + 1,
      why: 'the refusal names the count and the floor but not what the count is made of (droppedByRule); a run that fails this way cannot say which rule emptied the catalogue',
    });
  }

  const breakdownIndex = lines.findIndex(
    (line) => /log\(/.test(line) && /visible_with_photo=/.test(line),
  );
  if (breakdownIndex === -1 || breakdownIndex > gateIndex) {
    violations.push({
      file: BUILDER,
      line: (breakdownIndex === -1 ? gateIndex : breakdownIndex) + 1,
      why: 'the breakdown line prints only after the gate has already thrown, so the failing run never reaches it',
    });
  }

  return violations;
}
