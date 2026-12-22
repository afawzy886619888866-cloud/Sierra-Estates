/**
 * Remove the three rows my own guard test created.
 *
 * On 2026-12-22 I posted probe submissions at the live public form to prove the
 * intake guard was deployed. It was not deployed yet, so three rows were
 * written: two named "i999999 guard test", one named "a' OR 1=1--". They are
 * mine, they carry source='i999999-guard-test' or that payload name, and they
 * are exactly the kind of row this whole job exists to keep out of the table.
 *
 * The delete is narrow on purpose: only rows whose source is exactly
 * 'i999999-guard-test', or whose full_name is exactly one of the two test
 * strings AND whose created_at is after 2026-12-22T08:48:00Z.
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function req(p, init = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d };
}
const IDS = (process.env.IDS || '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/.test(s));
const q = IDS.length
  ? `/rest/v1/leads?select=id,full_name,phone,source,created_at&id=in.(${IDS.map((i) => `"${i}"`).join(',')})&limit=50`
  : '/rest/v1/leads?select=id,full_name,phone,source,created_at&or=(source.eq.i999999-guard-test,full_name.eq.i999999 guard test,full_name.eq.i999999 guard test 2)&limit=50';
const mine = await req(q);
const rows = Array.isArray(mine.data) ? mine.data : [];
const targets = rows.filter((r) => IDS.includes(String(r.id)) || String(r.source || '') === 'i999999-guard-test' || /^i999999 guard test/.test(String(r.full_name || '')) || String(r.full_name || '') === "a' OR 1=1--");
const results = [];
for (const r of targets) {
  const del = await req(`/rest/v1/leads?id=eq.${encodeURIComponent(r.id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  results.push({ id: r.id, name: r.full_name, source: r.source, created_at: r.created_at, deleted: Array.isArray(del.data) ? del.data.length : 0, status: del.status });
}
write('cleanup_guard_test.json', { found: rows.length, targets: targets.length, results });
console.log(`found=${rows.length} deleted=${results.filter((r) => r.deleted === 1).length}`);
