/**
 * GET /api/admin/inquiries          (manager+)
 *   → Inquiry[]
 * PUT /api/admin/inquiries?id=...   (manager+)
 *   body: Partial<Inquiry>
 *   → { ok: true }
 *
 * Backed by public.inquiries. `Inquiry.type` is stored as `property_type`
 * (`type` alone is too generic for a column), so it is translated in both
 * directions here and the API shape is unchanged.
 */
import { NextResponse } from "next/server";
import { listRecords, updateRecord, insertRecord, type RecordData } from "@sierra-estates/db";
import { requireRole } from "@/lib/auth";
import { verifyRequest, verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';

async function checkAuth(request: Request) {
  const auth = await verifyRequest(request as import('next/server').NextRequest);
  if (auth.authenticated && auth.method === 'secret-key') return null;
  const adminAuth = await verifyAdminRequest(request as import('next/server').NextRequest);
  if (adminAuth.authenticated) return null;
  return unauthorizedResponse();
}



export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rowToInquiry(row: RecordData): Record<string, unknown> {
  const { propertyType, ...rest } = row as Record<string, unknown>;
  return { ...rest, type: propertyType };
}

export async function GET(req: Request) {
  const __authError = await checkAuth(req);
  if (__authError) return __authError;
  try {
    await requireRole(req, "manager");
  } catch (err) {
    if (process.env.NODE_ENV !== "production" && process.env.ENABLE_AUTHENTICATION === "false") {
      // Local development bypass
    } else if (err instanceof Response) {
      return err;
    } else {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    // database-design: select only required columns and order by indexed created_at
    // listing_id (migration 20261211_063): the unit the inquiry was submitted
    // from — NULL for general inquiries and all pre-migration rows. Consumed
    // by the demand console to answer "which units are most requested".
    const SELECT_WITH_UNIT =
      "id,name,phone,email,mode,property_type,budget,status,source,notes,zone,assigned_to,listing_id,created_at,updated_at";
    const SELECT_BASE =
      "id,name,phone,email,mode,property_type,budget,status,source,notes,zone,assigned_to,created_at,updated_at";
    const query = { orderBy: { column: "created_at", ascending: false }, limit: 200 };
    let rows: RecordData[];
    try {
      rows = await listRecords("inquiries", { ...query, select: SELECT_WITH_UNIT });
    } catch (unitColErr) {
      // Deploy-before-migration guard (same doctrine as /api/inquiries): until
      // 20261211_063 is applied PostgREST rejects the unknown column
      // (PGRST204 / 42703). Drop the reference and serve the listing without
      // it rather than failing the whole admin console.
      const msg = String((unitColErr as { message?: string })?.message ?? unitColErr);
      if (/listing_id|PGRST204|42703/i.test(msg)) {
        rows = await listRecords("inquiries", { ...query, select: SELECT_BASE });
      } else {
        throw unitColErr;
      }
    }
    return NextResponse.json(rows.map(rowToInquiry));
  } catch (err) {
    console.error("[admin/inquiries] Supabase read failed:", err);
    return NextResponse.json(
      { error: "Failed to read inquiries from database", details: (err as Error)?.message },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  const __authError = await checkAuth(req);
  if (__authError) return __authError;
  const sess = await requireRole(req, "manager");
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const patch = await req.json().catch(() => ({}));

  const { type, ...rest } = patch as Record<string, unknown>;
  const update: RecordData = {
    ...rest,
    updatedAt: new Date().toISOString(),
    updatedBy: sess.uid,
  };
  if (type !== undefined) update.propertyType = type;

  const updated = await updateRecord("inquiries", id, update);
  if (!updated) {
    console.warn(`[admin/inquiries] no inquiry row for id ${String(id).replace(/[\r\n]/g, '')}; update skipped`);
  }

  // Write audit log
  await insertRecord("audit_logs", {
    actorUid: sess.uid,
    actorEmail: sess.email,
    action: "inquiry.update",
    target: `inquiries/${id}`,
    after: patch,
    createdAt: new Date().toISOString(),
  });

  return NextResponse.json({ ok: true });
}
