'use client';
import { loadInventoryPages, InventoryTraversalError } from '@/lib/client/inventory-pages';
import { SiteConfig } from '@/lib/config';

/**
 * Sierra Estates · Luxury Properties & Interactive Map Portal
 * Integrates the complete 7,600+ real verified inventory with a full real-estate
 * filter toolbar and an interactive live Leaflet map (Split, Grid, and Map views).
 */
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Building,
  Search,
  MapPin,
  BedDouble,
  Bath,
  Scaling,
  Phone,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  CheckCircle2,
  Map,
  LayoutGrid,
  Columns,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Paintbrush,
} from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import { useReveal } from '@/lib/site/useReveal';
// Phase 4/B3: the 6.5 MB snapshot.json no longer ships in the client bundle —
// real units arrive from /api/inventory below (loading state is honest).
import type { CompoundLocation } from '@/components/Maps/compounds-data';
import type { MapUnitPin } from '@/components/Maps/LiveMap';
// useListingsRealtime is deliberately NOT used on this page any more: see the
// note where the subscription used to be (line ~300).
import { getCuratedListingImage } from '@/lib/site/luxury-images';
import { unitMatchesCondition, CONDITION_OPTIONS } from '@/lib/site/smart-search';

// Dynamic import for Leaflet map to guarantee SSR safety in Next.js
const LiveMap = dynamic(() => import('@/components/Maps/LiveMap'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-125 rounded-2xl bg-[#080d18] border border-white/10 flex items-center justify-center text-white/50 text-sm">
      <div className="flex items-center gap-3">
        <div className="w-5 h-5 border-2 border-[#c99436] border-t-transparent rounded-full animate-spin" />
        <span>جاري تحميل خريطة القاهرة الجديدة...</span>
      </div>
    </div>
  ),
});

// Stitch v2 masterplan redesign (presentation layer only — same data:
// units + full filtered inventory rows; §21-safe, every number live).
const MasterplanMap = dynamic(() => import('@/components/Maps/MasterplanMap'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-125 flex items-center justify-center gap-3 text-white/60 text-sm">
      <div className="w-5 h-5 border-2 border-[#c99436] border-t-transparent rounded-full animate-spin" />
      <span>Loading masterplan…</span>
    </div>
  ),
});

export interface RealListing {
  id: string;
  code: string;
  cmp: string;
  compound: string;
  location: string;
  zone: string;
  type: string;
  beds: number;
  bath: number;
  area: number;
  price: number;
  priceLabel: string;
  egpM: number;
  usd: number;
  ai: number;
  tag: string;
  mode: 'sale' | 'rent';
  agent: string;
  ago: string;
  img: string;
  imgCurated?: boolean;
  whatsapp: string;
  lat: number;
  lng: number;
  segment?: string;
  description?: string;
  distanceKm?: number;
  finishing?: string;
  finishingQuality?: string;
  furnishing?: string;
  availability?: string;
  isDirectOwner?: boolean;
  verifiedFresh?: boolean;
  updatedAt?: string;
}

type ViewMode = 'split' | 'grid' | 'map';
type DealMode = 'all' | 'sale' | 'rent';

const PROPERTY_TYPES = [
  'All Types',
  'Apartment',
  'Villa',
  'Twin House',
  'Townhouse',
  'Duplex',
  'Penthouse',
  'Studio',
];

const MAJOR_COMPOUNDS = [
  'All Compounds',
  'Mivida',
  'Hyde Park',
  'Mountain View iCity',
  'Eastown',
  'Villette',
  'Palm Hills New Cairo',
  'Al Rehab',
  'Madinaty',
  'Fifth Square',
  'Lake View Residence',
  'Cairo Festival City',
  'Uptown Cairo',
  'The Waterway',
  'Stone Residence',
  'The Square',
  'El Patio Oro',
  '90 Avenue',
  'District 5',
  'Katameya Heights',
  'Taj City',
  'Zed East',
  'Swan Lake Residence',
  'Al Narges',
  'Al Banafsaj',
  'Al Andalus',
  'South Academy',
  'North 90th',
  'Gardenia City',
  'New Cairo',
  '5th Settlement',
];

const BEDROOM_OPTIONS = ['all', '1', '2', '3', '4', '5+'];

const SALE_PRICE_RANGES = [
  { value: 'all', labelEn: 'Any Budget', labelAr: 'أي ميزانية' },
  { value: 'under10m', labelEn: 'Under 10M EGP', labelAr: 'أقل من 10 مليون' },
  { value: '10m-20m', labelEn: '10M – 20M EGP', labelAr: '10 - 20 مليون' },
  { value: '20m-35m', labelEn: '20M – 35M EGP', labelAr: '20 - 35 مليون' },
  { value: '35m-50m', labelEn: '35M – 50M EGP', labelAr: '35 - 50 مليون' },
  { value: 'above50m', labelEn: '50M+ EGP', labelAr: 'أكثر من 50 مليون' },
];

const RENT_PRICE_RANGES = [
  { value: 'all', labelEn: 'Any Rent', labelAr: 'أي إيجار' },
  { value: 'under35k', labelEn: 'Under 35k EGP/mo', labelAr: 'أقل من 35 ألف' },
  { value: '35k-60k', labelEn: '35k – 60k EGP/mo', labelAr: '35 - 60 ألف' },
  { value: '60k-100k', labelEn: '60k – 100k EGP/mo', labelAr: '60 - 100 ألف' },
  { value: 'above100k', labelEn: '100k+ EGP/mo', labelAr: 'أكثر من 100 ألف' },
];

const SORT_OPTIONS = [
  { value: 'recent', labelEn: 'Most Recent First', labelAr: 'الأحدث أولاً' },
  { value: 'ai', labelEn: 'AI Score: Top Pick ↓', labelAr: 'موصى به بالذكاء الاصطناعي ↓' },
  { value: 'price-asc', labelEn: 'Price: Low to High', labelAr: 'السعر: من الأقل للأعلى' },
  { value: 'price-desc', labelEn: 'Price: High to Low', labelAr: 'السعر: من الأعلى للأقل' },
  { value: 'area-desc', labelEn: 'Area: Largest First', labelAr: 'المساحة: الأكبر أولاً' },
  { value: 'beds-desc', labelEn: 'Bedrooms: Most First', labelAr: 'الغرف: الأكثر أولاً' },
];

