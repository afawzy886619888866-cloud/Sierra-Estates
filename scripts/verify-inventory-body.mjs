#!/usr/bin/env node
/** Explicit operator-run public inventory body check. Never run as a cron. */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
const origin = process.env.INVENTORY_VERIFY_ORIGIN;
if (!origin || !/^https?:\/\//.test(origin)) throw new Error('Set INVENTORY_VERIFY_ORIGIN to the authorized environment');
const output = process.env.INVENTORY_VERIFY_OUTPUT || '/tmp/inventory-body-evidence.json';
const run = process.env.INVENTORY_VERIFY_RUN || 'manual';
const evidence = { origin, startedAt: new Date().toISOString(), snapshotConsistent: false, pages: [], complete: false, uniqueObserved: 0 };
const codes = new Set(); const visited = new Set(); let cursor = null;
try {
  do {
    const url = new URL('/api/inventory/v2', origin);
    url.searchParams.set('pageSize', '50'); url.searchParams.set('verification', run);
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    const bytes = Buffer.from(await response.arrayBuffer());
    const measured = response.headers.get('x-inventory-body-bytes');
    const page = { number: evidence.pages.length + 1, status: response.status, expectedBytes: measured, receivedBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ray: response.headers.get('cf-ray'), contentEncoding: response.headers.get('content-encoding') };
    evidence.pages.push(page);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // fetch decompression occurs before arrayBuffer; the application header
    // measures UTF-8 JSON, unlike compressed Content-Length on the wire.
    if (!measured || !/^\d+$/.test(measured) || Number(measured) !== bytes.length) throw new Error('Complete-body byte check failed');
    const data = JSON.parse(bytes.toString('utf8'));
    if (data.endOfPage !== 'inventory-v2-complete' || data.schemaVersion !== 2 || data.source !== 'supabase' || !Array.isArray(data.units) || data.traversalComplete !== (data.nextCursor === null)) throw new Error('Envelope/end-marker check failed');
    page.units = data.units.length; page.completeBody = true;
    for (const unit of data.units) codes.add(String(unit.code || unit.id).trim().toUpperCase());
    if (data.nextCursor && visited.has(data.nextCursor)) throw new Error('Repeated cursor');
    cursor = data.nextCursor; if (cursor) visited.add(cursor);
    evidence.uniqueObserved = codes.size;
    console.log(JSON.stringify({ page: page.number, bytes: bytes.length, uniqueObserved: codes.size, more: Boolean(cursor) }));
  } while (cursor);
  evidence.complete = true;
} catch (error) { evidence.error = error.message; process.exitCode = 1; }
finally { evidence.endedAt = new Date().toISOString(); await writeFile(output, JSON.stringify(evidence, null, 2), { mode: 0o600 }); console.log(JSON.stringify({ complete: evidence.complete, pages: evidence.pages.length, uniqueObserved: evidence.uniqueObserved, error: evidence.error, evidencePath: output })); }
