#!/usr/bin/env node
/**
 * Sierra Estates: the lane guard.
 *
 * Four workers, one repo, and no two of them on the same file. This is the
 * check that makes that a rule instead of a wish:
 *
 *   - the seven fleet agents write code, each inside its own claimed paths;
 *   - Copilot reviews and writes tests, and touches no domain path;
 *   - Anti-Gravity takes one order at a time on its own branch, and touches no
 *     fleet-owned path;
 *   - every pull request states which lane it came from, and a fleet pull
 *     request states which agent's paths it touches.
 *
 *   node agents/check-lane.mjs --body pr-body.md --files changed-files.txt
 *
 * Exits 1 with a named reason when a pull request breaks a lane. A pull request
 * that touches no domain path still has to name its lane, because "which lane"
 * is the question that stops two workers starting the same file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const LANES = ['fleet', 'copilot', 'anti-gravity', 'dependencies', 'guards'];

/**
 * Is this pull request opened by a dependency bot rather than by one of us?
 *
 * The lane rule exists so two workers do not start the same file at the same
 * time. A dependency bot is not a worker competing for a lane: it bumps one
 * package and opens one pull request, and it cannot write a "Lane:" line
 * because nobody writes its body. Requiring one kept twelve sound bumps red
 * and made the merge queue permanently full, which is a false red on a rule
 * about us, not about it.
 *
 * So a dependency bot is its own lane. Not an exemption from review: the pull
 * request still has to pass CI, and a major bump still gets read first.
 */
export function isDependencyBot(author) {
  const login = String(author || '').trim().toLowerCase();
  return login === 'dependabot[bot]' || login === 'dependabot' || login === 'renovate[bot]';
}

/**
 * Read `Lane:` and `Owner:` out of a pull request body, however it is written.
 *
 * Fenced code is stripped first (2026-12-21). A fenced example line used to
 * satisfy the guard: a body containing "Lane: fleet" inside a code block passed
 * the check without declaring anything, which means anyone could pass the lane
 * check by pasting an example. Only the prose of the body declares a lane.
 */
