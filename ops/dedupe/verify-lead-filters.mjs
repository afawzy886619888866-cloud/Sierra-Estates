/**
 * Prove the exact PostgREST filter strings the brain and dashboard will use,
 * against the live table, before any of them is written into the code.
 * Read-only.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';

async function count(label, filter) {
  const url = `${BASE}/rest/v1/leads?select=id&limit=1&${filter}`;
  const res = await fetch(url, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', Accept: 'application/json' },
  });
  const cr = res.headers.get('content-range') || '';
  const n = Number(cr.split('/')[1]);
  console.log(`${res.ok ? 'OK ' : 'ERR'} ${label}: ${res.ok ? n : 'HTTP ' + res.status}  <- ${filter}`);
  return res.ok ? n : null;
}

const A = 'and=(or(archived.is.null,archived.eq.false),or(lead_type.is.null,lead_type.not.in.(seller,owner)))&full_name=not.ilike.test*';
const C = 'archived=not.is.true&lead_type=not.in.(seller,owner)&full_name=not.ilike.test*';
const D = 'archived=not.is.true&or=(lead_type.is.null,lead_type.not.in.(seller,owner))&full_name=not.ilike.test*';

console.log('--- ground truth, as the brain codes it today ---');
await count('backlog as coded (status=new)', 'status=eq.new');
await count('all leads', 'id=not.is.null');
console.log('--- candidate customer filters, backlog ---');
for (const [k, f] of [['A', A], ['C', C], ['D', D]]) await count(`backlog ${k}`, `status=eq.new&${f}`);
console.log('--- candidate customer filters, 24h window ---');
const since = new Date(Date.now() - 86400000).toISOString();
for (const [k, f] of [['A', A], ['C', C], ['D', D]]) await count(`in24h ${k}`, `created_at=gte.${since}&${f}`);
console.log('--- the pieces, for the record ---');
await count('sellers', "lead_type=in.(seller,owner)");
await count('test-named', 'full_name=ilike.test*');
await count('archived', 'archived=is.true');
await count('backlog minus sellers', 'status=eq.new&lead_type=not.in.(seller,owner)');
