/**
 * The brain, as the app sees it.
 *
 * BRAIN.md is the only generated artefact. It is imported here as raw text at
 * build time and parsed in memory: there is no second committed copy, no fetch
 * at request time, and no database row to reconcile. What production serves is
 * what was in the commit it was built from.
 *
 * The parser is deliberately literal. It reads the structure the generator
 * writes (a title, a metadata list, `## ` sections, `<!-- measured -->`
 * markers and `> summary:` lines) and refuses to invent anything it does not
 * find: a missing section is absent, not empty.
 */
import raw from '../../../../BRAIN.md';

export interface BrainSection {
  title: string;
  source: string | null;
  unreadable: boolean;
  unreadableReason: string | null;
  measured: boolean;
  summaries: string[];
  body: string;
}

export interface BrainDocument {
  rebuiltAt: string | null;
  commit: string | null;
  commitSubject: string | null;
  sourcesRead: number | null;
  sourcesTotal: number | null;
  sections: BrainSection[];
  raw: string;
}

export function parseBrain(markdown: string): BrainDocument {
  const lines = markdown.split('\n');
  const doc: BrainDocument = {
    rebuiltAt: null,
    commit: null,
    commitSubject: null,
    sourcesRead: null,
    sourcesTotal: null,
    sections: [],
    raw: markdown,
  };

  let current: BrainSection | null = null;
  const body: string[] = [];

  const flush = () => {
    if (current) {
      current.body = body.join('\n').trim();
      doc.sections.push(current);
    }
    body.length = 0;
  };

  for (const line of lines) {
    const rebuilt = line.match(/^- \*\*Rebuilt:\*\*\s*(.+)$/);
    if (rebuilt) {
      doc.rebuiltAt = rebuilt[1].trim();
      continue;
    }
    const commit = line.match(/^- \*\*Commit:\*\*\s*`([0-9a-f]+)`(?:\s*—\s*(.+))?$/);
    if (commit) {
      doc.commit = commit[1];
      doc.commitSubject = commit[2]?.trim() ?? null;
      continue;
    }
    const sources = line.match(/^- \*\*Sources:\*\*\s*(\d+) of (\d+) read/);
    if (sources) {
      doc.sourcesRead = Number(sources[1]);
      doc.sourcesTotal = Number(sources[2]);
      continue;
    }
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      flush();
      current = {
        title: heading[1].trim(),
        source: null,
        unreadable: false,
        unreadableReason: null,
        measured: false,
        summaries: [],
        body: '',
      };
      continue;
    }
    if (!current) continue;

    const source = line.match(/^`source:\s*(.+)`$/);
    if (source) {
      current.source = source[1].trim();
      continue;
    }
    const unreadable = line.match(/^\*\*UNREADABLE at .+?\*\*\s*—\s*(.+)$/);
    if (unreadable) {
      current.unreadable = true;
      current.unreadableReason = unreadable[1].trim();
      continue;
    }
    if (line.trim() === '<!-- measured -->') {
      current.measured = true;
      continue;
    }
    const summary = line.match(/^>\s*summary:\s*(.+)$/);
    if (summary) {
      current.summaries.push(summary[1].trim());
      continue;
    }
    body.push(line);
  }
  flush();

  return doc;
}

export const brain: BrainDocument = parseBrain(raw);

/** A compact view for callers that only need the shape of the document. */
export function brainIndex(): Array<{ title: string; unreadable: boolean; measured: boolean; summaries: number }> {
  return brain.sections.map((section) => ({
    title: section.title,
    unreadable: section.unreadable,
    measured: section.measured,
    summaries: section.summaries.length,
  }));
}