export function parseDeclaration(body) {
  const text = stripFencedCode(String(body || ''));
  const pick = (label) => {
    const match = new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${label}(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?([^\\n*]+)`, 'im').exec(text);
    return match ? match[1].trim() : null;
  };
  return {
    lane: pick('Lane'),
    owner: pick('Owner'),
    order: pick('Order'),
    crossLane: pick('Cross-lane'),
  };
}

/** Remove fenced code blocks, so an example cannot declare a lane. */
export function stripFencedCode(text) {
  return String(text).replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?\n[ \t]*\2/g, '\n');
}

/**
 * The agents a pull request declared it is crossing into, from `Cross-lane:`.
 *
 * 2026-12-31 (owner ruling): a lane may touch a file outside its own paths, but
 * not without the other lane's approval. So a crossing is allowed - what is not
 * allowed is an undeclared one. The declaration names the owner whose path is
 * being touched, and the reason, on one line.
 */
export function declaredCrossLanes(declaration) {
  return new Set(
    String(declaration?.crossLane || '')
      .split(',')
      .map((entry) => entry.trim().split(/[\s(]/)[0].toLowerCase())
      .filter(Boolean),
  );
}

/**
 * What lane a path belongs to, and whose it is inside that lane.
 *
 * Every path in agents/fleet.json belongs to the fleet lane; a path no agent
 * claims belongs to no lane, and crossing into it needs no declaration because
 * there is nobody to ask. When anti-gravity's own paths are registered, they
 * answer `anti-gravity` here and the same rule applies in the other direction.
 */
export function laneOf(agentId) {
  return agentId ? 'fleet' : null;
}

/** One sentence naming the file, the lane it is in, and how to declare it. */
function crossingProblem(entry, declaredOwner) {
  const lane = laneOf(entry.agent);
  return (
    `${entry.file} is in the ${lane} lane and belongs to ${entry.agent}, not to ${declaredOwner}. ` +
    `That is allowed with the other lane's approval: add "Cross-lane: ${entry.agent} - <why this file is part of this change>".`
  );
}

const inside = (outer, file) => file === outer || file.startsWith(`${outer}/`);

/**
 * @param {{files: string[], body: string, fleet: object, lanes: object}} input
 * @returns {{problems: string[], lane: string|null, owner: string|null, touched: object[]}}
 */
export function checkLane({ files, body, fleet, lanes, author }) {
  const problems = [];
  const declared = parseDeclaration(body);
  const bot = isDependencyBot(author);
  const lane = declared.lane ? declared.lane.toLowerCase() : bot ? 'dependencies' : null;
  const owner = declared.owner ? declared.owner.trim().toLowerCase() : bot ? 'bot' : null;

  if (!lane) {
    problems.push(`no "Lane:" line in the pull request body. One of: ${LANES.join(', ')}.`);
  } else if (!LANES.includes(lane)) {
    problems.push(`"Lane: ${declared.lane}" is not a lane. One of: ${LANES.join(', ')}.`);
  }
  if (!Array.isArray(files) || files.length === 0) {
    problems.push('no changed files were given, so the lane cannot be checked.');
  }

  const agents = fleet?.agents ?? [];
  const agentFor = (file) => agents.find((agent) => (agent.owned_paths || []).some((p) => inside(p, file)));

  const touched = [];
  for (const file of files ?? []) {
    const agent = agentFor(file);
    if (agent) touched.push({ file, agent: agent.id });
  }

  if (lane === 'fleet') {
    if (!owner) {
      problems.push('a fleet pull request must say "Owner: <agent id>".');
    } else if (!agents.some((agent) => agent.id === owner)) {
      problems.push(`"Owner: ${declared.owner}" is not one of the seven agents.`);
    } else {
      // A change that cannot be split, like a task registry that must stay in
      // lockstep with a workflow, may name a second owner and say why. The path
      // still has one owner; the pull request is the thing that spans two.
      const cross = declaredCrossLanes(declared);
      const foreign = touched.filter((entry) => entry.agent !== owner && !cross.has(entry.agent));
      for (const entry of foreign) {
        problems.push(crossingProblem(entry, owner));
      }
    }
  }

  if (lane === 'copilot' || lane === 'guards') {
    // 2027-01-02: the guards lane holds scripts/guards/ and the register files
    // and nothing else, for the same reason the copilot lane holds no domain
    // path: a lane that can write anywhere is not a lane, it is a name.
    for (const entry of touched) {
      problems.push(`${entry.file} is a domain path owned by ${entry.agent}; the ${lane} lane does not write there.`);
    }
  }

  if (lane === 'anti-gravity') {
    if (!declared.order) {
      problems.push('an anti-gravity pull request must name its one order: "Order: <the order>".');
    }
    // Its order may live inside a domain path, but only by naming that
    // domain's agent: one owner per path, even when the worker is not the owner.
    if (touched.length > 0) {
      if (!owner) {
        problems.push(
          'this pull request edits a domain path, so it must say "Owner: <agent id>": anti-gravity works inside a domain only by naming whose it is.',
        );
      } else {
        // 2026-12-31: this used to be a hard refusal ("one owner per path").
        // The rule is now that a crossing is allowed when it is declared, so
        // anti-gravity may work in a second owner's path by naming it on a
        // Cross-lane line - and the failure, when it does not, says which file
        // took it out of lane and which lane that file is in.
        const cross = declaredCrossLanes(declared);
        const foreign = touched.filter((entry) => entry.agent !== owner && !cross.has(entry.agent));
        for (const entry of foreign) {
          problems.push(crossingProblem(entry, owner));
        }
      }
    }
  }

  // The dependency lane owns no path, so no ownership rule can be broken in it.
  // Everything above still ran: the file list is checked and the lane is known.
  const laneSpec = (lanes?.lanes ?? []).find((entry) => entry.id === lane);
  if (lane && laneSpec) {
    for (const required of laneSpec.pr_must_state ?? []) {
      const label = required.split(':')[0].trim();
      if (label.toLowerCase() !== 'lane' && !declared[label.toLowerCase()]) {
        problems.push(`this lane must state "${required}".`);
      }
    }
  }

  return { problems, lane, owner, touched };
}

function main(argv) {
  const arg = (name) => {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : null;
  };
  const bodyPath = arg('--body');
  const filesPath = arg('--files');
  const author = arg('--author');
  if (!bodyPath || !filesPath) {
    console.error('usage: node agents/check-lane.mjs --body pr-body.md --files changed-files.txt');
    return 2;
  }

  const body = fs.readFileSync(bodyPath, 'utf8');
  const files = fs
    .readFileSync(filesPath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const fleet = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'fleet.json'), 'utf8'));
  const lanes = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'lanes.json'), 'utf8'));

  const result = checkLane({ files, body, fleet, lanes, author });

  console.log(`lane: ${result.lane ?? '(not stated)'}  owner: ${result.owner ?? '(not stated)'}  files: ${files.length}`);
  if (result.touched.length) {
    console.log('domain paths touched:');
    for (const entry of result.touched) console.log(`  ${entry.file}  ->  ${entry.agent}`);
  } else {
    console.log('domain paths touched: none');
  }

  if (result.problems.length) {
    console.log('\nThis pull request breaks a lane:');
    for (const problem of result.problems) console.log(`  - ${problem}`);
    return 1;
  }

  console.log('\nLane check passed.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
