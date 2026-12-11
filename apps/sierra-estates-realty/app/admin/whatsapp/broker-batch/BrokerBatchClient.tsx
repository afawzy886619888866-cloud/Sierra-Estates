'use client';

import React, { useMemo, useState } from 'react';

interface Row {
  phone: string;
  body: string;
}

const SENT_KEY = 'broker-batch-sent-v1';
const CONFIRM_PHRASE = 'SEND_APPROVED_BROKER_MESSAGES';
const PER_CALL = 3;
const PAUSE_MS = 25000;

/** Minimal RFC4180 CSV parser (quoted fields, doubled quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function readSent(): string[] {
  try { return JSON.parse(localStorage.getItem(SENT_KEY) || '[]'); } catch { return []; }
}

export default function BrokerBatchClient() {
  const [tokenInput, setTokenInput] = useState('');
  const [tokenMsg, setTokenMsg] = useState('');
  const [armMsg, setArmMsg] = useState('');
  const arm = async (minutes: number) => {
    const res = await fetch('/api/admin/whatsapp/agent-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ armMinutes: minutes }),
    });
    const j = await res.json().catch(() => ({}));
    setArmMsg(j.success ? (j.armedUntil ? `Live sending ARMED until ${new Date(j.armedUntil).toLocaleTimeString()}` : 'Live sending OFF') : `Error: ${j.error || res.status}`);
  };
  const saveToken = async () => {
    const res = await fetch('/api/admin/whatsapp/agent-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenInput }),
    });
    const j = await res.json().catch(() => ({}));
    setTokenMsg(j.success ? 'Token saved.' : `Error: ${j.error || res.status}`);
    if (j.success) setTokenInput('');
  };
  const [rows, setRows] = useState<Row[]>([]);
  const [approved, setApproved] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sent = useMemo(() => new Set(readSent()), [log]);
  const pending = rows.filter((r) => !sent.has(r.phone.replace(/\D/g, '')));

  const onFile = async (f: File | undefined) => {
    setError(''); setRows([]); setApproved(false);
    if (!f) return;
    const table = parseCsv(await f.text());
    const head = (table[0] || []).map((h) => h.toLowerCase());
    const pi = head.findIndex((h) => h.includes('phone'));
    const bi = head.findIndex((h) => h.includes('message') || h.includes('body'));
    if (pi < 0 || bi < 0) { setError('CSV needs a phone column and a message column.'); return; }
    const out: Row[] = [];
    const seen = new Set<string>();
    for (const r of table.slice(1)) {
      const phone = (r[pi] || '').trim();
      const body = (r[bi] || '').trim();
      const d = phone.replace(/\D/g, '');
      if (d.length < 8 || !body || seen.has(d)) continue;
      seen.add(d);
      out.push({ phone, body });
    }
    setRows(out);
  };

  const call = async (items: Row[], live: boolean) => {
    const res = await fetch('/api/admin/whatsapp/broker-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, ...(live ? { confirm: CONFIRM_PHRASE } : {}) }),
    });
    return res.json();
  };

  const dryRun = async () => {
    setBusy(true);
    try {
      const j = await call(pending.slice(0, PER_CALL), false);
      setLog((l) => [...l, j.dryRun ? `Dry run OK (${j.wouldSend?.length} items checked). Nothing sent.` : `Error: ${j.error}`]);
    } finally { setBusy(false); }
  };

  const sendAll = async () => {
    if (!approved || busy) return;
    setBusy(true);
    try {
      const queue = [...pending];
      while (queue.length) {
        const chunk = queue.splice(0, PER_CALL);
        const j = await call(chunk, true);
        for (const r of j.results || []) {
          if (r.ok) {
            const s = readSent(); s.push(String(r.phone).replace(/\D/g, ''));
            localStorage.setItem(SENT_KEY, JSON.stringify(s));
          }
          setLog((l) => [...l, `${r.phone}: ${r.ok ? 'sent' : 'FAILED ' + (r.error || '')}`]);
        }
        if (!j.results) { setLog((l) => [...l, `Stopped: ${j.error || 'unknown error'}`]); break; }
        if (queue.length) await new Promise((r) => setTimeout(r, PAUSE_MS));
      }
    } finally { setBusy(false); }
  };

  return (
    <main style={{ position: 'relative', zIndex: 5, padding: 24, maxWidth: 900, margin: '24px auto', color: '#1b2f4b', background: '#ffffff', border: '1px solid #dce1ea', borderRadius: 16, boxShadow: '0 10px 30px -20px rgba(8,21,38,.35)', fontSize: 15, lineHeight: 1.5 }} dir="ltr">
      <style>{`.bb button{padding:8px 16px;border-radius:999px;border:1px solid #c68b58;background:#c68b58;color:#fff;font-weight:600;cursor:pointer;margin-right:8px}.bb button:disabled{opacity:.45;cursor:not-allowed}.bb input[type=password]{padding:8px 10px;border:1px solid #c5ccd8;border-radius:8px;margin-right:8px}.bb h1,.bb h3{color:#1b2f4b;margin:8px 0}`}</style>
      <div className="bb"><h1>Broker batch send</h1>
      <p>Upload the Broker_Messages_Final sheet as CSV (File, Download, CSV). Each broker gets their own approved message through the WhatsApp gateway. Nothing is sent until you tick the box and press Send.</p>
      <section style={{ margin: '16px 0', padding: 14, border: '1px solid #dce1ea', borderRadius: 12, background: '#f7f9fc' }}>
        <h3>Agent token (one time)</h3>
        <p>Paste the token you copied from the vault link. Only a hash is stored.</p>
        <input type="password" autoComplete="off" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} style={{ width: '70%' }} />
        <button disabled={tokenInput.trim().length < 32} onClick={saveToken}>Save token</button>
        <p>{tokenMsg}</p>
        <h3>Allow the agent to send (30 minutes)</h3>
        <p>Off by default. Press only when you have told the assistant "send". It turns itself off.</p>
        <button onClick={() => arm(30)}>Arm for 30 minutes</button> <button onClick={() => arm(0)}>Turn off</button>
        <p>{armMsg}</p>
      </section>
      <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} />
      {error && <p style={{ color: '#ff8080' }}>{error}</p>}
      {rows.length > 0 && (
        <>
          <p>{rows.length} brokers loaded, {pending.length} not sent yet.</p>
          <ol>
            {rows.slice(0, 50).map((r) => (
              <li key={r.phone}>{r.phone} ({r.body.length} chars){sent.has(r.phone.replace(/\D/g, '')) ? ' already sent' : ''}</li>
            ))}
          </ol>
          <button disabled={busy || pending.length === 0} onClick={dryRun}>Dry run (sends nothing)</button>
          <label style={{ display: 'block', margin: '12px 0' }}>
            <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> I approve sending these {pending.length} messages exactly as written in the sheet.
          </label>
          <button disabled={!approved || busy || pending.length === 0} onClick={sendAll}>Send {pending.length} messages</button>
        </>
      )}
      <pre style={{ whiteSpace: 'pre-wrap' }}>{log.join('\n')}</pre>
      </div>
    </main>
  );
}
