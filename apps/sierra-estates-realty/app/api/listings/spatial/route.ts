/**
 * /api/listings/spatial
 *
 * High-performance PostGIS Proximity & Spatial Search Endpoint.
 * Queries Supabase's `get_listings_near_capital` stored procedure to locate
 * properties within a given radius of coordinates [lat, lng].
 *
 * Returns both distance-sorted listing cards and an RFC 7946 GeoJSON FeatureCollection
 * ready for direct consumption by Mapbox GL, Leaflet, or Google Maps.
 */
import { NextResponse } from 'next/server';
import { isPriceImpossible } from '@/lib/server/price-sanity';
import { z } from 'zod';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { migrateMediaUrl, migrateMediaUrls } from '@/lib/media/remote-media';
import { logger } from '@/lib/logger';
import {
  calculateHaversineDistanceKm,
  calculateBoundingBox,
  toGeoJsonFeature,
  toGeoJsonFeatureCollection,
} from '@/lib/server/spatial-utils';
import { isPubliclyVisibleListingStatus } from '@/lib/models/schema';
// SEED_LISTINGS intentionally NOT imported (anti-fabrication, Master Rule 5)
import type { Listing } from '@/lib/types';
import { publicDescription, scrubOwnerContactText } from '@/lib/server/owner-privacy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_NEW_CAIRO_LAT = 30.045;
const DEFAULT_NEW_CAIRO_LNG = 31.59;
const DEFAULT_RADIUS_KM = 25;

const spatialQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).default(DEFAULT_NEW_CAIRO_LAT),
  lng: z.coerce.number().min(-180).max(180).default(DEFAULT_NEW_CAIRO_LNG),
  radiusKm: z.coerce.number().positive().max(100).default(DEFAULT_RADIUS_KM),
  limit: z.coerce.number().int().positive().max(200).default(50),
  mode: z.enum(['sale', 'rent', 'all']).default('all'),
  type: z.string().optional(),
  beds: z.coerce.number().int().min(0).optional(),
  maxUsd: z.coerce.number().min(0).optional(),
  compound: z.string().optional(),
  format: z.enum(['full', 'geojson', 'listings']).default('full'),
});

interface SpatialListingItem extends Listing {
  distanceKm: number;
  latitude: number;
  longitude: number;
}

