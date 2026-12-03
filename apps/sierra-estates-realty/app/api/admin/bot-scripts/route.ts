import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import {
  LAYLA_SCRIPTS_SEED,
  LAYLA_VALID_CATEGORIES,
  validateLaylaScriptInput,
  type LaylaScriptCategory,
  type LaylaScriptRecord,
} from '@/lib/whatsapp/layla-scripts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CATEGORY_ORDER = [...LAYLA_VALID_CATEGORIES, 'custom'];

function safeSupabase() {
  if (typeof isSupabaseAdminConfigured === 'function' && !isSupabaseAdminConfigured()) return null;
  const sb = getSupabaseAdmin();
  return sb && typeof sb.from === 'function' ? sb : null;
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const sb = safeSupabase();
    const byKey = new Map<string, LaylaScriptRecord>();

    for (const s of LAYLA_SCRIPTS_SEED) {
      byKey.set(s.key, {
        ...s,
        id: null,
        is_active: true,
        updated_at: null,
        seeded: true,
      });
    }

    if (sb) {
      const { data, error } = await sb
        .from('bot_scripts')
        .select('id, key, category, title_ar, trigger_hint, body_ar, is_active, updated_at')
        .order('key', { ascending: true })
        .limit(200);
      if (!error && Array.isArray(data)) {
        for (const r of data as Array<Record<string, unknown>>) {
          const key = String(r.key ?? '');
          if (!key) continue;
          const seedFallback = byKey.get(key);
          byKey.set(key, {
            id: typeof r.id === 'string' ? r.id : null,
            key,
            category: ((r.category as string) || seedFallback?.category || 'intent_reply') as LaylaScriptCategory,
            title_ar: String(r.title_ar ?? seedFallback?.title_ar ?? key),
            trigger_hint: String(r.trigger_hint ?? seedFallback?.trigger_hint ?? ''),
            body_ar: String(r.body_ar ?? seedFallback?.body_ar ?? ''),
            is_active: typeof r.is_active === 'boolean' ? r.is_active : true,
            updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
            seeded: false,
          });
        }
      }
    }

    const bucketMap = new Map<string, LaylaScriptRecord[]>();
    for (const cat of CATEGORY_ORDER) bucketMap.set(cat, []);
    for (const row of byKey.values()) {
      const cat = bucketMap.has(row.category) ? row.category : 'custom';
      bucketMap.get(cat)!.push(row);
    }

    const grouped = Array.from(bucketMap.entries())
      .filter(([, scripts]) => scripts.length > 0)
      .map(([category, scripts]) => ({ category, scripts }));

    return NextResponse.json({ success: true, grouped });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to load bot scripts' },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      key?: string;
      body_ar?: string;
      is_active?: boolean;
      title_ar?: string;
      trigger_hint?: string;
    };

    const key = String(body.key ?? '').trim();
    if (!key) {
      return NextResponse.json({ success: false, error: 'Script key is required' }, { status: 400 });
    }

    const seedItem = LAYLA_SCRIPTS_SEED.find((s) => s.key === key);

    if (body.body_ar !== undefined || body.title_ar !== undefined) {
      const check = validateLaylaScriptInput({
        key,
        title_ar: body.title_ar ?? seedItem?.title_ar,
        body_ar: body.body_ar ?? seedItem?.body_ar ?? '',
      });
      if (check.ok === false) {
        return NextResponse.json({ success: false, error: check.error }, { status: 422 });
      }
    }

    const sb = safeSupabase();
    if (!sb) {
      return NextResponse.json({ success: false, error: 'Supabase not configured' }, { status: 503 });
    }

    const payload: Record<string, unknown> = {
      key,
      category: seedItem?.category ?? 'intent_reply',
      title_ar: body.title_ar !== undefined ? body.title_ar : (seedItem?.title_ar ?? key),
      trigger_hint: body.trigger_hint !== undefined ? body.trigger_hint : (seedItem?.trigger_hint ?? ''),
      body_ar: body.body_ar !== undefined ? body.body_ar.trim() : (seedItem?.body_ar ?? ''),
      ...(typeof body.is_active === 'boolean' ? { is_active: body.is_active } : {}),
      updated_at: new Date().toISOString(),
    };

    const { error } = await sb.from('bot_scripts').upsert(payload, { onConflict: 'key' });
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: `Saved script "${key}"` });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to update bot script' },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      key?: string;
      category?: string;
      title_ar?: string;
      trigger_hint?: string;
      body_ar?: string;
    };

    const sb = safeSupabase();
    if (!sb) {
      return NextResponse.json({ success: false, error: 'Supabase not configured' }, { status: 503 });
    }

    if (body.action === 'reset') {
      const key = String(body.key ?? '').trim();
      const seedItem = LAYLA_SCRIPTS_SEED.find((s) => s.key === key);
      if (!seedItem) {
        return NextResponse.json({ success: false, error: `No official default for "${key}"` }, { status: 404 });
      }
      const { error } = await sb.from('bot_scripts').upsert(
        {
          key: seedItem.key,
          category: seedItem.category,
          title_ar: seedItem.title_ar,
          trigger_hint: seedItem.trigger_hint,
          body_ar: seedItem.body_ar,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' },
      );
      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, message: `Reset "${key}" to official default` });
    }

    if (body.action === 'add') {
      const key = String(body.key ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_');
      const category = (LAYLA_VALID_CATEGORIES as readonly string[]).includes(String(body.category ?? ''))
        ? (body.category as LaylaScriptCategory)
        : 'intent_reply';
      const title_ar = String(body.title_ar ?? '').trim();
      const body_ar = String(body.body_ar ?? '').trim();

      if (!key || body_ar.length < 5) {
        return NextResponse.json({ success: false, error: 'Valid key and script body are required' }, { status: 400 });
      }

      const check = validateLaylaScriptInput({ key, title_ar, body_ar });
      if (check.ok === false) {
        return NextResponse.json({ success: false, error: check.error }, { status: 422 });
      }

      const { error } = await sb.from('bot_scripts').upsert(
        {
          key,
          category,
          title_ar: title_ar || key,
          trigger_hint: String(body.trigger_hint ?? '').trim(),
          body_ar,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' },
      );
      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, message: `Added script "${key}"` });
    }

    return NextResponse.json({ success: false, error: 'Unrecognized action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Action failed' },
      { status: 500 },
    );
  }
}
