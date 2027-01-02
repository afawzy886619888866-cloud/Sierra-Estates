/**
 * R58 — a working directory is not a web root (RULES.md).
 *
 * infra/whatsapp-scraper/src/owners-harvester.js mirrored a fresh WhatsApp
 * pairing code into apps/sierra-estates-realty/public, which the live domain
 * serves, so the operator's working file became a page anyone could open and a
 * device-linking payload anyone could take (3f769c0, #1786, put it back).
 *
 * A blanket "nothing writes under public/" would be red on purpose: the Excel
 * inventory, three CSV exports and the brochure builds all write there. What
 * holds the rule is the harvester's own output: every file it writes is rooted
 * in OUTPUT_DIR, the directory the box that runs it owns, and a write it aims
 * anywhere else — a site path, or a fixed literal that no environment variable
 * can move — is the incident again.
 *
 * This guard reads the harvester's write calls. A path it cannot trace back to
 * OUTPUT_DIR is a violation, not a maybe: the rule is about where a working
 * file lands, and a path the guard cannot place is a path nobody checked.
 */
import { readText, lineOf } from './lib.mjs';

export const id = 'r58';
export const title = 'the harvester writes only inside its own output directory';

const HARVESTER = 'infra/whatsapp-scraper/src/owners-harvester.js';

/** fs calls that put bytes somewhere, and which argument is the path. */
const WRITES = [
  'writeFileSync',
  'appendFileSync',
  'mkdirSync',
  'createWriteStream',
  'copyFileSync',
  'renameSync',
  'openSync',
];

/** The declaration of a name, as `const NAME = <rest of line>`. */
function declaration(text, name) {
  const re = new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*([^;\\n]+)`, 'm');
  const m = text.match(re);
  return m ? m[1] : null;
}

/** Names whose value is rooted in OUTPUT_DIR, followed through path.join. */
function rootedNames(text) {
  const rooted = new Set(['OUTPUT_DIR']);
  for (let pass = 0; pass < 8; pass += 1) {
    let grew = false;
    const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const [, name, value] = m;
      if (rooted.has(name)) continue;
      // A path built from something already rooted is rooted itself.
      const bases = value.match(/[A-Za-z_$][\w$]*/g) ?? [];
      if (bases.some((b) => rooted.has(b)) && /path\.join|^\s*[A-Za-z_$][\w$]*\s*$/.test(value)) {
        rooted.add(name);
        grew = true;
      }
    }
    if (!grew) break;
  }
  return rooted;
}

/** The first argument of a call whose text starts at `openParen`. */
function firstArgument(text, openParen) {
  let depth = 0;
  let start = openParen + 1;
  for (let i = openParen; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i).trim();
    } else if (c === ',' && depth === 1) {
      return text.slice(start, i).trim();
    }
  }
  return text.slice(start).trim();
}

export function check() {
  const text = readText(HARVESTER);
  const violations = [];
  const rooted = rootedNames(text);

  if (!/process\.env\.OUTPUT_DIR/.test(declaration(text, 'OUTPUT_DIR') ?? '')) {
    violations.push({
      file: HARVESTER,
      line: lineOf(text, text.indexOf('OUTPUT_DIR')),
      why: 'OUTPUT_DIR is not taken from the environment, so the directory a working file lands in is fixed in code',
    });
  }

  for (const call of WRITES) {
    const re = new RegExp(`fs\\.${call}\\s*\\(`, 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      const openParen = m.index + m[0].length - 1;
      const arg = firstArgument(text, openParen);
      const line = lineOf(text, m.index);

      // A literal path cannot be moved off the web root by an operator.
      if (/^['"`]/.test(arg)) {
        violations.push({
          file: HARVESTER,
          line,
          why: `a ${call} to a fixed path (${arg.slice(0, 60)}) cannot be moved off the directory it names, and a working file in a served directory is a page`,
        });
        continue;
      }

      // A path built from a rooted name is fine; anything else has to be named.
      const bases = (arg.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((b) => !['path', 'join', 'resolve'].includes(b));
      if (!bases.some((b) => rooted.has(b))) {
        violations.push({
          file: HARVESTER,
          line,
          why: `a ${call} whose path (${arg.slice(0, 60)}) is not rooted in OUTPUT_DIR — a working file written outside it can be served`,
        });
      }
    }
  }

  // The pairing code is the material that leaked: if the file ever writes one
  // again, the write must still be the OUTPUT_DIR one this guard just traced.
  if (/qrcode|QRCode|pairing/i.test(text) && !rooted.has('QR_HTML_PATH')) {
    violations.push({
      file: HARVESTER,
      line: lineOf(text, text.search(/qrcode|QRCode|pairing/i)),
      why: 'the pairing code has no OUTPUT_DIR-rooted file, so whatever writes it writes it somewhere else',
    });
  }

  return violations;
}
