import 'server-only';

import crypto from 'node:crypto';
import { getSupabaseAdmin, listRecords, updateRecord, type RecordData } from '@sierra-estates/db';
import { SiteConfig } from '@/lib/config';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { sendMediaViaOpenwaGateway, sendViaOpenwaGateway } from '@/lib/server/twilio-client';
import { isSupabaseStorageUrl, rewriteToR2PublicUrl } from '@/lib/media/r2-media';
import { sanitizeOutboundText } from '@/lib/server/outbound-privacy-firewall';
import { recordActivity } from '@/lib/server/activity-journal';

export interface CatalogUnitItem {
  id: string;
  code: string;
  compound: string;
  dealType: string;
  propertyType: string;
  price: number;
  areaSqm: number | null;
  bedrooms: number | null;
  publicLink: string | null;
  coverPhoto: string | null;
  photos: string[];
}

export interface CatalogMediaItem {
  code: string;
  url: string;
  caption: string;
  publicLink: string | null;
}

export interface WhatsAppCatalogDeck {
  summaryText: string;
  units: CatalogUnitItem[];
  mediaItems: CatalogMediaItem[];
}

const MAX_PHOTOS_PER_DISPATCH = 3;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

function extractVerifiedHttpsPhotos(row: Record<string, unknown>): string[] {
  const candidates: string[] = [];
  const push = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    const rewritten = isSupabaseStorageUrl(trimmed) ? rewriteToR2PublicUrl(trimmed) : trimmed;
    if (rewritten && /^https:\/\//i.test(rewritten)) {
      candidates.push(rewritten);
    }
  };
  if (Array.isArray(row.r2Photos)) row.r2Photos.forEach(push);
  if (Array.isArray(row.photos)) row.photos.forEach(push);
  if (Array.isArray(row.images)) row.images.forEach(push);
  push(row.img);
  return Array.from(new Set(candidates));
}

export function normalizeCatalogUnit(row: Record<string, unknown>): CatalogUnitItem {
  const id = String(row.id || '');
  const code = String(row.code || row.unit_code || row.se_code || id).trim();
  const hasPublicCode = Boolean(code) && !UUID_RE.test(code);
  const publicLink = hasPublicCode ? `${SiteConfig.siteUrl}/u/${encodeURIComponent(code)}` : null;
  const photos = extractVerifiedHttpsPhotos(row);

  return {
    id,
    code,
    compound: String(row.compound || row.location_area || '').trim(),
    dealType: String(row.deal_type || row.dealType || row.mode || 'sale').toLowerCase(),
    propertyType: String(row.property_type || row.propertyType || row.type || 'Unit').trim(),
    price: Number(row.price || 0) || 0,
    areaSqm: Number(row.area_sqm ?? row.areaSqm ?? row.area ?? 0) || null,
    bedrooms: Number(row.bedrooms ?? row.beds ?? 0) || null,
    publicLink,
    coverPhoto: photos[0] ?? null,
    photos,
  };
}

