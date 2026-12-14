import 'server-only';
import { countRecords } from '@sierra-estates/db';

/**
 * Live numbers for the careers hero. Every figure is a count the database can
 * defend, with the definition written next to it, so the page never prints a
 * number nobody can trace.
 *
 *   units     listings that are active AND publishable — the same pair of
 *             filters the public inventory API uses, so this is what is
 *             actually on the site, not every row ever ingested.
 *   requests  client_requests created in the last 90 days.
 *   agents    agents_registry rows — the operating agents on the platform.
 *
 * A failed count returns null and the page renders a dash instead of a number.
 */
export interface CareerStats {
  units: number | null;
  requests: number | null;
  agents: number | null;
}

export async function getCareerStats(): Promise<CareerStats> {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const [units, requests, agents] = await Promise.all([
    countRecords('listings', [
      { column: 'status', value: 'active' },
      { column: 'publish_status', value: 'PUBLISHABLE' },
    ]).catch(() => null),
    countRecords('client_requests', [{ column: 'created_at', op: 'gte', value: since }]).catch(() => null),
    countRecords('agents_registry').catch(() => null),
  ]);

  return { units, requests, agents };
}
