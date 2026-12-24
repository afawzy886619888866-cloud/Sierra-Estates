/**
 * The decisions log, one file per decision (2026-12-24).
 *
 * WHY THIS IS A DIRECTORY. brain/decisions.jsonl was one append-only file that
 * every lane appended to, and .gitattributes asked git to merge it as a union.
 * That works locally and never on GitHub: a pull request is merged by GitHub's
 * server, which does not run custom merge drivers, so two lanes appending in
 * sequence produced a conflict on the second pull request every time. The
 * workaround was to rebuild the branch on main and force-push it, which only
 * works while one writer holds the pen.
 *
 * A directory of one file per decision removes the shared line range entirely:
 * two lanes adding two decisions add two different files, and git has nothing
 * to reconcile. The readers below are the only three places that parse the log,
 * so the cost of the move is this file plus three one-line changes.
 *
 * File names are `<date>-<slug of the order>[-n].json` and carry one JSON
 * object, exactly the line that used to be in the .jsonl. Sorting is by `at`
 * then file name, so the order a reader sees is stable and does not depend on
 * the order files were added.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const DECISIONS_DIR = 'brain/decisions';

/**
 * Every decision, sorted.
 *
 * Returns { ok, rows, files, error }. `ok` is false only when the directory is
 * missing: a single unreadable file is reported in `error` and left out, so one
 * bad file cannot blind the whole log.
 */
export function readDecisions(root = process.cwd()) {
    const dir = join(root, DECISIONS_DIR);
    if (!existsSync(dir)) {
        return { ok: false, rows: [], files: [], error: DECISIONS_DIR + ' does not exist' };
    }
    const names = readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort();
    const rows = [];
    const bad = [];
    for (const name of names) {
        const text = readFileSync(join(dir, name), 'utf8').trim();
        if (!text) continue;
        try {
            const row = JSON.parse(text);
            rows.push({ ...row, _file: name });
        } catch (err) {
            bad.push(name + ': ' + (err instanceof Error ? err.message : String(err)));
        }
    }
    rows.sort((a, b) => {
        const at = String(a.at || '').localeCompare(String(b.at || ''));
        if (at !== 0) return at;
        return String(a._file).localeCompare(String(b._file));
    });
    return {
        ok: true,
        rows,
        files: names,
        error: bad.length ? bad.join('; ') : null,
    };
}

/** The same log as the JSONL text it used to be, for readers that parse lines. */
export function decisionsAsJsonl(root = process.cwd()) {
    const { ok, rows, error } = readDecisions(root);
    if (!ok) return { ok: false, text: null, error };
    const text = rows
        .map(({ _file, ...row }) => JSON.stringify(row))
        .join('\n');
    return { ok: true, text, error };
}