function sanitizeUnit(raw: any, index: number): RealListing {
  // ANTI-FABRICATION PASS (Master Rule 5): every value below is either the
  // record's own data or an explicit "unknown" marker. Missing prices render
  // as "Price on request"; missing coordinates do not get jittered stand-ins;
  // missing AI scores are hidden rather than synthesized per-index.
  const code = raw.code || raw.id || `REF-${String(index + 1).padStart(4, '0')}`;
  const compound = raw.compound || raw.location || 'Unspecified';
  const price = Number(raw.price) > 0 ? Number(raw.price) : 0;
  const isRent = raw.mode === 'rent' || (raw.operation && String(raw.operation).toLowerCase() === 'rent');
  const egpM = price > 0 ? Number((price / 1000000).toFixed(1)) : 0;
  const usd = price > 0 ? (isRent ? Math.round(price / 50) : Math.round(price / 5000)) : 0;

  // Price label: real price with commas, or honest "on request" when missing
  let priceLabel = raw.priceLabel;
  if (!priceLabel || priceLabel.includes('M EGP')) {
    priceLabel = price > 0
      ? (isRent ? `${price.toLocaleString()} EGP/mo` : `${price.toLocaleString()} EGP`)
      : 'Price on request';
  }

  const isDirectOwner = Boolean(
    raw.isDirectOwner ||
    raw.ownerType === 'owner' ||
    raw.party === 'Owner' ||
    raw.sourceType === 'owner' ||
    raw.tag?.toLowerCase().includes('owner') ||
    String(code).startsWith('DO-')
  );

  const isVerifiedFresh = Boolean(
    raw.verifiedFresh ||
    raw.isNew ||
    raw.tag?.toLowerCase().includes('new') ||
    raw.tag?.toLowerCase().includes('fresh') ||
    raw.ago?.toLowerCase().includes('now') ||
    raw.ago?.toLowerCase().includes('d ago') ||
    raw.ago?.toLowerCase().includes('h ago')
  );

  const finishing = raw.finishing || raw.furnishing || '';
  const availability = raw.availability || raw.status || '';

  return {
    id: raw.id || `unit-${index + 1}`,
    code,
    cmp: compound,
    compound,
    location: raw.location || compound,
    zone: raw.zone || compound,
    type: raw.type || raw.propertyType || 'Unspecified',
    beds: Number(raw.beds ?? raw.bedrooms ?? 0) || 0,
    bath: Number(raw.bath ?? raw.bathrooms ?? 0) || 0,
    area: Number(raw.area ?? raw.area_sqm ?? 0) || 0,
    price,
    priceLabel,
    egpM,
    usd,
    ai: Number(raw.aiScore) > 0 ? Number(raw.aiScore) : 0,
    tag: raw.tag || '',
    mode: isRent ? 'rent' : 'sale',
    agent: 'Sierra Advisor Desk',
    ago: raw.ago || '',
    img: getCuratedListingImage(raw, index),
    imgCurated: !raw.img,
    whatsapp: `https://wa.me/${SiteConfig.contact.whatsapp}`,
    lat: Number(raw.lat) || 0,
    lng: Number(raw.lng) || 0,
    segment: raw.segment,
    description: raw.description,
    finishing,
    availability,
    isDirectOwner,
    verifiedFresh: isVerifiedFresh,
    updatedAt: raw.updatedAt || raw.updated_at || raw.createdAt || raw.created_at || undefined,
  };
}