export function buildWhatsAppCatalogDeck(
  rows: Array<Record<string, unknown>>,
  opts: { title?: string; lang?: 'ar' | 'en'; maxUnits?: number } = {},
): WhatsAppCatalogDeck {
  const lang = opts.lang || 'ar';
  const maxUnits = Math.min(Math.max(opts.maxUnits ?? 5, 1), 10);
  const units = rows.map(normalizeCatalogUnit).slice(0, maxUnits);

  if (units.length === 0) {
    return {
      summaryText:
        lang === 'ar'
          ? `لا توجد وحدات متاحة مطابقة حالياً في كتالوج Sierra Estates (${SiteConfig.contact.whatsappLocal}).`
          : `No currently eligible units match those criteria in the Sierra Estates catalog (${SiteConfig.contact.whatsappLocal}).`,
      units: [],
      mediaItems: [],
    };
  }

  const header =
    opts.title ||
    (lang === 'ar'
      ? 'كتالوج وحدات Sierra Estates الموثّق:'
      : 'Sierra Estates Verified Unit Catalog:');

  const lines = units.map((u, i) => {
    const priceStr =
      u.price > 0
        ? `${u.price.toLocaleString('en-US')} ${lang === 'ar' ? 'جنيه' : 'EGP'}`
        : lang === 'ar'
          ? 'السعر عند الطلب'
          : 'Price on request';
    const specs = [
      u.propertyType,
      u.areaSqm ? `${u.areaSqm}${lang === 'ar' ? 'م²' : ' sqm'}` : '',
      u.bedrooms ? `${u.bedrooms} ${lang === 'ar' ? 'غرف' : 'BR'}` : '',
    ]
      .filter(Boolean)
      .join(' • ');
    return [
      `${i + 1}) ${u.code} — ${u.compound} (${specs}) — ${priceStr}`,
      ...(u.publicLink ? [u.publicLink] : []),
    ].join('\n');
  });

  const footer =
    lang === 'ar'
      ? `للمعاينة أو حجز أي وحدة، ابعتلنا كود الوحدة على ${SiteConfig.contact.whatsappLocal}.`
      : `Reply with any unit code to arrange a viewing via ${SiteConfig.contact.whatsappLocal}.`;

  const mediaItems: CatalogMediaItem[] = units
    .filter((u) => Boolean(u.coverPhoto))
    .slice(0, MAX_PHOTOS_PER_DISPATCH)
    .map((u) => {
      const priceStr =
        u.price > 0
          ? `${u.price.toLocaleString('en-US')} ${lang === 'ar' ? 'جنيه' : 'EGP'}`
          : lang === 'ar'
            ? 'السعر عند الطلب'
            : 'Price on request';
      const caption = [
        `${u.code} — ${u.compound}`,
        `${u.propertyType}${u.areaSqm ? ` • ${u.areaSqm}m²` : ''}${u.bedrooms ? ` • ${u.bedrooms} BR` : ''}`,
        priceStr,
        ...(u.publicLink ? [u.publicLink] : []),
      ].join('\n');
      return {
        code: u.code,
        url: u.coverPhoto!,
        caption: sanitizeOutboundText(caption),
        publicLink: u.publicLink,
      };
    });

  return {
    summaryText: sanitizeOutboundText([header, ...lines, footer].join('\n\n')),
    units,
    mediaItems,
  };
}

export async function dispatchCatalogMediaToWhatsApp(
  toPhone: string,
  mediaItems: CatalogMediaItem[],
  sessionId: string,
): Promise<{ ok: boolean; sentCount: number; attempted: number; errors: string[] }> {
  const cleanPhone = normalizeEgyptianPhone(toPhone) || String(toPhone || '').replace(/\D/g, '');
  if (!cleanPhone || !sessionId) {
    return { ok: false, sentCount: 0, attempted: 0, errors: ['missing_phone_or_session'] };
  }

  const gate = await gateOutbound(cleanPhone);
  if (!gate.allowed) {
    return { ok: false, sentCount: 0, attempted: 0, errors: [gate.reason || 'outbound_gate_blocked'] };
  }

  const toSend = mediaItems.slice(0, MAX_PHOTOS_PER_DISPATCH);
  let sentCount = 0;
  const errors: string[] = [];

  for (const item of toSend) {
    const res = await sendMediaViaOpenwaGateway(cleanPhone, item.url, item.caption, sessionId);
    if (res.ok) {
      sentCount += 1;
    } else {
      errors.push(`${item.code}: ${res.error || 'send_failed'}`);
    }
  }

  return {
    ok: sentCount > 0 || toSend.length === 0,
    sentCount,
    attempted: toSend.length,
    errors,
  };
}

