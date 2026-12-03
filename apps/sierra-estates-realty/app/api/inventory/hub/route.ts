import { NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { HZDATA } from '@/lib/site/data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const dbRows = await listRecords<Record<string, any>>('listings');
  const source: Record<string, any>[] =
    dbRows.length > 0 ? dbRows : (HZDATA.listings as Record<string, any>[]);
  const directOwners = source.filter((u) => Boolean(u.is_direct_owner ?? u.isDirectOwner)).length;

  const compoundNodes: Record<string, any> = {};
  const categoryNodes: Record<string, any> = {};
  for (const row of source) {
    const cmp = String(row.compound || 'New Cairo');
    const cmpId = cmp.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (!compoundNodes[cmpId]) {
      compoundNodes[cmpId] = { id: `cmp-${cmpId}`, name: cmp, unitCount: 0, children: {} };
    }
    compoundNodes[cmpId].unitCount += 1;

    const cat = String(row.type || row.propertyType || 'Apartment');
    const catId = cat.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (!categoryNodes[catId]) {
      categoryNodes[catId] = { id: `cat-${catId}`, name: cat, unitCount: 0, children: {} };
    }
    categoryNodes[catId].unitCount += 1;
  }

  const locationTree = {
    id: 'loc-root',
    name: 'Egypt · New Cairo & East Cairo',
    unitCount: source.length,
    children: {
      'new-cairo': {
        id: 'city-new-cairo',
        name: 'New Cairo',
        unitCount: source.length,
        children: {
          'fifth-settlement': {
            id: 'dist-fifth',
            name: 'Fifth Settlement & Golden Square',
            unitCount: source.length,
            children: compoundNodes,
          },
        },
      },
    },
  };

  const categoryTree = {
    id: 'cat-root',
    name: 'Residential & Commercial Inventory',
    unitCount: source.length,
    children: {
      residential: {
        id: 'cat-res',
        name: 'Residential Units',
        unitCount: source.length,
        children: categoryNodes,
      },
    },
  };

  const pins = source.slice(0, 200).map((u, idx) => ({
    id: String(u.id || u.code || `unit-${idx}`),
    code: String(u.sierraCode || u.code || `SE-${idx + 1}`),
    compound: String(u.compound || 'New Cairo'),
    lat: Number(u.lat || 30.02),
    lng: Number(u.lng || 31.48),
    priceLabel: String(u.priceLabel || `${Number(u.price || 0).toLocaleString()} EGP`),
    type: String(u.type || 'Apartment'),
    mode: String(u.mode || 'sale'),
    beds: Number(u.beds || 3),
    area: Number(u.area || 180),
  }));

  return NextResponse.json({
    success: true,
    hub: {
      totalUnits: Math.max(dbRows.length, HZDATA.listings.length),
      directOwners,
      verifiedRatio: 98,
      compoundsCount: HZDATA.compounds.length,
      lastSync: new Date().toISOString(),
    },
    locationTree,
    categoryTree,
    pins,
    units: dbRows,
    compounds: HZDATA.compounds,
  });
}
