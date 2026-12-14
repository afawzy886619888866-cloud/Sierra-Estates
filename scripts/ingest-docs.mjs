#!/usr/bin/env node
// scripts/ingest-docs.mjs — index the company documents once.
//
//   SBR_SECRET_KEY=... node scripts/ingest-docs.mjs
//   SBR_SECRET_KEY=... SIERRA_APP_URL=https://sierra-estates.net node scripts/ingest-docs.mjs
//
// Calls POST /api/internal/docs-rag with action=ingest-drive for each document id
// below. Idempotent: a document whose text has not changed is skipped by checksum,
// so re-running costs one Drive export and no embeddings.

import process from 'node:process';

const BASE = (process.env.SIERRA_APP_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const SECRET = process.env.SBR_SECRET_KEY;
if (!SECRET) {
    console.error('SBR_SECRET_KEY is required');
    process.exit(1);
}

// The six documents that carry the operating rules. Add ids as they change.
const DOCS = [
    { id: '1QLSRVZKo2DM261Ijl2XmWdpxpEA4xyTi1bYvXRBAUM4', title: 'المرجع التشغيلي الموحد — ميثاق الأخلاقيات والسياسات' },
    { id: '1oHx_sFu6VCnD8m9WEY1wOsaPqbhWoXKqnO-At1ICRow', title: 'إجراء الرد الأول على واتساب' },
    { id: '1naH1f76CLN1DlJh3aDvFpT1lifmaA2uBkdSrINT-ijA', title: 'إجراء استلام الوحدة وتكويدها' },
    { id: '131IFxrgQuwpiUtsF9uFcBlZl-g419moiovSgoWYMGGo', title: 'دليل مكالمات المبيعات العقارية' },
    { id: '1etXTvl4FUkq8BeoMEGXGh0mm06X_z84LIMG9IY_vNcA', title: 'سكريبت المكالمة' },
    { id: '1jkNNjLyGrWtLfj5f6EZ6Cuzqoo47_wKQX8X2KnGxuzE', title: 'دليل الموظف الشامل' },
];

for (const doc of DOCS) {
    const res = await fetch(`${BASE}/api/internal/docs-rag`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sbr-secret-key': SECRET },
        body: JSON.stringify({ action: 'ingest-drive', docId: doc.id, title: doc.title }),
    });
    const body = await res.json().catch(() => ({}));
    console.log(res.ok ? 'ok  ' : 'FAIL', doc.title, JSON.stringify(body).slice(0, 160));
    if (!res.ok) process.exitCode = 1;
}
