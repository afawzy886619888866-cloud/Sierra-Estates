/**
 * lib/rag/docs.ts — document RAG for Sierra Estates (migration 066).
 *
 * What this adds: the company's own procedures and manuals are searchable next to
 * the inventory. Inventory retrieval already exists (listings.embedding_768,
 * match_listings_gemini, match_properties_hybrid) and is untouched.
 *
 * One embedding model in the house: the same gemini-embedding-001 at 768 dims that
 * /api/internal/rag-search already uses, so a document chunk and a listing live in
 * the same space and the same threshold language.
 *
 * §21: with no Gemini key this degrades to lexical-only and says so. It never
 * writes a zero vector and never invents a match.
 */

import { getSupabaseAdmin } from '@sierra-estates/db';
import { GEMINI_EMBEDDING_MODEL, GEMINI_EMBEDDING_DIMENSIONS, isGeminiEmbeddingConfigured } from '@/lib/server/gemini-embeddings';

export type DocChunk = { section: string; ordinal: number; content: string };

export type DocHit = {
    doc_id: string;
    doc_title: string;
    doc_url: string | null;
    section: string | null;
    content: string;
    similarity: number | null;
    lexical: number;
    score: number;
};

// ─────────────────────────────────────────────────────────────── text folding

const TASHKEEL = /[\u064B-\u0652\u0670\u0640]/g;

/**
 * Folds the Arabic variants that make one word look like two to Postgres:
 * alef forms, alef maqsura, ta marbuta, hamza carriers, tashkeel.
 * Applied on the way in and on the query, so the lexical arm compares like with like.
 */
export function normalizeArabic(input: string): string {
    return input
        .normalize('NFKC')
        .replace(TASHKEEL, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/ؤ/g, 'و')
        .replace(/ئ/g, 'ي')
        .toLowerCase();
}

/** Light stemming: "تتكوّد" and "تكويدها" have to meet in the middle. */
export function stemArabic(word: string): string {
    let w = word;
    for (const p of ['وال', 'بال', 'كال', 'فال', 'ال', 'و', 'ب', 'ل', 'ف', 'ك']) {
        if (w.startsWith(p) && w.length - p.length >= 3) { w = w.slice(p.length); break; }
    }
    for (const v of ['ي', 'ت', 'ن', 'ا']) {
        if (w.startsWith(v) && w.length - 1 >= 4) { w = w.slice(1); break; }
    }
    for (const s of ['ها', 'هم', 'ات', 'ين', 'ون', 'يه', 'ه', 'ي', 'ا']) {
        if (w.endsWith(s) && w.length - s.length >= 3) { w = w.slice(0, -s.length); break; }
    }
    return w;
}

export function normalizeForSearch(text: string): string {
    return normalizeArabic(text).split(/\s+/).map(stemArabic).join(' ');
}

/** The gateway refuses raw phone numbers; a document chunk must not smuggle one in. */
export function redactPhones(text: string): string {
    return text.replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, '[رقم محجوب]');
}

// ────────────────────────────────────────────────────────────────── chunking

// "3. مين بيرد", "12. الحدود الزمنية", "أولاً: الافتتاحية" all start a section.
const SECTION_HEADING =
    /^\s*(?:\d{1,2}\s*[.)\-]|(?:أولاً|ثانياً|ثالثاً|رابعاً|خامساً|سادساً|سابعاً|ثامناً|تاسعاً|عاشراً))/;

/**
 * Section-aware chunking. This is not cosmetic: with fixed-size chunks the row
 * "عدد الوحدات في العرض الأول | 2 إلى 3 وحدات بالكود والسعر" was cut away from its
 * question and stopped being retrievable. Keeping a section whole fixed it.
 */
export function chunkDocument(text: string, maxChars = 1600, minChars = 120): DocChunk[] {
    const lines = text.split('\n');

    let start = 0;
    for (let i = 0; i < lines.length; i++) {
        if (SECTION_HEADING.test(lines[i])) { start = i; break; }
    }

    const sections: string[] = [];
    let current: string[] = [];
    for (const line of lines.slice(start)) {
        const size = current.join('\n').length;
        if (SECTION_HEADING.test(line) && current.length > 0 && size > minChars) {
            sections.push(current.join('\n'));
            current = [line];
        } else {
            current.push(line);
        }
    }
    if (current.length > 0) sections.push(current.join('\n'));

    const chunks: DocChunk[] = [];
    let ordinal = 0;
    for (const raw of sections) {
        let section = raw.replace(/\n{2,}/g, '\n').trim();
        while (section.length > maxChars) {
            let cut = section.lastIndexOf('\n', maxChars);
            if (cut < maxChars * 0.4) cut = maxChars;
            chunks.push({ section: headingOf(section), ordinal: ordinal++, content: section.slice(0, cut).trim() });
            section = section.slice(cut).trim();
        }
        if (section.length >= minChars) {
            chunks.push({ section: headingOf(section), ordinal: ordinal++, content: section });
        }
    }
    return chunks;
}