export async function searchEligibleCatalogUnits(filters: {
  compound?: string;
  dealType?: string;
  maxPrice?: number;
  minArea?: number;
  bedrooms?: number;
  limit?: number;
}): Promise<Array<Record<string, unknown>>> {
  const client = getSupabaseAdmin() as any;
  if (!client) throw new Error('supabase_unavailable');

  const limit = Math.min(Math.max(filters.limit ?? 5, 1), 15);
  let query = client
    .from('listings')
    .select('id, code, compound, location_area, deal_type, property_type, price, area_sqm, bedrooms, photos, images, img, status, publish_to_client')
    .eq('status', 'available')
    .or('publish_to_client.is.null,publish_to_client.eq.true')
    .gt('price', 0);

  if (filters.compound) {
    query = query.ilike('compound', `%${filters.compound.trim()}%`);
  }
  if (filters.dealType) {
    const dt = filters.dealType.toLowerCase();
    if (dt === 'rent' || dt === 'sale') {
      query = query.eq('deal_type', dt);
    }
  }
  if (filters.maxPrice && filters.maxPrice > 0) {
    query = query.lte('price', filters.maxPrice);
  }
  if (filters.minArea && filters.minArea > 0) {
    query = query.gte('area_sqm', filters.minArea);
  }
  if (filters.bedrooms && filters.bedrooms > 0) {
    query = query.gte('bedrooms', filters.bedrooms);
  }

  const { data, error } = await query.order('updated_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`listings_query_failed:${error.message}`);
  return Array.isArray(data) ? data : [];
}

export async function createClientOrderFromWhatsApp(input: {
  clientPhone: string;
  clientName?: string;
  orderType: 'requirement' | 'viewing' | 'reservation';
  unitCode?: string;
  compound?: string;
  dealType?: 'rent' | 'sale';
  budgetMax?: number;
  bedrooms?: number;
  preferredDate?: string;
  notes?: string;
  sessionId?: string;
}): Promise<{
  ok: boolean;
  referenceCode?: string;
  requestId?: string | null;
  viewingId?: string | null;
  error?: string;
}> {
  const client = getSupabaseAdmin() as any;
  if (!client) return { ok: false, error: 'supabase_unavailable' };

  const normalizedPhone = normalizeEgyptianPhone(input.clientPhone);
  if (!normalizedPhone) return { ok: false, error: 'invalid_client_phone' };

  const nowIso = new Date().toISOString();
  const hashBasis = [
    normalizedPhone,
    input.orderType,
    input.unitCode || '',
    input.compound || '',
    String(input.budgetMax || ''),
    nowIso.slice(0, 10),
  ].join('|');
  const referenceCode = `OC-${crypto.createHash('sha256').update(hashBasis).digest('hex').slice(0, 8).toUpperCase()}`;

  const { data: reqRow, error: reqErr } = await client
    .from('client_requests')
    .insert({
      client_phone: normalizedPhone,
      client_name: input.clientName || null,
      compound: input.compound || null,
      deal_type: input.dealType || null,
      max_budget: input.budgetMax || null,
      bedrooms: input.bedrooms || null,
      notes: [
        `[${referenceCode}]`,
        `type=${input.orderType}`,
        input.unitCode ? `unit=${input.unitCode}` : '',
        input.preferredDate ? `date=${input.preferredDate}` : '',
        input.notes || '',
      ]
        .filter(Boolean)
        .join(' | '),
      source: 'openclaw-whatsapp',
      status: 'open',
      created_at: nowIso,
    })
    .select('id')
    .single();

  if (reqErr) {
    return { ok: false, error: `client_request_insert_failed:${reqErr.message}` };
  }

  let viewingId: string | null = null;
  if (input.orderType === 'viewing' && input.unitCode) {
    const { data: viewRow, error: viewErr } = await client
      .from('viewings')
      .insert({
        client_phone: normalizedPhone,
        client_name: input.clientName || null,
        unit_code: input.unitCode,
        scheduled_at: input.preferredDate || null,
        status: 'pending',
        notes: `OpenClaw WhatsApp viewing request (${referenceCode}) ${input.notes || ''}`.trim(),
        created_at: nowIso,
      })
      .select('id')
      .single();

    if (viewErr) {
      return {
        ok: false,
        referenceCode,
        requestId: reqRow?.id ?? null,
        error: `viewing_insert_failed:${viewErr.message}`,
      };
    }
    viewingId = viewRow?.id ?? null;
  }

  await recordActivity({
    kind: 'inventory',
    channel: 'whatsapp',
    actor: 'openclaw',
    entity: 'client_order',
    entityId: String(reqRow?.id || referenceCode),
    summary: `OpenClaw captured ${input.orderType} order ${referenceCode}`,
    details: {
      referenceCode,
      orderType: input.orderType,
      unitCode: input.unitCode || null,
      compound: input.compound || null,
      sessionId: input.sessionId || null,
    },
    source: 'openclaw/whatsapp-control',
  }).catch(() => undefined);

  return {
    ok: true,
    referenceCode,
    requestId: reqRow?.id ?? null,
    viewingId,
  };
}

export async function updateListingImagesNonDestructive(input: {
  code: string;
  action: 'add' | 'set_cover' | 'reorder' | 'archive';
  url?: string;
  urls?: string[];
}): Promise<{
  ok: boolean;
  code?: string;
  photos?: string[];
  cover?: string | null;
  archivedCount?: number;
  error?: string;
}> {
  const code = String(input.code || '').trim();
  if (!code) return { ok: false, error: 'code_required' };

  let listing: RecordData | null = null;
  for (const column of ['code', 'refId', 'referenceCode', 'id']) {
    const rows = await listRecords('listings', {
      where: [{ column, value: code }],
      limit: 1,
    }).catch(() => [] as RecordData[]);
    if (rows.length > 0) {
      listing = rows[0];
      break;
    }
  }
  if (!listing) return { ok: false, error: 'listing_not_found' };

  const current = extractVerifiedHttpsPhotos(listing as Record<string, unknown>);
  const meta =
    listing.metadata && typeof listing.metadata === 'object' && !Array.isArray(listing.metadata)
      ? { ...(listing.metadata as Record<string, unknown>) }
      : {};
  const archived = Array.isArray(meta.archived_photos)
    ? meta.archived_photos.filter((u): u is string => typeof u === 'string')
    : [];

  let next = current;
  if (input.action === 'add') {
    const incoming = [
      ...(typeof input.url === 'string' ? [input.url] : []),
      ...(Array.isArray(input.urls) ? input.urls : []),
    ]
      .map((u) => u.trim())
      .filter((u) => /^https:\/\//i.test(u));
    if (incoming.length === 0) return { ok: false, error: 'https_url_required' };
    next = Array.from(new Set([...current, ...incoming]));
  } else if (input.action === 'set_cover') {
    const url = String(input.url || '').trim();
    if (!/^https:\/\//i.test(url)) return { ok: false, error: 'https_url_required' };
    next = [url, ...current.filter((u) => u !== url)];
  } else if (input.action === 'reorder') {
    const urls = (input.urls || []).map((u) => u.trim()).filter((u) => /^https:\/\//i.test(u));
    if (urls.length === 0) return { ok: false, error: 'urls_required' };
    next = Array.from(new Set([...urls, ...current.filter((u) => !urls.includes(u))]));
  } else if (input.action === 'archive') {
    const url = String(input.url || '').trim();
    if (!url) return { ok: false, error: 'url_required' };
    next = current.filter((u) => u !== url);
    if (!archived.includes(url)) archived.push(url);
    meta.archived_photos = archived;
  }

  await updateRecord('listings', String(listing.id), {
    photos: next,
    images: next,
    img: next[0] ?? null,
    metadata: meta,
    updatedAt: new Date().toISOString(),
  });

  return {
    ok: true,
    code: String(listing.code || code),
    photos: next,
    cover: next[0] ?? null,
    archivedCount: archived.length,
  };
}

export interface LiveInventoryAuditReport {
  measuredAt: string;
  source: 'public.listings';
  totalAvailable: number;
  publishableWithPhotos: number;
  missingPhotos: number;
  impossibleRentOver400k: number;
  staleOver14Days: number;
  openClientRequests: number;
}

export async function runLiveInventoryAudit(): Promise<{
  ok: boolean;
  report?: LiveInventoryAuditReport;
  error?: string;
}> {
  const client = getSupabaseAdmin() as any;
  if (!client) return { ok: false, error: 'supabase_unavailable' };

  const staleCutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

  const [
    totalAvailableRes,
    withPhotosRes,
    missingPhotosRes,
    impossibleRentRes,
    staleRes,
    openReqRes,
  ] = await Promise.all([
    client.from('listings').select('id', { count: 'exact', head: true }).eq('status', 'available'),
    client
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'available')
      .or('publish_to_client.is.null,publish_to_client.eq.true')
      .not('img', 'is', null)
      .neq('img', ''),
    client
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'available')
      .or('img.is.null,img.eq.'),
    client
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'available')
      .eq('deal_type', 'rent')
      .gt('price', 400000),
    client
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'available')
      .lt('updated_at', staleCutoff),
    client.from('client_requests').select('id', { count: 'exact', head: true }).eq('status', 'open'),
  ]);

  const errors = [
    totalAvailableRes.error,
    withPhotosRes.error,
    missingPhotosRes.error,
    impossibleRentRes.error,
    staleRes.error,
    openReqRes.error,
  ].filter(Boolean);

  if (errors.length > 0) {
    return { ok: false, error: `audit_query_failed:${errors[0].message}` };
  }

  const report: LiveInventoryAuditReport = {
    measuredAt: new Date().toISOString(),
    source: 'public.listings',
    totalAvailable: totalAvailableRes.count ?? 0,
    publishableWithPhotos: withPhotosRes.count ?? 0,
    missingPhotos: missingPhotosRes.count ?? 0,
    impossibleRentOver400k: impossibleRentRes.count ?? 0,
    staleOver14Days: staleRes.count ?? 0,
    openClientRequests: openReqRes.count ?? 0,
  };

  await client
    .from('unified_memory')
    .upsert(
      {
        key: 'openclaw_inventory_audit_latest',
        value: report,
        updated_at: report.measuredAt,
      },
      { onConflict: 'key' },
    )
    .catch(() => undefined);

  return { ok: true, report };
}