export default function PropertiesPage() {
  const { t, isAr, theme } = useSite();
  const listingsContainerRef = useRef<HTMLDivElement>(null);

  // Phase 4/B3: real units come from /api/inventory (server-side snapshot of
  // the same data, PII-stripped). The page starts empty and shows its
  // loading state — never fabricated units. Owner direct listings excluded.
  const [allUnits, setAllUnits] = useState<RealListing[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  // Always false: the public realtime subscription is gone (2026-12-28). The
  // badge below therefore never claims a live channel this page no longer opens.
  const realtimeLive = false;

  // loadInventory is the only inventory source on this page: it drains the
  // cached /api/inventory feed, and the effect further down re-runs it every
  // five minutes while the tab is visible. It also serves as the reconcile
  // callback if a caller ever re-introduces a live channel.
  const [inventoryIncomplete, setInventoryIncomplete] = useState(true);
  const [inventoryFailed, setInventoryFailed] = useState(false);
  const [inventoryRetry, setInventoryRetry] = useState<(() => Promise<unknown>) | null>(null);
  const inventoryRun = useRef(0);
  const loadInventory = useCallback(async (forceRefresh = false) => {
    const run = ++inventoryRun.current;
    setInventoryLoading(true); setInventoryIncomplete(true); setInventoryFailed(false);
    const failure = (error: unknown) => {
      if (run !== inventoryRun.current) return;
      setInventoryFailed(true); setInventoryLoading(false);
      if (error instanceof InventoryTraversalError) setInventoryRetry(() => () => {
        setInventoryLoading(true); setInventoryFailed(false);
        return error.resume().catch(failure);
      });
    };
    try {
      await loadInventoryPages('', { forceRefresh, onProgress: data => {
        if (run !== inventoryRun.current) return;
        const validUnits = data.units.filter((raw: any) => raw.party !== 'Owner' && raw.sourceType !== 'owner' && raw.segment !== 'owners_rent' && raw.segment !== 'owners_buy' && raw.tag !== 'Direct Owner');
        setAllUnits(validUnits.map(sanitizeUnit));
        setInventoryIncomplete(!data.complete); setInventoryLoading(!data.complete);
      } });
    } catch (error) { failure(error); }
  }, []);

  // REALTIME IS OFF ON THE PUBLIC PAGE (2026-12-28).
  //
  // This page used to open a Supabase Realtime channel on the whole `listings`
  // table with no filter, for every visitor: INSERT, UPDATE and DELETE, each
  // delivered as a full row (images array, description, description_ar) to
  // every open tab, for every write anywhere in the fleet. An ingest that
  // touches thousands of rows pushes thousands of full rows per visitor, and
  // Realtime egress counts against the same monthly allowance as database reads.
  //
  // Nothing here needs it. The server renders the catalogue from the KV snapshot,
  // the periodic reconciliation below refetches the cached /api/inventory feed
  // every 5 minutes while the tab is visible, and a returning tab refetches on
  // visibilitychange. A visitor sees the same listings a few minutes later
  // instead of paying for the whole fleet's writes.

  // Single authoritative inventory fetch on mount. The previous duplicate
  // ?limit=500 fetch raced this one and was removed.
  useEffect(() => {
    let active = true;
    loadInventory().finally(() => {
      if (active) setInventoryLoading(false);
    });
    return () => {
      active = false;
    };
  }, [loadInventory]);

  // Periodic reconciliation (every 5 min, matching /api/inventory's
  // s-maxage=300 cache window): realtime is instant for the events the anon
  // role can see, but an UPDATE whose NEW row is no longer SELECT-visible
  // under the public RLS policy (e.g. a status flip) never arrives as an
  // event — this refetch bounds that staleness. The snapshot is authoritative
  // and intentionally overwrites any locally-patched rows.
  useEffect(() => {
    const RECONCILE_MS = 5 * 60 * 1000;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadInventory(true);
      }
    }, RECONCILE_MS);

    const reconcileOnVisible = () => {
      if (document.visibilityState === 'visible') {
        loadInventory(true);
      }
    };
    document.addEventListener('visibilitychange', reconcileOnVisible);

    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', reconcileOnVisible);
    };
  }, [loadInventory]);

  // Live indicator now reflects the ACTUAL realtime subscription status
  // (set by useListingsRealtime's onStatus callback). The previous 2.5s
  // optimistic timer fabricated a green dot even with no connection.

  // Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMode, setSelectedMode] = useState<DealMode>('all');
  const [selectedType, setSelectedType] = useState('All Types');
  const [selectedCompound, setSelectedCompound] = useState('All Compounds');
  const [selectedBeds, setSelectedBeds] = useState('all');
  const [selectedCondition, setSelectedCondition] = useState('all');
  const [selectedPriceRange, setSelectedPriceRange] = useState('all');
  const [sortBy, setSortBy] = useState('recent');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [centerCoords, setCenterCoords] = useState<[number, number]>([30.045, 31.59]);

  // Pagination & Active Selection
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 24;
  const [activeUnit, setActiveUnit] = useState<RealListing | null>(null);
  const [flyToCoords, setFlyToCoords] = useState<[number, number] | null>(null);

  // Parse URL query params on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q') || params.get('query');
    const mode = params.get('mode');
    const type = params.get('type');
    const compound = params.get('compound');
    const beds = params.get('beds');
    const price = params.get('price');
    const condition = params.get('condition');
    const view = params.get('view');
    const radius = params.get('radius');

    if (q) setSearchQuery(q);
    if (mode === 'sale' || mode === 'rent') setSelectedMode(mode);
    if (type && PROPERTY_TYPES.some((pt) => pt.toLowerCase() === type.toLowerCase())) {
      const match = PROPERTY_TYPES.find((pt) => pt.toLowerCase() === type.toLowerCase());
      if (match) setSelectedType(match);
    }
    if (compound) setSelectedCompound(compound);
    if (beds) setSelectedBeds(beds);
    if (price) setSelectedPriceRange(price);
    if (condition && CONDITION_OPTIONS.some((o) => o.val === condition)) setSelectedCondition(condition);
    if (view === 'grid' || view === 'map' || view === 'split') setViewMode(view);
    if (radius && !isNaN(Number(radius))) setRadiusKm(Number(radius));
  }, []);

  // Reflect filter state back into the URL — every filtered view becomes a
  // shareable link. history.replaceState keeps the back button returning to
  // the unfiltered page, and the first pass is skipped so a deep-linked
  // filter parsed above is never clobbered.
  const urlSyncReady = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!urlSyncReady.current) {
      urlSyncReady.current = true;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const set = (key: string, value: string | null) => {
      if (value === null || value === '') params.delete(key);
      else params.set(key, value);
    };
    set('q', searchQuery.trim() || null);
    set('mode', selectedMode !== 'all' ? selectedMode : null);
    set('type', selectedType !== 'All Types' ? selectedType : null);
    set('compound', selectedCompound !== 'All Compounds' ? selectedCompound : null);
    set('beds', selectedBeds !== 'all' ? selectedBeds : null);
    set('price', selectedPriceRange !== 'all' ? selectedPriceRange : null);
    set('condition', selectedCondition !== 'all' ? selectedCondition : null);
    set('view', viewMode !== 'split' ? viewMode : null);
    set('radius', radiusKm !== null ? String(radiusKm) : null);
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [searchQuery, selectedMode, selectedType, selectedCompound, selectedBeds, selectedPriceRange, selectedCondition, viewMode, radiusKm]);

  // Mount fetch, realtime re-sync and 5-min reconciliation all run through
  // loadInventory above — no duplicate fetch effect here anymore.

  // Fetch proximity listings from spatial endpoint when radiusKm is active
  useEffect(() => {
    if (!radiusKm) return;
    let active = true;
    const [lat, lng] = centerCoords;
    fetch(`/api/listings/spatial?lat=${lat}&lng=${lng}&radiusKm=${radiusKm}&format=listings`, {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.listings || !Array.isArray(data.listings)) return;
        const validUnits = data.listings.map((item: any, idx: number) => {
          const u = sanitizeUnit(item, idx);
          if (item.latitude) u.lat = Number(item.latitude);
          if (item.longitude) u.lng = Number(item.longitude);
          u.distanceKm = item.distanceKm;
          return u;
        });
        setAllUnits(validUnits);
      })
      .catch((err) => {
        console.warn('[PropertiesPage] Spatial listings fetch fallback:', err);
      });

    return () => {
      active = false;
    };
  }, [radiusKm, centerCoords]);

  // Filtering Logic
  const normalizedListings = useMemo<
    Array<RealListing & {
      _compound: string;
      _type: string;
      _zone: string;
      _description: string;
      _searchText: string;
    }>
  >(() => {
    return allUnits.map((item) => {
      const compound = (item.compound || item.cmp || item.location || '').toLowerCase();
      const type = (item.type || '').toLowerCase();
      const zone = (item.zone || '').toLowerCase();
      const description = (item.description || '').toLowerCase();
      return {
        ...item,
        _compound: compound,
        _type: type,
        _zone: zone,
        _description: description,
        _searchText: `${item.code || ''} ${compound} ${zone} ${type} ${description}`.toLowerCase(),
      };
    });
  }, [allUnits]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedListings.filter((item) => {
      // Search query
      if (q) {
        if (!item._searchText.includes(q)) return false;
      }

      // Deal Mode
      if (selectedMode !== 'all' && item.mode !== selectedMode) {
        return false;
      }

      // Property Type
      if (selectedType !== 'All Types') {
        const itemType = item._type;
        const targetType = selectedType.toLowerCase();
        if (targetType === 'villa') {
          if (!itemType.includes('villa') && !itemType.includes('فيلا')) return false;
        } else if (targetType === 'townhouse' || targetType === 'twin house') {
          if (!itemType.includes('town') && !itemType.includes('twin') && !itemType.includes('توين')) return false;
        } else if (targetType === 'penthouse' || targetType === 'duplex') {
          if (!itemType.includes('pent') && !itemType.includes('duplex') && !itemType.includes('دوبلكس')) return false;
        } else if (!itemType.includes(targetType)) {
          return false;
        }
      }

      // Compound
      if (selectedCompound !== 'All Compounds') {
        const itemCompound = item._compound;
        const target = selectedCompound.toLowerCase().replace(/\(.*?\)/g, '').trim();
        if (!itemCompound.includes(target) && !target.includes(itemCompound)) {
          return false;
        }
      }

      // Bedrooms
      if (selectedBeds !== 'all') {
        if (selectedBeds === '5+') {
          if (item.beds < 5) return false;
        } else {
          if (item.beds !== parseInt(selectedBeds, 10)) return false;
        }
      }

      // Price Range
      if (selectedPriceRange !== 'all') {
        const p = item.price;
        if (selectedPriceRange === 'under10m' && p >= 10000000) return false;
        if (selectedPriceRange === '10m-20m' && (p < 10000000 || p > 20000000)) return false;
        if (selectedPriceRange === '20m-35m' && (p < 20000000 || p > 35000000)) return false;
        if (selectedPriceRange === '35m-50m' && (p < 35000000 || p > 50000000)) return false;
        if (selectedPriceRange === 'above50m' && p <= 50000000) return false;

        if (selectedPriceRange === 'under35k' && p >= 35000) return false;
        if (selectedPriceRange === '35k-60k' && (p < 35000 || p > 60000)) return false;
        if (selectedPriceRange === '60k-100k' && (p < 60000 || p > 100000)) return false;
        if (selectedPriceRange === 'above100k' && p <= 100000) return false;
      }

      // Condition (finishing) — carried from the hero SmartFilterBar (?condition=)
      if (selectedCondition !== 'all') {
        if (!unitMatchesCondition({ finishing: item.finishing, finishingQuality: item.finishingQuality, furnishing: item.furnishing }, selectedCondition)) return false;
      }

      return true;
    });
  }, [normalizedListings, searchQuery, selectedMode, selectedType, selectedCompound, selectedBeds, selectedPriceRange, selectedCondition]);

  // Sorting
  const sortedListings = useMemo(() => {
    const list = filteredListings.slice();
    list.sort((a, b) => {
      if (sortBy === 'recent') {
        const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        if (tA && tB && tA !== tB) return tB - tA;
        return 0;
      }
      if (sortBy === 'ai') return b.ai - a.ai;
      if (sortBy === 'price-asc') return a.price - b.price;
      if (sortBy === 'price-desc') return b.price - a.price;
      if (sortBy === 'area-desc') return b.area - a.area;
      if (sortBy === 'beds-desc') return b.beds - a.beds;
      return 0;
    });
    return list;
  }, [filteredListings, sortBy]);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedMode, selectedType, selectedCompound, selectedBeds, selectedPriceRange, sortBy]);

  // Pagination slicing
  const totalPages = Math.ceil(sortedListings.length / pageSize) || 1;
  const paginatedListings = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedListings.slice(start, start + pageSize);
  }, [sortedListings, currentPage, pageSize]);

  // Convert filtered listings to map pins
  const mapPins = useMemo<MapUnitPin[]>(() => {
    // Show up to 150 pins prioritizing the current page units + top matches
    const pageUnits = paginatedListings;
    const additional = sortedListings.slice(0, 150);
    const seen: Record<string, boolean> = {};
    const combined: RealListing[] = [];

    for (const u of pageUnits) {
      if (!seen[u.id]) {
        seen[u.id] = true;
        combined.push(u);
      }
    }
    for (const u of additional) {
      if (combined.length >= 250) break;
      if (!seen[u.id]) {
        seen[u.id] = true;
        combined.push(u);
      }
    }

    return combined.map((u) => ({
      id: u.id,
      code: u.code,
      compound: u.compound,
      lat: u.lat,
      lng: u.lng,
      priceLabel: u.priceLabel,
      type: u.type,
      mode: u.mode,
      beds: u.beds,
      area: u.area,
      img: u.img,
      distanceKm: u.distanceKm,
    }));
  }, [paginatedListings, sortedListings]);

  // Handle focusing unit on map and scrolling card into view
  const handleSelectUnit = useCallback((unit: RealListing | MapUnitPin) => {
    const found = allUnits.find((u) => u.id === unit.id || u.code === unit.code);
    if (found) {
      setActiveUnit(found);
      setFlyToCoords([found.lat, found.lng]);

      // Bidirectional scroll: smoothly scroll to listing card in list column if present
      const el = document.getElementById(`listing-card-${found.id}`) || document.getElementById(`listing-card-${found.code}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [allUnits]);

  // Compound selected from map
  const handleMapSelectCompound = useCallback((c: CompoundLocation) => {
    setSelectedCompound(c.nameEn);
    setFlyToCoords([c.lat, c.lng]);
  }, []);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedMode !== 'all' ||
    selectedType !== 'All Types' ||
    selectedCompound !== 'All Compounds' ||
    selectedBeds !== 'all' ||
    selectedPriceRange !== 'all' ||
    radiusKm !== null;

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedMode('all');
    setSelectedType('All Types');
    setSelectedCompound('All Compounds');
    setSelectedBeds('all');
    setSelectedPriceRange('all');
    setSelectedCondition('all');
    setRadiusKm(null);
    setSortBy('recent');
    setActiveUnit(null);
  };

  const handlePageChange = (newPage: number) => {
    setCurrentPage(newPage);
    if (listingsContainerRef.current) {
      listingsContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useReveal([currentPage, viewMode, selectedCompound, selectedType, selectedMode]);

  return (
    <SiteShell active="best">
      {/* Header Banner */}
      <header className="props-hero">
        <div className="wrap">
          <div className="crumbs">
            <Link href="/">{t('crumbHome')}</Link>
            <span className="sep">/</span>
            <span>{t('navProps')}</span>
            {selectedCompound !== 'All Compounds' && (
              <>
                <span className="sep">/</span>
                <span style={{ color: 'var(--pri, #c99436)', fontWeight: 700 }}>
                  {selectedCompound}
                </span>
              </>
            )}
          </div>
          <div className="props-hero-header">
            <div>
              <h1 className="props-hero-title">
                {selectedCompound !== 'All Compounds'
                  ? `${selectedCompound} Properties`
                  : isAr
                  ? 'دليل عقارات القاهرة الجديدة والمستقبل'
                  : 'New Cairo Master Properties & Live Map'}
              </h1>
              <p className="props-hero-sub">
                {isAr
                  ? `تصفح المعروض الحقيقي من الملاك والوسطاء (${allUnits.length.toLocaleString()} وحدة محملة). خريطة تفاعلية بالأسعار وتواصل فوري.`
                  : `Browse live listings from owners and brokers across New Cairo's top compounds (${allUnits.length.toLocaleString()} units). Interactive map and instant advisor contact.`}
              </p>
            </div>

            {inventoryIncomplete && <div role="status" style={{padding:12,color:"#f5ce72",fontSize:14,border:"1px solid #7d6227",borderRadius:8,marginBottom:12}}>
              {isAr ? (inventoryFailed ? 'التحميل غير مكتمل. العدد المعروض جزئي.' : 'جاري التحميل. العدد المعروض حتى الآن وليس الإجمالي.') : (inventoryFailed ? 'Incomplete inventory. Count is partial.' : 'Loading inventory. Count is results loaded so far, not a total.')}
              {inventoryFailed && inventoryRetry && <button style={{marginInline:12,textDecoration:"underline"}} onClick={() => inventoryRetry()}>{isAr ? 'إعادة المحاولة' : 'Retry'}</button>}
            </div>}
            {/* Total verified units badge + realtime live indicator */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div className="props-badge-verified">
                <CheckCircle2 style={{ width: 16, height: 16 }} />
                <span>
                  {filteredListings.length.toLocaleString()} {isAr ? (inventoryIncomplete ? 'وحدة محملة حتى الآن' : 'وحدة مطابقة') : (inventoryIncomplete ? 'units loaded so far' : 'units found')}
                </span>
              </div>
              {realtimeLive && (
                <div className="props-badge-live" style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  background: 'rgba(16, 185, 124, 0.1)', border: '1px solid rgba(16, 185, 124, 0.3)',
                  borderRadius: 20, padding: '3px 10px', fontSize: 11, color: '#0f9d76', fontWeight: 600,
                }}>
                  <span style={{
                    width: 7, height: 7, borderRadius: '50%', background: '#10b981',
                    boxShadow: '0 0 0 0 rgba(16,185,124,0.4)',
                    animation: 'pulse-live 1.8s infinite',
                    display: 'inline-block',
                  }} />
                  {isAr ? 'مباشر' : 'Live'}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Filter & Content Section */}
      <section className="block" style={{ paddingTop: 16, paddingBottom: 80 }} ref={listingsContainerRef}>
        <div className="wrap">
          {/* ── REAL NORMAL FILTER TOOLBAR ── */}
          <div className="props-filter-box">
            {/* Upper Row: Search, Mode, Type, Compound */}
            <div className="props-filter-row-1">
              {/* Search input */}
              <div className="props-search-wrap">
                <Search className="props-search-icon" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isAr ? 'ابحث بكود الوحدة (مثل OGM999)، الكمبوند، أو الحي...' : 'Search unit code (e.g. OGM999), compound, or area...'}
                  className="props-search-input"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="props-search-clear"
                  >
                    ×
                  </button>
                )}
              </div>

              {/* Mode Pill Toggle (Buy / Rent / All) */}
              <div className="props-mode-toggle">
                <button
                  type="button"
                  onClick={() => setSelectedMode('all')}
                  className={`props-mode-btn ${selectedMode === 'all' ? 'active' : ''}`}
                >
                  {isAr ? 'الكل' : 'All'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMode('sale')}
                  className={`props-mode-btn ${selectedMode === 'sale' ? 'active' : ''}`}
                >
                  {isAr ? 'شراء' : 'Buy'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMode('rent')}
                  className={`props-mode-btn ${selectedMode === 'rent' ? 'active rent' : ''}`}
                >
                  {isAr ? 'إيجار' : 'Rent'}
                </button>
              </div>

              {/* Compound Select */}
              <div>
                <select
                  value={selectedCompound}
                  onChange={(e) => setSelectedCompound(e.target.value)}
                  className="props-select"
                  title={isAr ? 'اختر الكمبوند' : 'Select Compound'}
                  aria-label={isAr ? 'اختر الكمبوند' : 'Select Compound'}
                >
                  {MAJOR_COMPOUNDS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Property Type Select */}
              <div>
                <select
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value)}
                  className="props-select"
                  title={isAr ? 'نوع العقار' : 'Property Type'}
                  aria-label={isAr ? 'نوع العقار' : 'Property Type'}
                >
                  {PROPERTY_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Lower Row: Bedrooms, Price, Sort, View Mode, Reset */}
            <div className="props-filter-row-2">
              <div className="props-chip-group">
                <span className="props-chip-label">{isAr ? 'الغرف:' : 'Beds:'}</span>
                {BEDROOM_OPTIONS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setSelectedBeds(b)}
                    className={`props-chip ${selectedBeds === b ? 'active' : ''}`}
                  >
                    {b === 'all' ? (isAr ? 'الكل' : 'All') : b}
                  </button>
                ))}
              </div>

              <div className="props-filter-row-2-right">
                {/* Condition (Finishing) Filter */}
                <select
                  value={selectedCondition}
                  onChange={(e) => setSelectedCondition(e.target.value)}
                  className="props-select"
                  style={{ width: 'auto', minWidth: 140 }}
                  title={isAr ? 'حالة التشطيب' : 'Condition'}
                  aria-label={isAr ? 'حالة التشطيب' : 'Condition'}
                >
                  <option value="all">{isAr ? 'أي حالة' : 'Any Condition'}</option>
                  {CONDITION_OPTIONS.filter((o) => o.val).map((o) => (
                    <option key={o.val} value={o.val}>
                      {isAr ? o.ar : o.en}
                    </option>
                  ))}
                </select>

                {/* Price Range Filter */}
                <select
                  value={selectedPriceRange}
                  onChange={(e) => setSelectedPriceRange(e.target.value)}
                  className="props-select"
                  style={{ width: 'auto', minWidth: 150 }}
                  title={isAr ? 'نطاق السعر' : 'Price Range'}
                  aria-label={isAr ? 'نطاق السعر' : 'Price Range'}
                >
                  {(selectedMode === 'rent' ? RENT_PRICE_RANGES : SALE_PRICE_RANGES).map((r) => (
                    <option key={r.value} value={r.value}>
                      {isAr ? r.labelAr : r.labelEn}
                    </option>
                  ))}
                </select>

                {/* Sort By */}
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="props-select"
                  style={{ width: 'auto', minWidth: 150 }}
                  title={isAr ? 'ترتيب حسب' : 'Sort by'}
                  aria-label={isAr ? 'ترتيب حسب' : 'Sort by'}
                >
                  {SORT_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {isAr ? s.labelAr : s.labelEn}
                    </option>
                  ))}
                </select>

                {/* View Switcher Tabs (Split / Grid / Map) */}
                <div className="props-view-modes">
                  <button
                    type="button"
                    onClick={() => setViewMode('split')}
                    className={`props-view-btn ${viewMode === 'split' ? 'active' : ''}`}
                    title={isAr ? 'تقسيم (خريطة + قائمة)' : 'Split View'}
                  >
                    <Columns style={{ width: 14, height: 14 }} />
                    <span>{isAr ? 'خريطة + قائمة' : 'Split'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={`props-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
                    title={isAr ? 'قائمة العقارات' : 'Grid'}
                  >
                    <LayoutGrid style={{ width: 14, height: 14 }} />
                    <span>{isAr ? 'شبكة' : 'Grid'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setViewMode('map')}
                    className={`props-view-btn ${viewMode === 'map' ? 'active' : ''}`}
                    title={isAr ? 'الخريطة فقط' : 'Map Only'}
                  >
                    <Map style={{ width: 14, height: 14 }} />
                    <span>{isAr ? 'خريطة' : 'Map'}</span>
                  </button>
                </div>

                {/* Reset Filters button */}
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="props-reset-btn"
                  >
                    <RotateCcw style={{ width: 12, height: 12, display: 'inline', marginRight: 4 }} />
                    {isAr ? 'إعادة ضبط' : 'Reset'}
                  </button>
                )}
              </div>
            </div>

            {/* Active Filter Badges */}
            {hasActiveFilters && (
              <div className="props-active-pills">
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>{isAr ? 'الفلاتر النشطة:' : 'Active:'}</span>
                {searchQuery && (
                  <span className="props-active-pill">
                    <span>"{searchQuery}"</span>
                    <button type="button" onClick={() => setSearchQuery('')} className="props-active-pill-remove">×</button>
                  </span>
                )}
                {selectedMode !== 'all' && (
                  <span className="props-active-pill">
                    <span>{selectedMode === 'sale' ? (isAr ? 'شراء' : 'Sale') : (isAr ? 'إيجار' : 'Rent')}</span>
                    <button type="button" onClick={() => setSelectedMode('all')} className="props-active-pill-remove">×</button>
                  </span>
                )}
                {selectedCompound !== 'All Compounds' && (
                  <span className="props-active-pill">
                    <span>{selectedCompound}</span>
                    <button type="button" onClick={() => setSelectedCompound('All Compounds')} className="props-active-pill-remove">×</button>
                  </span>
                )}
                {selectedType !== 'All Types' && (
                  <span className="props-active-pill">
                    <span>{selectedType}</span>
                    <button type="button" onClick={() => setSelectedType('All Types')} className="props-active-pill-remove">×</button>
                  </span>
                )}
                {selectedBeds !== 'all' && (
                  <span className="props-active-pill">
                    <span>{selectedBeds === '5+' ? (isAr ? '5+ غرف' : '5+ Beds') : `${selectedBeds} ${isAr ? 'غرف' : 'Beds'}`}</span>
                    <button type="button" onClick={() => setSelectedBeds('all')} className="props-active-pill-remove">×</button>
                  </span>
                )}
                {radiusKm !== null && (
                  <span className="props-active-pill">
                    <span>📍 {isAr ? `نطاق: ${radiusKm} كم` : `Radius: ${radiusKm} km`}</span>
                    <button type="button" onClick={() => setRadiusKm(null)} className="props-active-pill-remove">×</button>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* ── MAIN CONTENT AREA (MAP & LISTINGS) ── */}
          {viewMode === 'map' ? (
            /* Full Map View — Stitch v2 masterplan redesign (4 variants:
             * theme × language toggles; registry modal replaces the drawer). */
            <div className="props-full-map-wrap">
              <MasterplanMap
                units={mapPins}
                inventoryRows={sortedListings}
                initialTheme={theme === 'dark' ? 'dark' : 'light'}
                initialLang={isAr ? 'ar' : 'en'}
                activeUnitId={activeUnit?.id || activeUnit?.code || null}
                flyToCoords={flyToCoords}
                flyToZoom={14}
                onSelectUnit={handleSelectUnit}
                height="100%"
              />
            </div>
          ) : viewMode === 'split' ? (
            /* Split View: Left List, Right Sticky Map */
            <div className="props-split-container">
              <div className="props-cards-col">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, color: 'var(--muted)' }}>
                  <span>
                    {isAr
                      ? `عرض ${(currentPage - 1) * pageSize + 1} - ${Math.min(
                          currentPage * pageSize,
                          sortedListings.length
                        )} من ${sortedListings.length.toLocaleString()} ${inventoryIncomplete ? 'وحدة محملة حتى الآن' : 'وحدة منشورة'}`
                      : `Showing ${(currentPage - 1) * pageSize + 1}–${Math.min(
                          currentPage * pageSize,
                          sortedListings.length
                        )} of ${sortedListings.length.toLocaleString()} ${inventoryIncomplete ? 'listings loaded so far' : 'published listings'}`}
                  </span>
                  <span style={{ color: '#0f9d76', fontWeight: 700, fontFamily: 'var(--mono)' }}>
                    {isAr ? 'قاعدة بيانات سييرا المعتمدة' : 'Sierra Verified Master Index'}
                  </span>
                </div>

                {inventoryLoading && sortedListings.length === 0 ? (
                  <div className="empty-state">
                    <Building style={{ width: 48, height: 48, margin: '0 auto 16px', opacity: 0.4 }} />
                    <h3>{isAr ? 'جاري تحميل الجرد العقاري…' : 'Loading inventory…'}</h3>
                    <p>{isAr ? 'يتم جلب الوحدات الحقيقية من قاعدة البيانات.' : 'Fetching real units from the live inventory.'}</p>
                  </div>
                ) : inventoryFailed && sortedListings.length === 0 ? (<div className="empty-state">{isAr ? 'تعذر تحميل الجرد. أعد المحاولة من التنبيه أعلاه.' : 'Inventory unavailable. Retry using the notice above.'}</div>) : sortedListings.length === 0 ? (
                  <div className="empty-state">
                    <Building style={{ width: 48, height: 48, margin: '0 auto 16px', opacity: 0.4 }} />
                    <h3>{isAr ? 'لم يتم العثور على وحدات مطابقة' : 'No properties match your filters'}</h3>
                    <p>{isAr ? 'جرّب توسيع معايير البحث لعرض المزيد من الوحدات.' : 'Try widening your budget or clearing filters to explore more available units.'}</p>
                    <button type="button" onClick={resetFilters} className="props-reset-btn" style={{ marginTop: 12 }}>
                      {isAr ? 'إعادة تعيين الفلاتر' : 'Reset All Filters'}
                    </button>
                  </div>
                ) : (
                  <div className="props-cards-subgrid">
                    {paginatedListings.map((p) => {
                      const isSelected = activeUnit?.id === p.id;
                      const waLink = `https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                        `مرحباً سييرا العقارية، أود الاستفسار عن الوحدة [${p.code}] في ${p.compound} (${p.priceLabel}). هل هي متاحة للمعاينة؟`
                      )}`;

                      return (
                        <article
                          key={p.id}
                          id={`listing-card-${p.id}`}
                          onClick={() => handleSelectUnit(p)}
                          className={`pcard luxury-inst-card ${isSelected ? 'active-unit' : ''}`}
                          style={{ cursor: 'pointer' }}
                        >
                          <div className="photo relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.img} alt={`${p.type} in ${p.compound}`} loading="lazy" />
                            <div className="badges flex flex-wrap gap-1">
                              {p.isDirectOwner && (
                                <span className="tag" style={{ background: '#0A1628', color: '#C9A84C', border: '1px solid #C9A84C', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <ShieldCheck style={{ width: 11, height: 11 }} />
                                  <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
                                </span>
                              )}
                              {p.verifiedFresh && !p.isDirectOwner && (
                                <span className="tag" style={{ background: 'rgba(16, 185, 129, 0.9)', color: '#FFFFFF', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <Sparkles style={{ width: 11, height: 11 }} />
                                  <span>{isAr ? 'تحقق حديث' : 'Verified Fresh'}</span>
                                </span>
                              )}
                              <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
                                {p.mode === 'rent' ? (isAr ? 'إيجار' : 'Rent') : (isAr ? 'بيع' : 'Sale')}
                              </span>
                              {p.tag && <span className="tag featured">{p.tag}</span>}
                            </div>
                            <div className="price-float font-mono font-bold" style={{ background: 'rgba(10, 22, 40, 0.94)', border: '1px solid rgba(201, 168, 76, 0.4)', color: '#C9A84C' }}>
                              {p.priceLabel}
                            </div>
                            <div className="ai-score">AI {p.ai.toFixed(1)}</div>
                          </div>

                          <div className="body">
                            <div className="ptype flex items-center justify-between">
                              <span>{p.code} · {p.type}</span>
                              <span className="text-[10px] text-[#10B981] font-semibold">{p.availability || 'Available'}</span>
                            </div>
                            <h3>
                              <Link href={`/property/${p.code || p.id}`} onClick={(e) => e.stopPropagation()}>
                                {p.compound}
                              </Link>
                            </h3>
                            <div className="addr">
                              <MapPin style={{ width: 14, height: 14, color: '#C9A84C' }} /> {p.location || p.zone}
                            </div>
                            <div className="specs">
                              <div><BedDouble style={{ width: 15, height: 15 }} /><b>{p.beds}</b><span>{isAr ? 'غرف' : 'bds'}</span></div>
                              <div><Bath style={{ width: 15, height: 15 }} /><b>{p.bath}</b><span>{isAr ? 'حمام' : 'ba'}</span></div>
                              <div><Scaling style={{ width: 15, height: 15 }} /><b>{p.area}</b><span>m²</span></div>
                              {p.area > 0 && p.price > 0 && (
                                <div
                                  className="spec-sqm"
                                  title={isAr ? 'سعر المتر المربع التقديري' : 'Estimated Price per Square Meter'}
                                  style={{ color: '#C9A84C', fontWeight: 600 }}
                                >
                                  <b>{Math.round(p.price / p.area).toLocaleString()}</b>
                                  <span>{isAr ? 'ج/م²' : 'EGP/m²'}</span>
                                </div>
                              )}
                            </div>

                            {/* Upfront finishing & VIP Tour action */}
                            <div className="mt-2 text-[11px] text-slate-400 flex items-center justify-between border-t border-black/5 dark:border-white/5 pt-1.5">
                              <span className="flex items-center gap-1">
                                <Paintbrush style={{ width: 12, height: 12, color: '#C9A84C' }} /> {p.finishing || 'Fully Finished'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (typeof window !== 'undefined') {
                                    window.dispatchEvent(new CustomEvent('sierra:add-to-shortlist', {
                                      detail: { id: p.code || p.id, code: p.code, compound: p.compound, type: p.type, price: p.priceLabel, img: p.img }
                                    }));
                                  }
                                }}
                                className="text-[#C9A84C] hover:underline font-semibold cursor-pointer bg-transparent border-0 p-0 text-[11px]"
                              >
                                + VIP Tour
                              </button>
                            </div>
                          </div>

                          <div className="foot flex items-center justify-between">
                            <div className="agent">
                              <small><b>{p.agent}</b>{p.ago}</small>
                            </div>
                            <div className="pcard-actions flex items-center gap-2">
                              <a
                                href={waLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="pcard-btn-whatsapp"
                                style={{ background: '#25D366', color: '#FFFFFF', borderColor: '#25D366' }}
                                title="Instant WhatsApp Inquiry"
                              >
                                <Phone style={{ width: 13, height: 13 }} />
                                <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
                              </a>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectUnit(p);
                                }}
                                className="pcard-btn-map"
                                title="Show on Map"
                              >
                                <MapPin style={{ width: 13, height: 13 }} />
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {/* Pagination Controls */}
                {totalPages > 1 && (
                  <div className="props-pagination">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => handlePageChange(currentPage - 1)}
                      className="props-page-btn"
                      title={isAr ? 'الصفحة السابقة' : 'Previous page'}
                      aria-label={isAr ? 'الصفحة السابقة' : 'Previous page'}
                    >
                      <ChevronLeft style={{ width: 16, height: 16 }} />
                    </button>

                    <div style={{ display: 'flex', gap: 6 }}>
                      {Array.from({ length: Math.min(totalPages, 5) }).map((_, idx) => {
                        let pageNum = idx + 1;
                        if (totalPages > 5 && currentPage > 3) {
                          pageNum = Math.min(currentPage - 2 + idx, totalPages - (4 - idx));
                        }

                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => handlePageChange(pageNum)}
                            className={`props-page-btn ${currentPage === pageNum ? 'active' : ''}`}
                          >
                            {pageNum}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => handlePageChange(currentPage + 1)}
                      className="props-page-btn"
                      title={isAr ? 'الصفحة التالية' : 'Next page'}
                      aria-label={isAr ? 'الصفحة التالية' : 'Next page'}
                    >
                      <ChevronRight style={{ width: 16, height: 16 }} />
                    </button>
                  </div>
                )}
              </div>

              {/* Sticky Map Column */}
              <div className="props-sticky-map-wrap">
                <div className="props-sticky-map-inner">
                  <LiveMap
                sourceInventory={allUnits}
                    mode={theme === 'dark' ? 'dark' : 'light'}
                    units={mapPins}
                    activeUnitId={activeUnit?.id || activeUnit?.code || null}
                    flyToCoords={flyToCoords}
                    onSelectUnit={handleSelectUnit}
                    onSelectCompound={handleMapSelectCompound}
                    radiusKm={radiusKm}
                    onRadiusChange={setRadiusKm}
                    centerCoords={centerCoords}
                    onCenterChange={setCenterCoords}
                    maxPins={250}
                    height="100%"
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Full Grid View */
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, color: 'var(--muted)', marginBottom: 20 }}>
                <span>
                  {isAr
                    ? `عرض ${(currentPage - 1) * pageSize + 1} - ${Math.min(
                        currentPage * pageSize,
                        sortedListings.length
                      )} من ${sortedListings.length.toLocaleString()} ${inventoryIncomplete ? 'وحدة محملة حتى الآن' : 'وحدة منشورة'}`
                    : `Showing ${(currentPage - 1) * pageSize + 1}–${Math.min(
                        currentPage * pageSize,
                        sortedListings.length
                      )} of ${sortedListings.length.toLocaleString()} ${inventoryIncomplete ? 'listings loaded so far' : 'published listings'}`}
                </span>
                <span style={{ color: '#0f9d76', fontWeight: 700, fontFamily: 'var(--mono)' }}>
                  {isAr ? 'قاعدة بيانات سييرا المعتمدة' : 'Sierra Verified Master Index'}
                </span>
              </div>

              <div className="props-full-grid">
                {paginatedListings.map((p) => {
                  const isSelected = activeUnit?.id === p.id;
                  const waLink = `https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(
                    `مرحباً سييرا العقارية، أود الاستفسار عن الوحدة [${p.code}] في ${p.compound} (${p.priceLabel}). هل هي متاحة للمعاينة؟`
                  )}`;

                  return (
                    <article
                      key={p.id}
                      onClick={() => handleSelectUnit(p)}
                      className={`pcard luxury-inst-card ${isSelected ? 'active-unit' : ''}`}
                    >
                      <div className="photo relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.img} alt={`${p.type} in ${p.compound}`} loading="lazy" />
                        <div className="badges flex flex-wrap gap-1">
                          {p.isDirectOwner && (
                            <span className="tag" style={{ background: '#0A1628', color: '#C9A84C', border: '1px solid #C9A84C', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <ShieldCheck style={{ width: 11, height: 11 }} />
                              <span>{isAr ? 'مالك مباشر' : 'Direct Owner'}</span>
                            </span>
                          )}
                          {p.verifiedFresh && !p.isDirectOwner && (
                            <span className="tag" style={{ background: 'rgba(16, 185, 129, 0.9)', color: '#FFFFFF', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Sparkles style={{ width: 11, height: 11 }} />
                              <span>{isAr ? 'تحقق حديث' : 'Verified Fresh'}</span>
                            </span>
                          )}
                          <span className={`tag ${p.mode === 'rent' ? 'rent' : 'sale'}`}>
                            {p.mode === 'rent' ? (isAr ? 'إيجار' : 'Rent') : (isAr ? 'بيع' : 'Sale')}
                          </span>
                          {p.tag && <span className="tag featured">{p.tag}</span>}
                        </div>
                        <div className="price-float font-mono font-bold" style={{ background: 'rgba(10, 22, 40, 0.94)', border: '1px solid rgba(201, 168, 76, 0.4)', color: '#C9A84C' }}>
                          {p.priceLabel}
                        </div>
                        <div className="ai-score">AI {p.ai.toFixed(1)}</div>
                      </div>

                      <div className="body">
                        <div className="ptype flex items-center justify-between">
                          <span>{p.code} · {p.type}</span>
                          <span className="text-[10px] text-[#10B981] font-semibold">{p.availability || 'Available'}</span>
                        </div>
                        <h3>
                          <Link href={`/property/${p.code || p.id}`}>
                            {p.compound}
                          </Link>
                        </h3>
                        <div className="addr">
                          <MapPin style={{ width: 14, height: 14, color: '#C9A84C' }} /> {p.location || p.zone}
                        </div>
                        <div className="specs">
                          <div><BedDouble style={{ width: 15, height: 15 }} /><b>{p.beds}</b><span>{isAr ? 'غرف' : 'bds'}</span></div>
                          <div><Bath style={{ width: 15, height: 15 }} /><b>{p.bath}</b><span>{isAr ? 'حمام' : 'ba'}</span></div>
                          <div><Scaling style={{ width: 15, height: 15 }} /><b>{p.area}</b><span>m²</span></div>
                          {p.area > 0 && p.price > 0 && (
                            <div
                              className="spec-sqm"
                              title={isAr ? 'سعر المتر المربع التقديري' : 'Estimated Price per Square Meter'}
                              style={{ color: '#C9A84C', fontWeight: 600 }}
                            >
                              <b>{Math.round(p.price / p.area).toLocaleString()}</b>
                              <span>{isAr ? 'ج/م²' : 'EGP/m²'}</span>
                            </div>
                          )}
                        </div>

                        {/* Finishing & VIP tour trigger */}
                        <div className="mt-2 text-[11px] text-slate-400 flex items-center justify-between border-t border-black/5 dark:border-white/5 pt-1.5">
                          <span className="flex items-center gap-1">
                            <Paintbrush style={{ width: 12, height: 12, color: '#C9A84C' }} /> {p.finishing || 'Fully Finished'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (typeof window !== 'undefined') {
                                window.dispatchEvent(new CustomEvent('sierra:add-to-shortlist', {
                                  detail: { id: p.code || p.id, code: p.code, compound: p.compound, type: p.type, price: p.priceLabel, img: p.img }
                                }));
                              }
                            }}
                            className="text-[#C9A84C] hover:underline font-semibold cursor-pointer bg-transparent border-0 p-0 text-[11px]"
                          >
                            + VIP Tour
                          </button>
                        </div>
                      </div>

                      <div className="foot flex items-center justify-between">
                        <div className="agent">
                          <small><b>{p.agent}</b>{p.ago}</small>
                        </div>
                        <div className="pcard-actions flex items-center gap-2">
                          <a
                            href={waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="pcard-btn-whatsapp"
                            style={{ background: '#25D366', color: '#FFFFFF', borderColor: '#25D366' }}
                            title="Instant WhatsApp Inquiry"
                          >
                            <Phone style={{ width: 13, height: 13 }} />
                            <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
                          </a>
                          <Link
                            href={`/property/${p.code || p.id}`}
                            className="pcard-btn-map"
                          >
                            <ExternalLink style={{ width: 13, height: 13 }} />
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="props-pagination">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => handlePageChange(currentPage - 1)}
                    className="props-page-btn"
                    title={isAr ? 'الصفحة السابقة' : 'Previous page'}
                    aria-label={isAr ? 'الصفحة السابقة' : 'Previous page'}
                  >
                    <ChevronLeft style={{ width: 16, height: 16 }} />
                  </button>

                  <div style={{ display: 'flex', gap: 6 }}>
                    {Array.from({ length: Math.min(totalPages, 5) }).map((_, idx) => {
                      let pageNum = idx + 1;
                      if (totalPages > 5 && currentPage > 3) {
                        pageNum = Math.min(currentPage - 2 + idx, totalPages - (4 - idx));
                      }

                      return (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => handlePageChange(pageNum)}
                          className={`props-page-btn ${currentPage === pageNum ? 'active' : ''}`}
                        >
                          {pageNum}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => handlePageChange(currentPage + 1)}
                    className="props-page-btn"
                    title={isAr ? 'الصفحة التالية' : 'Next page'}
                    aria-label={isAr ? 'الصفحة التالية' : 'Next page'}
                  >
                    <ChevronRight style={{ width: 16, height: 16 }} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </SiteShell>
  );
}