export async function GET(request: Request) {
  const rateLimitResponse = await applyRateLimit(request, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const { searchParams } = new URL(request.url);

    const parseResult = spatialQuerySchema.safeParse({
      lat: searchParams.get('lat') ?? undefined,
      lng: searchParams.get('lng') ?? undefined,
      radiusKm: searchParams.get('radiusKm') ?? undefined,
      limit: searchParams.get('limit') ?? undefined,
      mode: searchParams.get('mode') ?? undefined,
      type: searchParams.get('type') ?? undefined,
      beds: searchParams.get('beds') ?? undefined,
      maxUsd: searchParams.get('maxUsd') ?? undefined,
      compound: searchParams.get('compound') ?? undefined,
      format: searchParams.get('format') ?? undefined,
    });

    if (!parseResult.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parseResult.error.issues },
        { status: 400 }
      );
    }

    const { lat, lng, radiusKm, limit, mode, type, beds, maxUsd, compound, format } =
      parseResult.data;

    const radiusMeters = radiusKm * 1000;
    let rawItems: any[] = [];
    let isLiveRpc = false;

    // 1. Try querying PostGIS via Supabase RPC
    try {
      const { supabase } = await import('@/lib/supabase');
      const { data: rpcData, error: rpcError } = await supabase.rpc(
        'get_listings_near_capital',
        {
          capital_lat: lat,
          capital_lng: lng,
          radius_meters: radiusMeters,
        }
      );

      if (!rpcError && Array.isArray(rpcData) && rpcData.length > 0) {
        // PUBLISH GATE (activation plan Phase D, defense-in-depth): the
        // canonical RPC filters publish_status inside SQL (migration 020),
        // but the function deployed on the live project may predate that
        // gate — filter again here so unverified units can never reach the
        // public map through this route either.
        rawItems = rpcData.filter(
          (item: any) => String(item.publish_status ?? '') === 'PUBLISHABLE'
        );
        isLiveRpc = true;
      } else if (rpcError) {
        logger.warn('[SPATIAL_RPC] Supabase RPC call returned an error, falling back:', rpcError.message);
      }
    } catch (err: any) {
      logger.warn('[SPATIAL_RPC] Supabase client unavailable or failed:', err?.message || err);
    }

    // 2. Live-table fallback: the PostGIS RPC (`get_listings_near_capital`)
    //    is not deployed on the live Supabase project (deployed schema
    //    diverged from supabase/schema.sql), so read public.listings
    //    directly — the same publish-gated live read /api/listings filter
    //    mode uses — and let the haversine pass below apply the radius.
    //    PUBLISH GATE (activation plan Phase D): this read requires
    //    publish_status = 'PUBLISHABLE' exactly like the RPC and RLS policy;
    //    unverified units must never appear on the public map. Seed data
    //    stays out entirely (anti-fabrication tier below).
    let isLive = isLiveRpc;
    if (!isLiveRpc || rawItems.length === 0) {
      try {
        const { supabase } = await import('@/lib/supabase');
        const { data: liveRows, error: liveErr } = await supabase
          .from('listings')
          // Least-columns select (2026-11-01 PII hardening): the anon role
          // only holds column-level SELECT on public-safe listings columns.
          .select(
            'id,ref_id,code,sbr_code,compound,location_area,city,property_type,deal_type,price,price_currency,bedrooms,bathrooms,area_sqm,status,description,title,images,img,latitude,longitude,featured,is_hot_deal,agent_name,source_channel,amenities,finishing_type,updated_at',
          )
          .in('status', ['active', 'available'])
          .eq('publish_status', 'PUBLISHABLE')
          .limit(500);

        if (!liveErr && Array.isArray(liveRows) && liveRows.length > 0) {
          rawItems = liveRows
            .filter((r: any) => r.latitude != null && r.longitude != null)
            // The map and the detail page agree on what a possible price is.
            .filter((r: any) => !isPriceImpossible({ price: r.price, areaSqm: r.area_sqm, currency: r.price_currency }))
            .map((r: any) => ({
              ...r,
              // img is a REAL column since migration 039 (backfilled from
              // images[1] in SQL = first element); raw_data is no longer
              // grantable to the anon role. Surface it through the images
              // array the processor reads.
              images: migrateMediaUrls(
                Array.isArray(r.images) && r.images.length > 0
                  ? r.images
                  : r.img
                    ? [r.img]
                    : [],
              ),
            }));
          isLive = true;
        } else if (liveErr) {
          logger.warn('[SPATIAL_LIVE] Live listings read failed, trying seed:', liveErr.message);
        }
      } catch (err: any) {
        logger.warn('[SPATIAL_LIVE] Supabase client unavailable:', err?.message || err);
      }
    }

    // 3. ANTI-FABRICATION: no seed fallback — randomizing coordinates around
    // New Cairo for stale seed rows fabricated locations. Empty stays empty.
    if (!isLive || rawItems.length === 0) {
      rawItems = [];
    }

    // 4. Process, calculate exact geodesic distance, and filter
    const processed: SpatialListingItem[] = [];

    for (const item of rawItems) {
      const itemLat = Number(item.latitude);
      const itemLng = Number(item.longitude);

      if (isNaN(itemLat) || isNaN(itemLng)) continue;

      // PUBLIC VISIBILITY (owner instruction 2026-12-18, 3:41pm): a pin on the
      // map is an offer, so it follows the same rule as the list — available
      // now and carrying a real photo. Rows with no photo fields at all are
      // only dropped when the source shape says it carries them (the live-table
      // read always selects img and images; the RPC, which is not deployed on
      // the live project, may not), so an unknown shape can never silently
      // empty the map.
      const carriesPhotoFields = 'img' in item || 'images' in item;
      if (carriesPhotoFields && listingPhotoLinks((item as any).img, (item as any).images).length === 0) continue;

      const distanceKm = calculateHaversineDistanceKm(lat, lng, itemLat, itemLng);

      // Verify within requested radius
      if (distanceKm > radiusKm) continue;

      // Filter by visibility status
      const status = item.status || 'available';
      if (!isPubliclyVisibleListingStatus(status)) continue;

      // Filter by deal mode
      const itemMode = item.deal_type === 'rent' ? 'rent' : 'sale';
      if (mode !== 'all' && itemMode !== mode) continue;

      // Filter by compound
      if (compound && !String(item.compound || '').toLowerCase().includes(compound.toLowerCase())) {
        continue;
      }

      // Filter by property type
      if (type && String(item.property_type || '').toLowerCase() !== type.toLowerCase()) {
        continue;
      }

      // Filter by bedrooms
      const itemBeds = Number(item.bedrooms) || 0;
      if (beds != null && itemBeds < beds) continue;

      // Price mapping
      const priceEgp = Number(item.price) || 0;
      const egpM = priceEgp > 100000 ? priceEgp / 1_000_000 : priceEgp;
      const usd = Math.round(priceEgp / 50);

      if (maxUsd != null && usd > maxUsd) continue;

      // ANTI-FABRICATION (activation plan Rule B): missing values surface as
      // empty/0 — no invented 'New Cairo', no ||150 area, no hardcoded
      // 9.2/8.9 aiScore, no 'Verified Location' tag on unverified rows.
      // ai_score/tag/img are real columns (migrations 020/039) present in
      // both the RPC's public-safe column set and the direct gated read.
      processed.push({
        id: item.id || item.ref_id,
        code: item.code || item.reference_code || `SE-${String(item.id).substring(0, 4)}`,
        compound: item.compound ?? '',
        zone: item.location_area ?? item.zone ?? '',
        type: item.property_type ?? '',
        beds: itemBeds,
        bath: Number(item.bathrooms) || 0,
        area: Number(item.area_sqm) || 0,
        egpM: Number(egpM.toFixed(2)),
        usd,
        aiScore: typeof item.ai_score === 'number' ? item.ai_score : 0,
        tag: item.tag || (item.featured ? 'Featured' : item.is_hot_deal ? 'Hot Deal' : ''),
        mode: itemMode,
        agent: scrubOwnerContactText(item.agent_name || ''),
        img: migrateMediaUrl(item.img || (item.images && item.images[0])) || '',
        status,
        description: publicDescription(item.description) || '',
        distanceKm,
        latitude: itemLat,
        longitude: itemLng,
      } as SpatialListingItem);
    }

    // 5. Sort by distance (nearest first)
    processed.sort((a, b) => a.distanceKm - b.distanceKm);

    // Apply limit
    const sliced = processed.slice(0, limit);

    // 6. Generate GeoJSON FeatureCollection
    const features = sliced.map((item) =>
      toGeoJsonFeature(item.latitude, item.longitude, {
        id: item.id,
        code: item.code,
        title: `${item.type} in ${item.compound}`,
        compound: item.compound,
        zone: item.zone,
        type: item.type,
        beds: item.beds,
        bath: item.bath,
        area: item.area,
        priceEgp: item.egpM,
        priceUsd: item.usd,
        mode: item.mode,
        distanceKm: item.distanceKm,
        img: migrateMediaUrl(item.img) || '',
      })
    );

    const boundingBox = calculateBoundingBox(lat, lng, radiusKm);
    const geojson = toGeoJsonFeatureCollection(features, {
      center: { lat, lng },
      radiusKm,
      totalMatches: processed.length,
      returnedCount: sliced.length,
      boundingBox,
    });

    if (format === 'geojson') {
      return NextResponse.json(geojson);
    }

    if (format === 'listings') {
      return NextResponse.json(sliced);
    }

    return NextResponse.json({
      success: true,
      meta: {
        center: { lat, lng },
        radiusKm,
        totalFound: processed.length,
        returned: sliced.length,
        isLiveRpc,
        // True when data came from either live source (PostGIS RPC or a
        // direct public.listings read); false means seed/demo data.
        isLive,
        boundingBox,
      },
      listings: sliced,
      geojson,
    });
  } catch (error: any) {
    logger.error('[SPATIAL_ERROR] Failed to query spatial listings:', error?.message || error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
