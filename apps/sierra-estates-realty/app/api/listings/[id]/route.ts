/**
 * GET    /api/listings/[id]   (public)
 * PUT    /api/listings/[id]   (manager+)
 * DELETE /api/listings/[id]   (admin) — soft delete (status=archived)
 */
import { NextResponse } from "next/server";
// SEED_LISTINGS intentionally NOT imported (anti-fabrication, Master Rule 5)
import { updateRecord } from "@sierra-estates/db";
import { toListingColumns } from "@/lib/server/listing-columns";
import { readPublicListing } from '@/lib/server/public-listing-detail';
import { requireRole } from "@/lib/auth";
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PUBLIC_LISTING_HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
};

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const row = await readPublicListing(id);
    if (row) return NextResponse.json(row, { headers: PUBLIC_LISTING_HEADERS });
  } catch (err) {
    console.warn("[listings/[id]] Supabase read failed:", err);
    return NextResponse.json(
      { error: "Listing lookup unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  // ANTI-FABRICATION: no hardcoded fallback — unknown id is a real 404.
  return NextResponse.json(
    { error: "Not found" },
    { status: 404, headers: PUBLIC_LISTING_HEADERS },
  );
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const __auth = await verifyRequest(req as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  await requireRole(req, "manager");
  const { id } = await ctx.params;
  const patch = await req.json().catch(() => ({}));

  // The two Firestore collections (listings + houyez_listings) are one table
  // now, so the denormalised aliases the dual-write maintained (cmp / ai /
  // active) are no longer written — `compound`, `aiScore` and `status` are the
  // single source for all three.
  await updateRecord("listings", id, {
    ...toListingColumns(patch),
    updatedAt: new Date().toISOString(),
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const __auth = await verifyRequest(req as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  await requireRole(req, "admin");
  const { id } = await ctx.params;
  await updateRecord("listings", id, {
    status: "archived",
    updatedAt: new Date().toISOString(),
  });
  return NextResponse.json({ ok: true });
}
