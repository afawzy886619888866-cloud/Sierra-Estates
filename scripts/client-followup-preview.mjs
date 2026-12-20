#!/usr/bin/env node
/**
 * Client follow-up — the dry run.
 *
 *   node --experimental-strip-types scripts/client-followup-preview.mjs \
 *     --fixture /tmp/client-followup-fixture.json [--now 2026-12-20T09:00:00Z] [--json]
 *
 * Reads an export of the three tables the daily plan reads —
 *
 *   { "leads": [...], "reqs": [...], "units": [...] }
 *
 * — runs the SAME planner the cron route runs (lib/server/client-followup/plan),
 * and prints the exact batch it would produce: who, which published unit, the
 * price as the client reads it, why that client was picked, and when each
 * message would go. It writes nothing, sends nothing and needs no credentials.
 *
 * This is how a change to the rules is proved before it can reach a client.
 * The fixture is a read-only export; it is never committed, because it holds
 * real client rows.
 */

import { readFileSync } from 'node:fs';
import {
  FOLLOWUP_RULES,
  clientFromLead,
  clientFromRequest,
  planBatch,
  summaryArabic,
  unitFromListing,
} from '../apps/sierra-estates-realty/lib/server/client-followup/plan.ts';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const fixturePath = flag('fixture');
if (!fixturePath) {
  console.error('usage: client-followup-preview.mjs --fixture <export.json> [--now ISO] [--json]');
  process.exit(2);
}

const now = new Date(flag('now', new Date().toISOString()));
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

const clients = [];
const byPhone = new Map();
for (const row of fixture.reqs ?? []) {
  const client = clientFromRequest(row);
  if (client) byPhone.set(client.phone, client);
}
for (const row of fixture.leads ?? []) {
  const client = clientFromLead(row);
  if (client && !byPhone.has(client.phone)) byPhone.set(client.phone, client);
}
clients.push(...byPhone.values());

const units = (fixture.units ?? []).map(unitFromListing);

const result = planBatch({
  clients,
  units,
  contactedThisWeek: fixture.contactedThisWeek ?? [],
  optedOut: fixture.optedOut ?? [],
  sentToday: fixture.sentToday ?? 0,
  now,
});

const maskPhone = (phone) => `…${String(phone).slice(-4)}`;
const maskName = (name) => {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '(no name)';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[1][0]}.`;
};

if (args.includes('--json')) {
  console.log(
    JSON.stringify(
      {
        rules: FOLLOWUP_RULES,
        counts: result.counts,
        skipped: result.skipped.map((s) => ({ ...s, phone: maskPhone(s.phone) })),
        batch: result.batch.map((m) => ({ ...m, phone: maskPhone(m.phone), clientName: maskName(m.clientName) })),
        summaryAr: summaryArabic(result.counts),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const line = (label, value) => console.log(`${label.padEnd(26)} ${value}`);

console.log('');
console.log(`DRY RUN — nothing is sent. ${now.toISOString()}`);
console.log(`clients read: ${clients.length}   published units read: ${units.length}`);
console.log('');
line('considered', result.counts.considered ?? clients.length);
line('eligible', result.counts.eligible);
line('planned (the batch)', result.counts.planned);
line('skipped: no consent', result.counts.skipped_no_consent);
line('skipped: opted out', result.counts.skipped_opted_out);
line('skipped: this week', result.counts.skipped_already_this_week);
line('skipped: no requirement', result.counts.skipped_no_requirement);
line('skipped: no unit', result.counts.skipped_no_unit);
line('skipped: test rows', result.counts.skipped_test);
line('skipped: batch full', result.counts.skipped_batch_full);
console.log('');
console.log(`BATCH (${result.batch.length}, gaps ${FOLLOWUP_RULES.gapMinutesMin}–${FOLLOWUP_RULES.gapMinutesMax} min)`);
console.log('─'.repeat(78));
for (const message of result.batch) {
  console.log(`${maskName(message.clientName).padEnd(20)} ${maskPhone(message.phone)}  ${message.language}  ${message.unitCode ?? '(no unit)'}`);
  console.log(`  when      ${message.scheduledFor}`);
  console.log(`  price     ${message.unitPriceText || '—'}`);
  console.log(`  link      ${message.unitUrl ?? '—'}`);
  console.log(`  why       score ${message.matchScore}: ${message.matchReasons.join(', ')}`);
  console.log('');
}
if (result.batch.length) {
  console.log('FIRST MESSAGE, EXACTLY AS IT WOULD BE SENT');
  console.log('─'.repeat(78));
  console.log(result.batch[0].body);
  console.log('─'.repeat(78));
  console.log(`fingerprint ${result.batch[0].bodyFingerprint}`);
  console.log('');
}
if (result.skipped.length) {
  console.log('SKIPPED, WITH THE REASON');
  console.log('─'.repeat(78));
  for (const entry of result.skipped.slice(0, 25)) {
    console.log(`${entry.reason.padEnd(28)} ${entry.ref}  ${maskPhone(entry.phone)}`);
  }
  if (result.skipped.length > 25) console.log(`… and ${result.skipped.length - 25} more`);
  console.log('');
}
console.log('SUMMARY (Arabic, as the owner reads it)');
console.log('─'.repeat(78));
console.log(summaryArabic(result.counts));
console.log('');
