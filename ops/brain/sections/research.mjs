/**
 * Section: Research — what the idle budget found (R16).
 *
 * The rule says a free budget that is idle is spent on the business: owner
 * units first, then a competitor, then an operating method, then marketing. This
 * section is the only place a person sees whether that is happening. It reads
 * ONE row — `unified_memory` key `research_latest`, written by the sweep — and
 * prints: how many runs in the last seven days, what the last run did, the
 * findings it produced with their links, and which provider paid for them (it
 * must be a free one).
 *
 * Two honesty rules, the same ones every section here obeys:
 *   · a run that has never happened prints no number and says so;
 *   · a rung with no verified source is printed as dark, not left out, because
 *     a ladder with a missing rung is the thing that needs fixing.
 *
 * Read-only: it goes through lib/sources.mjs, which can only issue GET.
 */
import { NEEDS_KEY } from '../lib/sources.mjs';

const KEY = 'research_latest';
const AGENT = 'analytics';
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

function shortDate(iso) {
  if (!iso) return 'never';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : date.toISOString().slice(0, 16).replace('T', ' ');
}

export default {
  id: 'research',
  title: 'Research (R16)',
  needs: ['unified_memory'],

  async run(ctx) {
    const res = await ctx.reader.rows('unified_memory', {
      select: 'key,value,updated_at',
      filter: `key=eq.${KEY}&agent_id=eq.${AGENT}`,
      limit: 1,
    });

    if (!res.ok) {
      return {
        status: 'unavailable',
        metrics: [],
        notes: [`NOT COMPUTED — the research ledger could not be read (${res.error || NEEDS_KEY}).`],
        failed: [res.error || NEEDS_KEY],
      };
    }

    const row = res.rows[0];
    if (!row) {
      return {
        status: 'unavailable',
        metrics: [],
        notes: [
          'NOT COMPUTED — no research run has been recorded yet. The sweep writes unified_memory key research_latest on its first run (R16).',
        ],
        failed: [],
      };
    }

    const value = row.value && typeof row.value === 'object' ? row.value : {};
    const findings = Array.isArray(value.findings) ? value.findings : [];
    const targets = Array.isArray(value.targets) ? value.targets : [];
    const runs = Array.isArray(value.recent_runs) ? value.recent_runs : [];
    const now = Date.now();
    const runs7d = runs.filter((stamp) => {
      const t = Date.parse(stamp);
      return Number.isFinite(t) && now - t <= SEVEN_DAYS;
    }).length;
    const dropped = value.dropped && typeof value.dropped === 'object' ? value.dropped : { count: 0, reasons: {} };

    const prov = `unified_memory.value (key ${KEY}, agent ${AGENT}), written ${shortDate(row.updated_at)}`;
    const metrics = [
      { key: 'research.runs_7d', label: 'Research runs, last 7 days', value: runs7d, prov },
      { key: 'research.findings_last_run', label: 'Findings in the last run', value: findings.length, prov },
      { key: 'research.dropped_last_run', label: 'Findings dropped by a gate, last run', value: dropped.count ?? 0, prov },
    ];

    const notes = [];
    notes.push(
      `Last run ${shortDate(value.run_at)} — status ${value.status ?? 'unknown'} — provider ${value.provider ?? 'none'} (cost tier ${value.cost_tier ?? 'unknown'}).`,
    );

    for (const target of targets) {
      const note = target.note ? ` — ${target.note}` : '';
      notes.push(`${target.id}: ${target.findings ?? 0} finding(s) from ${target.fetched ?? 0}/${target.sources ?? 0} page(s)${note}`);
    }

    const bullets = findings.slice(0, 5).map((finding) => {
      const line = [finding.title, finding.area, finding.compound].filter(Boolean).join(' · ');
      const size = Number(finding.size_m2);
      const price = Number(finding.price_egp);
      const facts = [];
      if (Number.isFinite(size)) facts.push(`${size} m²`);
      if (Number.isFinite(price)) facts.push(`${price.toLocaleString('en-US')} EGP`);
      const head = finding.claim || `${line}${facts.length ? ` — ${facts.join(' · ')}` : ''}`;
      return `${head}${finding.lane ? ` → ${finding.lane}` : ''} ${finding.source ?? ''}`.trim();
    });
    if (bullets.length) {
      notes.push('Top findings:');
      for (const bullet of bullets) notes.push(`  · ${bullet}`);
    } else {
      notes.push('No finding cleared the quality gates in the last run — silence is a valid result.');
    }
    if (dropped.count) {
      const reasons = Object.entries(dropped.reasons ?? {})
        .map(([reason, count]) => `${reason} ${count}`)
        .join(', ');
      notes.push(`Dropped: ${dropped.count} (${reasons}).`);
    }
    if (value.book_scope) notes.push(`Book check: ${value.book_scope}.`);
    if (value.area_scope) notes.push(`Area vocabulary: ${value.area_scope}.`);

    const dark = targets.filter((target) => target.sources === 0).map((target) => target.id);
    if (dark.length) notes.push(`Rungs with no verified source: ${dark.join(', ')} — nothing was searched there.`);

    return {
      status: findings.length ? 'ok' : 'partial',
      metrics,
      notes,
      failed: [],
    };
  },
};