function headingOf(section: string): string {
    return section.split('\n')[0].slice(0, 120);
}

// ───────────────────────────────────────────────────────────────── embedding

const EMBED_BATCH = 16;

/**
 * Document-side embeddings. taskType matters: RETRIEVAL_DOCUMENT for chunks,
 * RETRIEVAL_QUERY for questions. If gemini-embeddings.ts grows a taskType
 * parameter, delete this and call that instead.
 */
async function embedDocuments(texts: string[], apiKey: string): Promise<(number[] | null)[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBEDDING_MODEL}:batchEmbedContents?key=${apiKey}`;
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            requests: texts.map((text) => ({
                model: `models/${GEMINI_EMBEDDING_MODEL}`,
                content: { parts: [{ text }] },
                taskType: 'RETRIEVAL_DOCUMENT',
                outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS,
            })),
        }),
    });
    if (!res.ok) throw new Error(`embed ${res.status}: ${await res.text()}`);
    const json = (await res.json()) as { embeddings: { values: number[] }[] };
    return json.embeddings.map((e) => e.values);
}

// ────────────────────────────────────────────────────────────────── ingestion

async function sha256(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type IngestResult = { docId: string; title: string; chunks: number; embedded: boolean; skipped?: string };

export async function ingestDocument(doc: {
    docId: string;
    title: string;
    url?: string;
    text: string;
}): Promise<IngestResult> {
    const supabase = getSupabaseAdmin();
    const checksum = await sha256(doc.text);

    const { data: existing } = await supabase
        .from('doc_chunks')
        .select('checksum')
        .eq('doc_id', doc.docId)
        .limit(1);

    if (existing && existing.length > 0 && existing[0].checksum === checksum) {
        return { docId: doc.docId, title: doc.title, chunks: 0, embedded: true, skipped: 'unchanged' };
    }

    const chunks = chunkDocument(doc.text);
    const apiKey = process.env.GEMINI_API_KEY ?? '';
    const embeddable = isGeminiEmbeddingConfigured() && Boolean(apiKey);

    // Replace the document's chunks in one shot: delete then insert keeps ordinals honest.
    await supabase.from('doc_chunks').delete().eq('doc_id', doc.docId);

    let embedded = false;
    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
        const batch = chunks.slice(i, i + EMBED_BATCH);
        const vectors = embeddable
            ? await embedDocuments(batch.map((c) => `${doc.title}\n${c.content}`), apiKey)
            : batch.map(() => null);
        if (embeddable) embedded = true;

        const rows = batch.map((c, j) => ({
            doc_id: doc.docId,
            doc_title: doc.title,
            doc_url: doc.url ?? null,
            section: c.section,
            ordinal: c.ordinal,
            content: c.content,
            content_norm: normalizeForSearch(c.content),
            embedding_768: vectors[j],
            checksum,
        }));

        const { error } = await supabase.from('doc_chunks').insert(rows);
        if (error) throw new Error(`insert doc_chunks: ${error.message}`);
    }

    return { docId: doc.docId, title: doc.title, chunks: chunks.length, embedded };
}

// ──────────────────────────────────────────────────────────────────── reading

/** Retrieval for the agent. Lexical-only when there is no key, and it says which it used. */
export async function searchDocuments(query: string, k = 4): Promise<DocHit[]> {
    const supabase = getSupabaseAdmin();
    const apiKey = process.env.GEMINI_API_KEY ?? '';
    const withVectors = isGeminiEmbeddingConfigured() && Boolean(apiKey);

    let embedding: number[] | null = null;
    if (withVectors) {
        const [vector] = await embedDocuments([query], apiKey);
        embedding = vector ?? null;
    }

    const { data, error } = await supabase.rpc('match_doc_chunks', {
        p_query_text: normalizeForSearch(query),
        p_query_embedding: embedding,
        p_match_count: k,
        p_min_similarity: 0.2,
    });
    if (error) throw new Error(`match_doc_chunks: ${error.message}`);
    return (data ?? []) as DocHit[];
}

/**
 * The block the OpenClaw gateway prepends next to the Soul memory.
 * Three chunks, phone numbers redacted, each labelled so the agent can cite it.
 */
export async function buildDocsContext(query: string, k = 3): Promise<string> {
    const hits = await searchDocuments(query, k);
    if (hits.length === 0) return '';
    const blocks = hits.map(
        (h, i) => `[${i + 1}] ${h.doc_title} · ${h.section ?? ''}\n${redactPhones(h.content)}`,
    );
    return `مقتطفات من مستندات الشركة (استخدمها لو لها علاقة بالسؤال، واذكر اسم المستند):\n\n${blocks.join('\n\n')}`;
}