export async function sendGroundedWhatsAppReply(input: {
  toPhone: string;
  text: string;
  sessionId: string;
}): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const cleanPhone = normalizeEgyptianPhone(input.toPhone);
  if (!cleanPhone) return { ok: false, error: 'invalid_phone' };
  if (!input.sessionId) return { ok: false, error: 'session_required' };

  const gate = await gateOutbound(cleanPhone);
  if (!gate.allowed) {
    return { ok: false, error: gate.reason || 'outbound_gate_blocked' };
  }

  const safeText = sanitizeOutboundText(input.text);
  const res = await sendViaOpenwaGateway(cleanPhone, safeText, [input.sessionId]);
  if (!res.ok) {
    return { ok: false, error: res.error || 'send_failed' };
  }

  const client = getSupabaseAdmin() as any;
  if (client) {
    const nowIso = new Date().toISOString();
    const { data: row } = await client
      .from('whatsapp_conversations')
      .select('messages')
      .eq('phone_number', cleanPhone.replace(/\D/g, ''))
      .maybeSingle();
    const history = Array.isArray(row?.messages) ? row.messages : [];
    await client.from('whatsapp_conversations').upsert(
      {
        phone_number: cleanPhone.replace(/\D/g, ''),
        last_active: nowIso,
        messages: [...history, { role: 'model', content: safeText, timestamp: nowIso, actor: 'openclaw' }].slice(-200),
      },
      { onConflict: 'phone_number' },
    );
  }

  return { ok: true, sid: res.sid };
}

