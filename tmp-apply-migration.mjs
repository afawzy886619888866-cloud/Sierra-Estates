/**
 * Applies ONE migration file to the production Supabase database over the
 * direct Postgres connection, inside a transaction, and records it in
 * public.schema_migrations with the same checksum the app's build-time applier
 * uses — so the next deploy sees it as already applied instead of re-running it.
 *
 * Usage: node /tmp/apply-one-migration.mjs <path-to-sql> [--dry-run]
 *
 * Safety:
 *   · prints the followups column list BEFORE and AFTER, and the row count, so
 *     "nothing existing was altered" is shown, not claimed;
 *   · BEGIN / COMMIT, rollback on any error;
 *   · --dry-run only inspects.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Client } from 'pg';

const REPO = '/home/sandbox/repo';
const VAULT = '/home/sandbox/.vault/sierra-estates-supabase-postgres-verification-f30c26';
const REF = 'gaxfqcietzoonlmatiot';

const file = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
if (!file) {
  console.error('usage: node apply-one-migration.mjs <sql-file> [--dry-run]');
  process.exit(2);
}

const user = fs.readFileSync(path.join(VAULT, 'username'), 'utf8').trim();
const pass = fs.readFileSync(path.join(VAULT, 'password'), 'utf8').trim();

const sql = fs.readFileSync(file, 'utf8');
const checksum = crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const name = path.basename(file);

const client = new Client({
  host: `db.${REF}.supabase.co`,
  port: 5432,
  database: 'postgres',
  user,
  password: pass,
  ssl: { rejectUnauthorized: false },
});

async function columns() {
  const { rows } = await client.query(
    `SELECT column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'followups'
      ORDER BY ordinal_position`,
  );
  return rows;
}

async function ledger() {
  try {
    const { rows } = await client.query('SELECT name, checksum FROM public.schema_migrations WHERE name = $1', [name]);
    return rows[0] ?? null;
  } catch (err) {
    return { error: err.message };
  }
}

await client.connect();
console.log('connected as', user);

const before = await columns();
const { rows: countBefore } = await client.query('SELECT count(*)::int AS n FROM public.followups');
console.log('BEFORE columns:', before.map((c) => c.column_name).join(','));
console.log('BEFORE row count:', countBefore[0].n);
console.log('LEDGER before:', JSON.stringify(await ledger()));
console.log('checksum:', checksum, 'name:', name);

if (dryRun) {
  await client.end();
  process.exit(0);
}

let applied = false;
try {
  await client.query('BEGIN');
  await client.query(sql);
  await client.query(
    `INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = NOW()`,
    [name, checksum],
  );
  await client.query('COMMIT');
  applied = true;
  console.log('COMMITTED');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('FAILED, rolled back:', err.message);
  await client.end();
  process.exit(1);
}

const after = await columns();
const { rows: countAfter } = await client.query('SELECT count(*)::int AS n FROM public.followups');
const beforeNames = new Set(before.map((c) => c.column_name));
const added = after.filter((c) => !beforeNames.has(c.column_name)).map((c) => c.column_name);
const removed = before.filter((c) => !after.some((a) => a.column_name === c.column_name)).map((c) => c.column_name);
const retyped = after.filter((a) => {
  const b = before.find((x) => x.column_name === a.column_name);
  return b && (b.data_type !== a.data_type || b.is_nullable !== a.is_nullable);
});

console.log('AFTER row count:', countAfter[0].n);
console.log('ADDED columns:', added.join(', ') || '(none)');
console.log('REMOVED columns:', removed.join(', ') || '(none)');
console.log('RETYPED/ALTERED existing columns:', retyped.map((c) => c.column_name).join(', ') || '(none)');
console.log('LEDGER after:', JSON.stringify(await ledger()));

const { rows: idx } = await client.query(
  `SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='followups' ORDER BY indexname`,
);
console.log('indexes:', idx.map((r) => r.indexname).join(', '));

const { rows: cons } = await client.query(
  `SELECT conname FROM pg_constraint WHERE conrelid = 'public.followups'::regclass ORDER BY conname`,
);
console.log('constraints:', cons.map((r) => r.conname).join(', '));

const { rows: trg } = await client.query(
  `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.followups'::regclass AND NOT tgisinternal ORDER BY tgname`,
);
console.log('triggers:', trg.map((r) => r.tgname).join(', '));

await client.end();
console.log(applied ? 'DONE applied' : 'DONE not applied');
