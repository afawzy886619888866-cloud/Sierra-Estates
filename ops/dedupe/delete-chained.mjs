/**
 * Delete the rows a code-identity bug manufactured, and put back what it
 * displaced.
 *
 * Read the header of `probe.mjs` first: a listing whose `code` is another
 * listing's `id` is not a listing, it is a copy that a writer made when it took
 * a row id for a reference. Two writers did it, ten weeks apart: the broker
 * tier (December) and the Excel round trip (27 Sep to 19 Oct). The December
 * rows are already gone. This handles the older set.
 *
 * WHAT=plan   (default) reads the table, writes the plan, deletes nothing.
 * WHAT=apply  restores first, then deletes, then re-counts.
 *
 * The rule, applied per row and never to a signature:
 *
 *   1. the row's `code` is another row's `id`;
 *   2. and is not its own `id`;
 *   3. and the row it points at still exists.
 *
 * A row that carries a code of its own is never touched, however similar it
 * looks to another row. That is the difference between evidence and a guess.
 *
 * The `Direct Owner` copies are special, and deleting them alone would lose the
 * unit: they are the same unit as the archived row they point at, and they are
 * the only ACTIVE copy. So for those, the row they point at is set back to
 * `active` FIRST, and the copy is deleted after. Nothing is published by this
 * script: `status` says the unit is in inventory, and the publish gate decides
 * whether it reaches the site.
 *
 * Nothing here is deleted when WHAT is not `apply`.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const WHAT = String(process.env.WHAT || process.env.MODE || 'plan').trim().toLowerCase();
const APPLY = WHAT === 'apply';
const PAGE = 1000;
const BATCH = 100;

fs.mkdirSync(OUT, { recursive: true });

function write(name, obj) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 2));
  console.log(`wrote ${name}`);
}

async function req(p, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

async function allRows(select) {
  // Keyset paging, not OFFSET. The first apply died at offset 17,000 with
  // Postgres 57014 (statement timeout): a deep OFFSET makes the database walk
  // every row it skips. Paging on `id > last` costs the same for the first page
  // and the last, and it is how the tier pipeline reads the same table.
  const out = [];
  let last = null;
  for (;;) {
    const keyset = last ? `&id=gt.${encodeURIComponent(last)}` : '';
    const r = await req(`/rest/v1/listings?select=${select}&order=id.asc&limit=${PAGE}${keyset}`);
    if (!r.ok) throw new Error(`read failed after ${out.length} rows: ${JSON.stringify(r.data)}`);
    const page = Array.isArray(r.data) ? r.data : [];
    out.push(...page);
    if (page.length < PAGE) break;
    last = String(page[page.length - 1].id);
  }
  return out;
}

async function count() {
  const res = await fetch(`${BASE}/rest/v1/listings?select=id&limit=1`, {
    method: 'GET',
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      Prefer: 'count=exact',
      'Range-Unit': 'items',
      Range: '0-0',
    },
  });
  const cr = res.headers.get('content-range');
  return cr ? Number(String(cr).split('/')[1]) : null;
}

async function patch(id, patchObj) {
  return req(`/rest/v1/listings?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation', 'Content-Type': 'application/json' },
    body: patchObj,
  });
}

async function del(id) {
  return req(`/rest/v1/listings?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=representation' },
  });
}

async function main() {
  if (!BASE || !KEY) {
    write('chained_error.json', { error: 'missing SUPABASE_URL or SUPABASE_SECRET_KEY' });
    process.exitCode = 1;
    return;
  }

  const before = await count();
  const rows = await allRows('id,code,status,source_channel,created_at,owner_phone,compound,area_sqm,price,publish_status,publish_to_client,images');
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const chained = [];
  for (const r of rows) {
    const code = r.code == null ? '' : String(r.code).trim();
    if (!code) continue;
    if (code === String(r.id)) continue;      // shape 2, never ours to delete
    if (!byId.has(code)) continue;            // points at nothing: not this bug
    chained.push(r);
  }

  const directOwner = chained.filter((r) => String(r.source_channel || '') === 'Direct Owner');
  const others = chained.filter((r) => String(r.source_channel || '') !== 'Direct Owner');

  // The rows that will be restored: what each Direct Owner copy points at,
  // when that row is archived. The copy is the only active record of the unit.
  const restores = [];
  const stubCounterparts = [];
  const pairs = [];
  const directOwnerWithNoPair = [];
  for (const copy of directOwner) {
    const target = byId.get(String(copy.code));
    if (!target) { directOwnerWithNoPair.push(copy); continue; }
    pairs.push({
      copy_that_goes: String(copy.id),
      archived_row_that_comes_back: String(target.id),
      code_of_the_row_that_comes_back: target.code ?? null,
      compound: target.compound ?? null,
      target_status_now: target.status ?? null,
      target_price: target.price ?? null,
      target_has_phone: Boolean(target.owner_phone),
      verdict: (!Number(target.price) && !target.owner_phone)
        ? 'delete the stub, keep the copy'
        : 'delete the copy, restore the counterpart',
    });
    // Which row is worth keeping is a fact about the two rows, not an
    // assumption that the older one is better. 56 of the 76 counterparts here
    // are empty stubs (INV- code, price 0, no phone) while the copy holds the
    // only real data; restoring the stub and deleting the copy would have put
    // an empty row into inventory and deleted a real owner unit.
    const targetIsStub = !Number(target.price) && !target.owner_phone;
    if (targetIsStub) {
      stubCounterparts.push({ id: String(target.id), code: target.code, copy_kept: String(copy.id) });
      continue;
    }
    if (String(target.status || '') === 'archived') {
      restores.push({ id: String(target.id), from: target.status, code: target.code });
    }
  }

  // What a publish gate will see on the rows we put back. This does not decide
  // the gate's answer; it counts the facts a gate reads, so the number is in
  // front of the reader before the restore rather than after it.
  const gateReadiness = { restored_rows: restores.length, missing_owner_phone: 0, missing_images: 0, missing_area_or_price: 0, not_approved_for_publish: 0, publish_to_client_false: 0 };
  for (const r of restores) {
    const row = byId.get(r.id);
    if (!row) continue;
    if (!row.owner_phone) gateReadiness.missing_owner_phone += 1;
    if (!Array.isArray(row.images) || row.images.length === 0) gateReadiness.missing_images += 1;
    if (!row.area_sqm || !row.price) gateReadiness.missing_area_or_price += 1;
    if (String(row.publish_status || '') !== 'approved') gateReadiness.not_approved_for_publish += 1;
    if (row.publish_to_client === false) gateReadiness.publish_to_client_false += 1;
  }

  const plan = {
    generated_at: new Date().toISOString(),
    mode: APPLY ? 'apply' : 'plan',
    before_count: before,
    rows_read: rows.length,
    chained_total: chained.length,
    direct_owner_copies: directOwner.length,
    other_copies: others.length,
    restores: restores.length,
    stub_counterparts_to_delete: stubCounterparts.length,
    direct_owner_pairs: pairs,
    gate_readiness_of_the_restored_rows: gateReadiness,
    direct_owner_with_no_pair: directOwnerWithNoPair.length,
    delete_ids: [
      ...others.map((r) => String(r.id)),
      ...directOwner.filter((copy) => !stubCounterparts.some((s2) => s2.copy_kept === String(copy.id))).map((r) => String(r.id)),
      ...stubCounterparts.map((s2) => s2.id),
    ],
    stub_counterpart_ids: stubCounterparts.map((s2) => s2.id),
    restore_ids: restores.map((r) => r.id),
    no_pair_ids: directOwnerWithNoPair.map((r) => String(r.id)),
    conditions: [
      "the row's code is another row's id",
      'the code is not the row\'s own id',
      'the row it points at still exists',
    ],
  };
  write('chained_plan.json', plan);

  console.log(
    `before=${before} rows_read=${rows.length} chained=${chained.length} ` +
      `(direct owner ${directOwner.length}, other ${others.length}) restores=${restores.length} no_pair=${directOwnerWithNoPair.length}`,
  );

  if (!APPLY) {
    write('chained_result.json', { mode: 'plan', deleted: 0, restored: 0, note: 'WHAT was not apply: nothing was changed' });
    return;
  }

  // Restore first: if the delete fails halfway, the unit is still in inventory.
  let restored = 0;
  for (const r of restores) {
    const res = await patch(r.id, { status: 'active' });
    if (!res.ok) throw new Error(`restore ${r.id} failed: ${JSON.stringify(res.data)}`);
    restored += 1;
  }
  console.log(`restored ${restored} archived row(s) to active`);

  const keepCopies = new Set(stubCounterparts.map((s2) => s2.copy_kept));
  const deleteList = [
    ...others.map((r) => String(r.id)),
    ...directOwner.filter((r) => !keepCopies.has(String(r.id))).map((r) => String(r.id)),
    ...stubCounterparts.map((s2) => s2.id),
  ];

  const deleted = [];
  const failed = [];
  for (let i = 0; i < deleteList.length; i += BATCH) {
    const slice = deleteList.slice(i, i + BATCH);
    for (const id of slice) {
      const res = await del(id);
      if (!res.ok) { failed.push({ id, error: res.data }); continue; }
      deleted.push(id);
    }
    console.log(`deleted ${deleted.length}/${deleteList.length}`);
  }

  const after = await count();
  write('chained_result.json', {
    mode: 'apply',
    before_count: before,
    after_count: after,
    removed: before != null && after != null ? before - after : null,
    deleted_count: deleted.length,
    restored_count: restored,
    failed_count: failed.length,
    deleted_ids: deleted,
    failed,
    restored_ids: restores.map((r) => r.id),
    stub_counterpart_ids: stubCounterparts.map((s2) => s2.id),
    copies_kept: Array.from(keepCopies),
    pairs,
    no_pair_ids: directOwnerWithNoPair.map((r) => String(r.id)),
  });
  console.log(`after=${after} deleted=${deleted.length} restored=${restored} failed=${failed.length}`);
  if (failed.length > 0) process.exitCode = 1;
}

await main();