export async function syncOpenClawUnifiedMemory(input: {
  mode: 'read' | 'write';
  key?: string;
  value?: unknown;
  clientPhone?: string;
  limit?: number;
}): Promise<{ ok: boolean; mode: 'read' | 'write'; data?: unknown; error?: string }> {
  const client = getSupabaseAdmin() as any;
  if (!client) return { ok: false, mode: input.mode, error: 'supabase_unavailable' };

  if (input.mode === 'write') {
    const key = String(input.key || '').trim();
    if (!key) return { ok: false, mode: 'write', error: 'key_required' };
    const nowIso = new Date().toISOString();
    const { error } = await client.from('unified_memory').upsert(
      {
        key,
        value: input.value ?? {},
        updated_at: nowIso,
      },
      { onConflict: 'key' },
    );
    if (error) return { ok: false, mode: 'write', error: `unified_memory_write_failed:${error.message}` };
    return { ok: true, mode: 'write', data: { key, updatedAt: nowIso } };
  }

  // mode === 'read'
  const out: Record<string, unknown> = {};
  if (input.key) {
    const { data, error } = await client
      .from('unified_memory')
      .select('key, value, updated_at')
      .eq('key', input.key.trim())
      .maybeSingle();
    if (error) return { ok: false, mode: 'read', error: `unified_memory_read_failed:${error.message}` };
    out.entry = data ?? null;
  } else {
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
    const { data, error } = await client
      .from('unified_memory')
      .select('key, value, updated_at')
      .order('updated_at', { ascending: false })
      .limit(limit);
    if (error) return { ok: false, mode: 'read', error: `unified_memory_list_failed:${error.message}` };
    out.entries = data ?? [];
  }

  if (input.clientPhone) {
    const normPhone = normalizeEgyptianPhone(input.clientPhone);
    if (normPhone) {
      const { data: cm } = await client
        .from('client_memory')
        .select('phone, preferences, stage, last_cited_unit_codes, updated_at')
        .eq('phone', normPhone)
        .maybeSingle();
      out.clientMemory = cm ?? null;
    }
  }

  return { ok: true, mode: 'read', data: out };
}
