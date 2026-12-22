/**
 * Run the SHIPPED client-demand brain section against the live leads table and
 * print its four lead metrics. This is the section the daily brief calls, not a
 * copy of its queries, so the numbers here are the numbers the brief will print
 * on its next run.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';

const reader = {
  async count(table, { filter = '', select = 'id' } = {}) {
    const url = `${BASE}/rest/v1/${table}?select=${encodeURIComponent(select)}&limit=1${filter ? '&' + filter : ''}`;
    try {
      const res = await fetch(url, {
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', Accept: 'application/json' },
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${(await res.text()).slice(0, 160)}` };
      const range = res.headers.get('content-range') || '';
      const n = Number(range.split('/')[1]);
      if (!Number.isFinite(n)) return { ok: false, error: `no count in content-range: ${range}` };
      return { ok: true, count: n };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  },
};

const section = (await import('../brain/sections/client-demand.mjs')).default;
const out = await section.run({ reader, now: new Date() });
console.log(`section: ${section.id} — status ${out.status}`);
for (const m of out.metrics) {
  if (String(m.key).startsWith('demand.leads')) {
    console.log(`  ${m.key} = ${m.value}   [${m.prov}]`);
  }
}
for (const f of out.failed) console.log(`  FAILED: ${f}`);
for (const n of out.notes) console.log(`  note: ${n}`);
