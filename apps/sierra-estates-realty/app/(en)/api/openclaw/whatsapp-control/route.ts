import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerSecret } from '@/lib/server/agent-bearer';
import {
  buildWhatsAppCatalogDeck,
  createClientOrderFromWhatsApp,
  dispatchCatalogMediaToWhatsApp,
  runLiveInventoryAudit,
  searchEligibleCatalogUnits,
  sendGroundedWhatsAppReply,
  syncOpenClawUnifiedMemory,
  updateListingImagesNonDestructive,
} from '@/lib/server/openclaw-whatsapp-tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/openclaw/whatsapp-control
 * Unified, bearer-authenticated operational endpoint for OpenClaw:
 *   - share_units     : query eligible listings + send text & R2 photos on WhatsApp
 *   - create_catalog  : build a curated multi-unit catalog (and optionally send it)
 *   - take_order      : capture client requirement / viewing / reservation in Supabase
 *   - update_images   : add / set_cover / reorder / archive listing photos (non-destructive)
 *   - inventory_audit : run live database-sourced inventory counts + save to unified_memory
 *   - reply_client    : send opt-out-checked, sanitized reply pinned to sessionId
 */
export async function POST(req: NextRequest) {
  const denied = verifyBearerSecret(req, 'openclaw-whatsapp-control');
  if (denied) return denied;

  let body: Record<string, any>;
  try {
    body = (await req.json()) as Record<string, any>;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }

  const action = String(body.action || '').trim().toLowerCase();

  try {
    if (action === 'share_units' || action === 'create_catalog') {
      const rows = await searchEligibleCatalogUnits({
        compound: typeof body.compound === 'string' ? body.compound : undefined,
        dealType: typeof body.dealType === 'string' ? body.dealType : undefined,
        maxPrice: typeof body.maxPrice === 'number' ? body.maxPrice : undefined,
        minArea: typeof body.minArea === 'number' ? body.minArea : undefined,
        bedrooms: typeof body.bedrooms === 'number' ? body.bedrooms : undefined,
        limit: typeof body.limit === 'number' ? body.limit : 5,
      });

      const deck = buildWhatsAppCatalogDeck(rows, {
        title: typeof body.title === 'string' ? body.title : undefined,
        lang: body.lang === 'en' ? 'en' : 'ar',
        maxUnits: typeof body.limit === 'number' ? body.limit : 5,
      });

      let textDispatch: { ok: boolean; sid?: string; error?: string } | null = null;
      let mediaDispatch: { ok: boolean; sentCount: number; attempted: number; errors: string[] } | null = null;

      if (body.send === true || action === 'share_units') {
        const toPhone = String(body.toPhone || '').trim();
        const sessionId = String(body.sessionId || '').trim();
        if (!toPhone || !sessionId) {
          return NextResponse.json(
            { ok: false, error: 'toPhone and sessionId are required to dispatch on WhatsApp' },
            { status: 400 },
          );
        }
        textDispatch = await sendGroundedWhatsAppReply({
          toPhone,
          text: deck.summaryText,
          sessionId,
        });
        if (textDispatch.ok && body.includePhotos !== false && deck.mediaItems.length > 0) {
          mediaDispatch = await dispatchCatalogMediaToWhatsApp(toPhone, deck.mediaItems, sessionId);
        }
      }

      const ok = textDispatch ? textDispatch.ok : true;
      return NextResponse.json(
        { ok, action, deck, textDispatch, mediaDispatch },
        { status: ok ? 200 : 502 },
      );
    }

    if (action === 'take_order') {
      const orderType = body.orderType;
      if (!['requirement', 'viewing', 'reservation'].includes(orderType)) {
        return NextResponse.json(
          { ok: false, error: 'orderType must be requirement | viewing | reservation' },
          { status: 400 },
        );
      }
      const res = await createClientOrderFromWhatsApp({
        clientPhone: String(body.clientPhone || ''),
        clientName: typeof body.clientName === 'string' ? body.clientName : undefined,
        orderType,
        unitCode: typeof body.unitCode === 'string' ? body.unitCode : undefined,
        compound: typeof body.compound === 'string' ? body.compound : undefined,
        dealType: body.dealType === 'rent' || body.dealType === 'sale' ? body.dealType : undefined,
        budgetMax: typeof body.budgetMax === 'number' ? body.budgetMax : undefined,
        bedrooms: typeof body.bedrooms === 'number' ? body.bedrooms : undefined,
        preferredDate: typeof body.preferredDate === 'string' ? body.preferredDate : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    if (action === 'update_images') {
      const imgAction = body.imageAction;
      if (!['add', 'set_cover', 'reorder', 'archive'].includes(imgAction)) {
        return NextResponse.json(
          { ok: false, error: 'imageAction must be add | set_cover | reorder | archive' },
          { status: 400 },
        );
      }
      const res = await updateListingImagesNonDestructive({
        code: String(body.code || ''),
        action: imgAction,
        url: typeof body.url === 'string' ? body.url : undefined,
        urls: Array.isArray(body.urls) ? body.urls : undefined,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    if (action === 'inventory_audit') {
      const res = await runLiveInventoryAudit();
      return NextResponse.json(res, { status: res.ok ? 200 : 500 });
    }

    if (action === 'reply_client') {
      const res = await sendGroundedWhatsAppReply({
        toPhone: String(body.toPhone || ''),
        text: String(body.text || ''),
        sessionId: String(body.sessionId || ''),
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 502 });
    }

    if (action === 'memory_sync') {
      const mode = body.mode === 'write' ? 'write' : 'read';
      const res = await syncOpenClawUnifiedMemory({
        mode,
        key: typeof body.key === 'string' ? body.key : undefined,
        value: body.value,
        clientPhone: typeof body.clientPhone === 'string' ? body.clientPhone : undefined,
        limit: typeof body.limit === 'number' ? body.limit : undefined,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    return NextResponse.json(
      { ok: false, error: `unknown_action:${action}` },
      { status: 400 },
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'openclaw_whatsapp_control_failed' },
      { status: 500 },
    );
  }
}
