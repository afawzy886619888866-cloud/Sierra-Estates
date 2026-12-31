/**
 * R53 — the photo test accepts every host the site serves media from (RULES.md).
 *
 * "Is this a photo of the unit?" is answered by a list of hosts it is NOT:
 * stock libraries, Drive folders, the retired Supabase project. That shape means
 * a host nobody listed passes by accident, and a host the site depends on can be
 * denied by accident. On 28 Dec the site's photography moved to our own R2 host,
 * and the question "does the photo test recognise media.sierra-estates.net?"
 * could not be answered from any single file: the map says where images are
 * served from, the deny lists say what a photo is not, and nothing compared them.
 *
 * This guard compares them. Every host the migration map rewrites a URL TO must
 * be a host the photo test accepts, and the photo test must not keep a second
 * host list of its own in the file that composes it.
 */
import { readText } from './lib.mjs';

export const id = 'r53';
export const title = 'the photo test accepts every host the site serves media from';

const REMOTE = 'apps/sierra-estates-realty/lib/media/remote-media.ts';
const MAP = 'apps/sierra-estates-realty/lib/media/media-migration-map.json';
const LINKS = 'apps/sierra-estates-realty/lib/inventory/photo-links.ts';

/** Quoted hosts inside the block that starts at `marker`. */
function hostsInBlock(text, marker) {
  const start = text.indexOf(marker);
  if (start === -1) return null;
  const rest = text.slice(start);
  const end = rest.search(/\n\];|\n\);/);
  const block = end === -1 ? rest : rest.slice(0, end);
  return [...block.matchAll(/['"]([a-z0-9.-]+\.[a-z]{2,})['"]/gi)].map((m) => m[1].toLowerCase());
}

export function check() {
  const violations = [];
  const remote = readText(REMOTE);

  const denied = new Set([
    ...(hostsInBlock(remote, 'NOT_A_UNIT_PHOTO_HOSTS') ?? []),
    ...(hostsInBlock(remote, 'DEAD_MEDIA_HOSTS') ?? []),
  ]);

  if (denied.size === 0) {
    violations.push({
      file: REMOTE,
      line: 1,
      why: 'no deny list was found (NOT_A_UNIT_PHOTO_HOSTS / DEAD_MEDIA_HOSTS): this guard can no longer see what a photo is not',
    });
  }

  let map;
  try {
    map = JSON.parse(readText(MAP));
  } catch {
    violations.push({ file: MAP, line: 1, why: 'the media migration map could not be read as JSON' });
    return violations;
  }

  const servedHosts = new Set();
  for (const target of Object.values(map)) {
    if (typeof target !== 'string') continue;
    try {
      servedHosts.add(new URL(target).hostname.toLowerCase());
    } catch {
      /* A map value that is not a URL is the map's own defect, not this rule's. */
    }
  }

  if (servedHosts.size === 0) {
    violations.push({
      file: MAP,
      line: 1,
      why: 'the migration map names no host at all, so this guard would pass over nothing',
    });
  }

  for (const host of servedHosts) {
    if (denied.has(host)) {
      violations.push({
        file: REMOTE,
        line: 1,
        why: `${host} is where the site serves its photography (${MAP}) and is also on a deny list here: every migrated image counts as "no real photo"`,
      });
    }
  }

  const links = readText(LINKS);
  if (/new Set\(\[[^\]]*\.[a-z]{2,}/i.test(links)) {
    violations.push({
      file: LINKS,
      line: 1,
      why: 'a second host list lives in the file that composes the photo test; one list, in remote-media.ts, or the two drift',
    });
  }

  return violations;
}
