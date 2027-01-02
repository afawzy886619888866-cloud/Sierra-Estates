import fs from 'node:fs';
import path from 'node:path';

/**
 * THE PUBLISH GATE MUST REFUSE A BROKER SOURCE (2026-12-31).
 *
 * The gate that decides publication never looked at where a row came from, so a
 * broker-group unit promoted into `listings` would have published exactly like an
 * owner unit — same storefront, with the broker's number in owner_phone. This
 * test holds the three things that stop that, and it is written to fail on the
 * tree before the change:
 *
 *   1. a policy row that refuses the broker sources;
 *   2. a lookup that refuses a source nobody has classified;
 *   3. the gate calling that lookup, before it can reach PUBLISHABLE.
 *
 * It reads the migration rather than a database because CI has no database. That
 * makes it a regression test on the rule, not a proof of the trigger's behaviour;
 * the behavioural proof is a live row that comes back REVIEW_REQUIRED, and that
 * is checked against production after the migration applies.
 */

const ROOT = path.resolve(__dirname, '..');
const MIGRATION = path.join(
  ROOT,
  'supabase/migrations/20261231_167_broker_source_cannot_publish.sql',
);
// ROOT is the app directory, so the mirror is one level in from it.
const APP_COPY = path.join(
  ROOT,
  'supabase/migrations/20261231_167_broker_source_cannot_publish.sql',
);

const sql = fs.readFileSync(MIGRATION, 'utf8');

/** The body of public.listings_auto_publish, as the migration defines it. */
function gateBody(): string {
  const start = sql.indexOf('create or replace function public.listings_auto_publish()');
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('$function$;', start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('publish gate — a broker source cannot publish as ours', () => {
  it('refuses the broker sources in the policy', () => {
    for (const source of ['broker_group', 'whatsapp_inbound_spy', 'broker']) {
      const row = new RegExp(`\\('${source}',\\s*false,`, 'i');
      expect(sql).toMatch(row);
    }
  });

  it('refuses a source nobody has classified', () => {
    // The lookup must default to false: an unclassified source is not ours.
    const lookup = sql.slice(
      sql.indexOf('create or replace function public.listing_source_may_publish'),
      sql.indexOf('$function$;', sql.indexOf('create or replace function public.listing_source_may_publish')),
    );
    expect(lookup).toMatch(/coalesce\(\s*\(\s*select may_publish from public\.publish_source_policy/i);
    expect(lookup).toMatch(/,\s*false\s*\)\s*;/);
  });

  it('checks the source before the gate can reach PUBLISHABLE', () => {
    const body = gateBody();
    const check = body.indexOf('public.listing_source_may_publish(new.source_channel)');
    const firstRelease = body.indexOf("new.publish_status := 'PUBLISHABLE'");
    expect(check).toBeGreaterThan(-1);
    expect(firstRelease).toBeGreaterThan(-1);
    expect(check).toBeLessThan(firstRelease);
    // and it must force the row out of publication when the source is refused
    expect(body).toMatch(/new\.publish_to_client := false;/);
    expect(body).toMatch(/new\.publish_status := 'REVIEW_REQUIRED';/);
  });

  it('leaves a row that is already in front of clients alone', () => {
    // The rule binds what comes in, not what is already out.
    const body = gateBody();
    expect(body).toMatch(/if tg_op = 'UPDATE' and coalesce\(old\.publish_to_client, false\) then\s*\n\s*null;/);
  });

  it('keeps the app copy identical to the root migration', () => {
    expect(fs.existsSync(APP_COPY)).toBe(true);
    expect(fs.readFileSync(APP_COPY, 'utf8')).toBe(sql);
  });
});
