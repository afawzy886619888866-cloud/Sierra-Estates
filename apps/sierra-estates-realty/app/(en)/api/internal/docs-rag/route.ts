/**
 * POST /api/internal/docs-rag — ingest and query the company's own documents.
 * (X-SBR-SECRET-KEY gated in production by proxy.ts, same as /api/internal/rag-search.)
 *
 *   GET                                   → what is indexed, and whether embeddings are live
 *   POST { action: 'ingest', docId, title, text, url? }      → index a document body
 *   POST { action: 'ingest-drive', docId, title? }           → pull it from Drive first
 *   POST { action: 'query', query, k? }                      → retrieval with citations
 *
 * Deliberately separate from /api/internal/rag-search: that route owns inventory
 * vectors on listings, this one owns document chunks. Neither changes the other.
 */

import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { isGeminiEmbeddingConfigured, GEMINI_EMBEDDING_MODEL, GEMINI_EMBEDDING_DIMENSIONS } from '@/lib/server/gemini-embeddings';
import { buildDocsContext, ingestDocument, searchDocuments } from '@/lib/rag/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Google Docs export as plain text. Needs GOOGLE_CLIENT_ID / _SECRET / _REFRESH_TOKEN on the worker. */
async function exportDriveText(docId: string): Promise<{ title: string; text: string }> {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
        throw new Error('missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN');
    }
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: GOOGLE_CLIENT_ID,
            client_secret: GOOGLE_CLIENT_SECRET,
            refresh_token: GOOGLE_REFRESH_TOKEN,
            grant_type: 'refresh_token',
        }),
    });
    if (!tokenRes.ok) throw new Error(`google token ${tokenRes.status}`);
    const { access_token } = (await tokenRes.json()) as { access_token: string };

    const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${docId}?fields=name&supportsAllDrives=true`, {
        headers: { authorization: `Bearer ${access_token}` },
    });
    if (!meta.ok) throw new Error(`drive meta ${meta.status}`);
    const { name } = (await meta.json()) as { name: string };

    const body = await fetch(`https://www.googleapis.com/drive/v3/files/${docId}/export?mimeType=text/plain&supportsAllDrives=true`, {
        headers: { authorization: `Bearer ${access_token}` },
    });
    if (!body.ok) throw new Error(`drive export ${body.status}`);
    return { title: name, text: await body.text() };
}

export async function GET() {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from('doc_rag_corpus').select('*');
    return NextResponse.json({
        endpoint: '/api/internal/docs-rag',
        model: GEMINI_EMBEDDING_MODEL,
        dimensions: GEMINI_EMBEDDING_DIMENSIONS,
        embeddingsConfigured: isGeminiEmbeddingConfigured(),
        documents: error ? [] : data,
        error: error?.message,
    });
}

export async function POST(req: Request) {
    let body: { action?: string; docId?: string; title?: string; text?: string; url?: string; query?: string; k?: number };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
    }

    try {
        if (body.action === 'query') {
            if (!body.query) return NextResponse.json({ error: 'query required' }, { status: 400 });
            const hits = await searchDocuments(body.query, Math.min(body.k ?? 6, 12));
            return NextResponse.json({
                query: body.query,
                count: hits.length,
                context: await buildDocsContext(body.query, 3),
                hits,
            });
        }

        if (body.action === 'ingest') {
            if (!body.docId || !body.text) return NextResponse.json({ error: 'docId and text required' }, { status: 400 });
            const result = await ingestDocument({
                docId: body.docId,
                title: body.title ?? body.docId,
                url: body.url,
                text: body.text,
            });
            return NextResponse.json(result);
        }

        if (body.action === 'ingest-drive') {
            if (!body.docId) return NextResponse.json({ error: 'docId required' }, { status: 400 });
            const doc = await exportDriveText(body.docId);
            const result = await ingestDocument({
                docId: body.docId,
                title: body.title ?? doc.title,
                url: `https://docs.google.com/document/d/${body.docId}/edit`,
                text: doc.text,
            });
            return NextResponse.json(result);
        }

        return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
}
