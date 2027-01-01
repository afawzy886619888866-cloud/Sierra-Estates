'use client';
import { fetchInventoryResponse } from '@/lib/client/inventory-pages';
import { migrateMediaUrl } from '@/lib/media/remote-media';
import { SiteConfig } from '@/lib/config';

/** Port of deploy/index.html with direct 3D virtual tour and embedded interactive masterplan map. */
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  FileSpreadsheet,
  Sun,
  Moon,
  ArrowRight, Radar, TrendingUp, HeartHandshake, BadgeCheck, Search, Map as MapIcon,
  Star, Send, CheckCircle, Plus, Phone, Mail, RotateCcw, Sparkles, ShieldCheck,
} from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import PropertyCard, { type CardListing, type PropertyCardVariant } from '@/components/site/PropertyCard';
import SmartFilterBar from '@/components/site/SmartFilterBar';
import {
  RENT_BUDGET_LADDER,
  SALE_BUDGET_LADDER,
  budgetBounds,
  unitMatchesCondition,
  unitPriceEgp,
  type SmartFilterValue,
} from '@/lib/site/smart-search';
import HomeHeroEditorial from '@/components/site/HomeHeroEditorial';
import HomeIntelLab, { type IntelComp } from '@/components/site/HomeIntelLab';
import { AI_ICONS } from '@/components/site/AiIcons';
import { useSite } from '@/lib/site/SiteContext';
import { readBaths } from '@/lib/site/unit-fields';
import { HZDATA } from '@/lib/site/data';
import { COMPOUND_CATALOG } from '@/lib/site/compound-catalog';
import { isStockPhotoUrl } from '@/lib/site/luxury-images';
// 2026-12-28: inside the Arabic tree a link stays in the Arabic tree wherever an
// Arabic page exists, and says so when it does not (S38).
import { localizedHref, crossLanguageNote } from '@/lib/site/arabic-routes';
import type { MapCompound } from '@/components/site/CompoundsMap';
import { PINNED_COMPOUNDS, UNPINNED_COMPOUNDS, SHEET_TOTALS } from '@/lib/site/compounds-source';

const HomeAreaMap = dynamic(() => import('@/components/site/HomeAreaMap'), {
  ssr: false,
  loading: () => <div style={{ height: 520 }} aria-hidden="true" />,
});

const PropertyShowcaseVideo = dynamic(() => import('@/components/site/PropertyShowcaseVideo'), {
  ssr: false,
  loading: () => <div style={{ height: 360, background: 'rgba(255,255,255,0.03)', borderRadius: 16 }} />,
});

const VirtualTourBanner = dynamic(() => import('@/components/site/VirtualTourBanner'), {
  ssr: false,
  loading: () => (
    <div style={{ display: 'grid', placeItems: 'center', height: 480, background: '#071523', borderRadius: 18, color: '#E9C176', fontSize: 14, fontWeight: 600 }}>
      Loading 3D Walkthrough…
    </div>
  ),
});

const CompoundExcelSheetModal = dynamic(() => import('@/components/site/CompoundExcelSheetModal'), {
  ssr: false,
});
const UnitDetailModal = dynamic(() => import('@/components/MasterRegistryMap/UnitDetailModal').then(m => m.UnitDetailModal), {
  ssr: false,
});
import type { UnitListing as CadastralUnitListing } from '@/components/MasterRegistryMap/registryData';

// Flag-pin press now opens the compact in-map units deck rendered by
// CompoundsMap itself — no fullscreen modal needed on the homepage.
const COMPOUND_PICKS = ['Hyde Park', 'Mivida', 'Mountain View iCity', 'Eastown', 'Villette', 'Taj City', 'Al Rehab', 'Madinaty'];
const SITE_COMPOUNDS = HZDATA.compounds as MapCompound[];

const AI_TOOLS = [
  { k: 'radar', t: 'aiRadarT', s: 'aiRadarS', live: true, href: '/net' },
  { k: 'engine', t: 'ai1t', s: 'ai1s', live: true, href: '/ai-engine' },
  { k: 'match', t: 'ai2t', s: 'ai2s', href: '/matches' },
  { k: 'roi', t: 'ai3t', s: 'ai3s', href: '/roi' },
  { k: 'price', t: 'ai4t', s: 'ai4s', href: '/pricing' },
  { k: 'dream', t: 'ai5t', s: 'ai5s', href: '/advice' },
  { k: 'imap', t: 'ai6t', s: 'ai6s', href: '/compounds' },
  { k: 'tour', t: 'ai7t', s: 'ai7s', href: '/virtual-tour' },
];

const TICKER_EN = ['Fifth Settlement property sale and rental', 'Explore published listings', 'Confirm photos and availability with an advisor'];
const TICKER_AR = ['بيع وإيجار عقارات التجمع الخامس', 'استكشف السجلات المنشورة', 'أكد الصور والتوافر مع المستشار'];

const SMART_POPULAR_COMPOUNDS = new Set([
  'Cairo Plaza', 'Mivida', 'Hyde Park', 'Mountain View iCity',
  'Eastown', 'Villette', 'Al Rehab', 'Madinaty',
]);

export default function HomePage({ initialListingCount = null }: { initialListingCount?: number | null } = {}) {
  const { t, isAr, theme } = useSite();
  const [listings, setListings] = useState<CardListing[]>([]);
  const [cardVariant, setCardVariant] = useState<PropertyCardVariant>('showcase');
  const [intelComps, setIntelComps] = useState<IntelComp[]>([]);
  const [inventoryStatus, setInventoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // Seeded from the server count (app/(en)/(site)/page.tsx) so the tile has a
  // number on first paint; the inventory walk only fills it in when the
  // server could not.
  const [liveTotalCount, setLiveTotalCount] = useState<number | null>(initialListingCount);
  const allCompounds = HZDATA.compounds as MapCompound[];

  /**
   * Compounds we actually hold units in.
   *
   * The map used to plot every compound in HZDATA - all 62 - whether or not we
   * had a single unit in it, so a pin could open onto nothing. The owner's rule
   * is that the map shows the compounds we have units for and nothing else.
   *
   * The authority is the generated catalogue (lib/site/compound-catalog.ts),
   * which is built from public.compounds plus live inventory and is the same
   * list the /request form offers, so it stays true when inventory changes
   * without anyone editing the site. Aliases are folded in so a catalogue name
   * that differs from the HZDATA label still matches.
   */
  const compoundsWithUnits = useMemo(() => {
    const names = new Set<string>();
    for (const entry of COMPOUND_CATALOG) {
      if (!(entry.c > 0)) continue;
      names.add(entry.n.trim().toLowerCase());
      for (const alias of entry.a ?? []) names.add(alias.trim().toLowerCase());
    }
    return names;
  }, []);

  // Fetch real inventory from /api/inventory (Supabase + master Excel inventory) on mount
  useEffect(() => {
    let active = true;
    fetchInventoryResponse('/api/inventory?limit=300&comps=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (!data?.units || !Array.isArray(data.units)) {
          setInventoryStatus('error');
          return;
        }
        setInventoryStatus('ready');
        if (Array.isArray(data.comps)) setIntelComps(data.comps);
        const segmentsTotal =
          data.segments && typeof data.segments === 'object'
            ? Object.values(data.segments as Record<string, unknown>).reduce<number>(
                (sum, v) => sum + (Number.isFinite(Number(v)) ? Number(v) : 0),
                0
              )
            : 0;
        const reportedTotal = Math.max(
          segmentsTotal,
          Number(data.totalCount ?? data.total ?? data.count ?? data.units.length)
        );
        if (initialListingCount === null && Number.isFinite(reportedTotal) && reportedTotal > 0) {
          setLiveTotalCount(reportedTotal);
        }
        if (data.units.length === 0) { setListings([]); return; }
        // THE MAP SHOWS THE CURATED PART (owner decision 2026-12-18 4:35pm:
        // owner-direct first, then the best 100 of the rest). The payload is the
        // whole available-with-photos surface the site carries, so the map picks
        // its showcase out of it instead of the site hiding the rest.
        const mapUnits = data.units.filter((u: any) => u.curated !== false);
        const mapped: CardListing[] = mapUnits.map((u: any, i: number) => {
          // §21 no-fabrication: real prices & verified direct owner detection
          const price = Number(u.price || u.price_egp || 0);
          const egpM = u.egpM || (price > 0 ? Number((price / 1000000).toFixed(1)) : 0);
          const usd = u.usd || (price > 0 ? (u.mode === 'rent' ? Math.round(price / 50) : Math.round(price / 48.5)) : 0);
          const isDirectOwner = Boolean(
            u.isDirectOwner ||
            u.advertiserType === 'Direct Owner' ||
            u.advertiser_type === 'Direct Owner' ||
            (typeof u.segment === 'string' && u.segment.includes('owner')) ||
            String(u.code || '').startsWith('DO-') ||
            String(u.code || '').startsWith('WA-')
          );
          return {
            id: u.id || `REAL-${i + 1}`,
            code: u.code || `SE-REAL-${i + 1}`,
            cmp: u.compound || u.location || '',
            zone: u.zone || '',
            type: u.propertyType || u.type || '',
            beds: u.beds || 0,
            bath: readBaths(u),
            area: u.area || 0,
            price,
            egpM: egpM > 0 ? egpM : 0,
            usd: usd > 0 ? usd : 0,
            ai: u.aiScore || 0,
            tag: u.tag || (isDirectOwner ? (isAr ? 'مالك مباشر' : 'Direct Owner') : null),
            mode: u.mode || 'sale',
            agent: isDirectOwner ? (isAr ? 'مالك مباشر موثق' : 'Verified Direct Owner') : 'Sierra Advisor Desk',
            img: (u.img && !isStockPhotoUrl(u.img)) ? u.img : '',
            imgCurated: !u.img || isStockPhotoUrl(u.img) || u.img.includes('placeholder'),
            whatsapp: `https://wa.me/${SiteConfig.contact.whatsapp}`,
            segment: u.segment || (u.mode === 'rent' ? (isDirectOwner ? 'owners_rent' : 'broker_rent') : (isDirectOwner ? 'owners_buy' : 'broker_buy')),
            finishing: u.finishing || u.finishingQuality || u.furnishing || (u.furnished ? 'furnished' : ''),
            tags: Array.isArray(u.tags) ? u.tags : [],
            isDirectOwner,
            ownerType: isDirectOwner ? 'owner' : 'broker',
          };
        });
        setListings(mapped);
      })
      .catch((err) => {
        if (active) { setInventoryStatus('error'); setListings([]); }
        console.warn('[HomePage] Live inventory fetch error:', err);
      });
    return () => {
      active = false;
    };
  }, [isAr]);

  const [inqMode, setInqMode] = useState<'buy' | 'rent' | 'sell'>('buy');
  const [searchMode, setSearchMode] = useState<'buy' | 'rent' | 'new'>('buy');
  const [search, setSearch] = useState({ compound: '', type: '', beds: '0', price: '', condition: '' });
  const [selectedMapCompound, setSelectedMapCompound] = useState<string | null>(null);
  const [hoveredMapCompound, setHoveredMapCompound] = useState<string | null>(null);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [inspectedMapUnit, setInspectedMapUnit] = useState<CadastralUnitListing | null>(null);
  const [sheetModalCompound, setSheetModalCompound] = useState<string | null>(null);
  const [homepageMapTheme, setHomepageMapTheme] = useState<'light' | 'dark'>('light');
  const [sent, setSent] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [form, setForm] = useState({
    name: '', phone: '', email: '', zone: '', type: '', budget: '',
  });

  const handleLocateOnMap = (compoundName: string) => {
    setSelectedMapCompound(compoundName);
    scrollToInteractiveMap();
  };

  // Explicit offset scroll (sticky nav) instead of scrollIntoView: reliable on every browser.
  const scrollToInteractiveMap = () => {
    const el = document.getElementById('interactive-map');
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const top = el.getBoundingClientRect().top + window.scrollY - 76;
    window.scrollTo({ top: Math.max(top, 0), behavior: reduce ? 'auto' : 'smooth' });
  };

  const [liveCompoundUnits, setLiveCompoundUnits] = useState<CardListing[]>([]);
  const [compoundLoading, setCompoundLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!selectedMapCompound) {
      setLiveCompoundUnits([]);
      setCompoundLoading(false);
      return;
    }
    let cancelled = false;
    setCompoundLoading(true);
    fetchInventoryResponse(`/api/inventory?compound=${encodeURIComponent(selectedMapCompound)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        setCompoundLoading(false);
        if (!data?.units || !Array.isArray(data.units)) return;
        const mapped: CardListing[] = data.units.map((u: any, i: number) => {
          const price = Number(u.price || u.price_egp || 0);
          const egpM = u.egpM || (price > 0 ? Number((price / 1000000).toFixed(1)) : 0);
          const usd = u.usd || (price > 0 ? (u.mode === 'rent' ? Math.round(price / 50) : Math.round(price / 48.5)) : 0);
          const isDirectOwner = Boolean(
            u.isDirectOwner ||
            u.advertiserType === 'Direct Owner' ||
            u.advertiser_type === 'Direct Owner' ||
            (typeof u.segment === 'string' && u.segment.includes('owner')) ||
            String(u.code || '').startsWith('DO-') ||
            String(u.code || '').startsWith('WA-')
          );
          return {
            id: u.id || `LIVE-${i + 1}`,
            code: u.code || `SE-LIVE-${i + 1}`,
            cmp: u.compound || selectedMapCompound,
            zone: u.zone || '',
            type: u.propertyType || u.type || '',
            beds: u.beds || 0,
            bath: readBaths(u),
            area: u.area || 0,
            price,
            egpM: egpM > 0 ? egpM : 0,
            usd: usd > 0 ? usd : 0,
            ai: u.aiScore || 0,
            tag: u.isNewListing ? (isAr ? 'عقار جديد' : 'New Listing') : (isDirectOwner ? (isAr ? 'مالك مباشر' : 'Direct Owner') : null),
            mode: u.mode || 'sale',
            agent: isDirectOwner ? (isAr ? 'مالك مباشر موثق' : 'Verified Direct Owner') : 'Sierra Advisor Desk',
            img: (u.img && !isStockPhotoUrl(u.img)) ? u.img : '',
            imgCurated: !u.img || isStockPhotoUrl(u.img) || u.img.includes('placeholder'),
            whatsapp: `https://wa.me/${SiteConfig.contact.whatsapp}`,
            segment: u.segment || (u.mode === 'rent' ? (isDirectOwner ? 'owners_rent' : 'broker_rent') : (isDirectOwner ? 'owners_buy' : 'broker_buy')),
            finishing: u.finishing || u.finishingQuality || u.furnishing || (u.furnished ? 'furnished' : ''),
            isDirectOwner,
            ownerType: isDirectOwner ? 'owner' : 'broker',
          };
        });
        setLiveCompoundUnits(mapped);
      })
      .catch((err) => {
        if (!cancelled) setCompoundLoading(false);
        console.warn('[HomePage] live compound units fetch error:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMapCompound, isAr]);

  const matchingCompoundListings = useMemo(() => {
    if (!selectedMapCompound) return [];
    const target = selectedMapCompound.toLowerCase().trim();
    const staticMatches = listings.filter((p) => {
      const cmp = (p.cmp || '').toLowerCase();
      return cmp.includes(target) || target.includes(cmp);
    });
    const all = [...liveCompoundUnits, ...staticMatches];
    const seen = new Set<string>();
    return all.filter((item) => {
      const key = item.code || String(item.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [listings, selectedMapCompound, liveCompoundUnits]);

  const [featuredFilter, setFeaturedFilter] = useState<'all' | 'owner' | 'rent' | 'sale'>('all');

  const displayedFeatured = useMemo(() => {
    let pool = [...listings];
    if (featuredFilter === 'owner') {
      const ownerUnits = pool.filter((p) => p.isDirectOwner);
      if (ownerUnits.length > 0) pool = ownerUnits;
    } else if (featuredFilter === 'rent') {
      const rentUnits = pool.filter((p) => p.mode === 'rent');
      if (rentUnits.length > 0) pool = rentUnits;
    } else if (featuredFilter === 'sale') {
      const saleUnits = pool.filter((p) => p.mode === 'sale');
      if (saleUnits.length > 0) pool = saleUnits;
    }

    // Prioritize units with real verified photos and high AI recommendation scores
    const sorted = pool.sort((a, b) => {
      const aPhoto = a.img && !a.img.includes('placeholder') ? 1 : 0;
      const bPhoto = b.img && !b.img.includes('placeholder') ? 1 : 0;
      if (bPhoto !== aPhoto) return bPhoto - aPhoto;
      return (b.ai || 0) - (a.ai || 0);
    });
    return sorted.slice(0, 8);
  }, [listings, featuredFilter]);

  const ticker = useMemo(() => {
    const items = isAr ? TICKER_AR : TICKER_EN;
    return items.concat(items);
  }, [isAr]);

  const searchHref = useMemo(() => {
    const params = new URLSearchParams();
    if (searchMode !== 'buy') params.set('mode', searchMode === 'rent' ? 'rent' : 'sale');
    if (search.compound.trim()) params.set('compound', search.compound.trim());
    if (search.type) params.set('type', search.type);
    if (search.beds !== '0') params.set('beds', search.beds);
    if (search.price) params.set('price', search.price);
    if (search.condition) params.set('condition', search.condition);
    const query = params.toString();
    return localizedHref(query ? `/properties?${query}` : '/properties', isAr);
  }, [search, searchMode, isAr]);

  const netRadarHref = useMemo(() => {
    const params = new URLSearchParams();
    if (searchMode !== 'buy') params.set('mode', searchMode === 'rent' ? 'rent' : 'sale');
    if (search.compound.trim()) params.set('compound', search.compound.trim());
    if (search.type) params.set('type', search.type);
    if (search.beds !== '0') params.set('beds', search.beds);
    if (search.price) params.set('price', search.price);
    const query = params.toString();
    return query ? `/net?${query}` : '/net';
  }, [search, searchMode]);

  const compoundTiles = useMemo(
    () => COMPOUND_PICKS.flatMap((n) => {
      const compound = SITE_COMPOUNDS.find((item) => item.n === n);
      return compound
        ? [
            {
              n,
              c: compound,
              // THE LAST FOREIGN HOST ON THIS PAGE (2026-12-24). Every other
              // photo here goes through the media map; these eight compound
              // tiles read the hero image straight out of the static data, so
              // the homepage still served Property Finder's CDN after the site
              // had moved its listing photography to our own storage. They are
              // all in the map, so mapping them is a lookup, not a copy.
              img: migrateMediaUrl((HZDATA.compoundImgs as Record<string, string>)[n]) ?? '',
            },
          ]
        : [];
    }),
    []
  );

  const compoundOptions = useMemo(
    () => {
      const list = (HZDATA.compounds as MapCompound[]).map((c) => ({
        name: c.n,
        zone: c.z,
        popular: SMART_POPULAR_COMPOUNDS.has(c.n),
      }));
      // Cairo Plaza is the featured project, so it sits at the end of the list
      // instead of at the top (same convention as the compounds map list).
      return [
        ...list.filter((c) => c.name !== 'Cairo Plaza'),
        ...list.filter((c) => c.name === 'Cairo Plaza'),
      ];
    },
    []
  );

  const matchingCount = useMemo(() => {
    const { min, max } = budgetBounds(search.price, searchMode === 'rent' ? RENT_BUDGET_LADDER : SALE_BUDGET_LADDER);
    return listings.filter((item) => {
      if (searchMode === 'rent' && item.mode !== 'rent') return false;
      if (searchMode === 'buy' && item.mode === 'rent') return false;
      if (search.compound.trim()) {
        const cpd = (item.cmp || item.zone || '').toLowerCase();
        if (!cpd.includes(search.compound.toLowerCase().trim())) return false;
      }
      if (search.type && item.type) {
        if (!item.type.toLowerCase().includes(search.type.toLowerCase())) return false;
      }
      if (search.beds !== '0' && item.beds) {
        if (item.beds < parseInt(search.beds, 10)) return false;
      }
      if (min !== undefined || max !== undefined) {
        const p = unitPriceEgp({ mode: item.mode, price: item.price, egpM: item.egpM });
        if (p > 0) {
          if (min !== undefined && p < min) return false;
          if (max !== undefined && p > max) return false;
        }
      }
      if (search.condition && !unitMatchesCondition({ finishing: item.finishing }, search.condition)) return false;
      return true;
    }).length;
  }, [listings, searchMode, search]);

  const hasActiveFilters = Boolean(search.compound || search.type || search.beds !== '0' || search.price || search.condition);

  // The map answers the filter: it plots only the compounds that match what the
  // visitor picked, and it does not render at all until they pick something.
  /** How many compounds the map actually draws. Derived, never written down. */
  const unitsCompoundCount = useMemo(
    () => allCompounds.filter((c) => compoundsWithUnits.has(c.n.trim().toLowerCase())).length,
    [allCompounds, compoundsWithUnits]
  );

  // The map draws the compounds the sheet says exist, and only the ones a source
  // could place. `lib/site/compounds-source.ts` is that list: a compound with no
  // verified point is listed under the map with a reason instead of a pin.
  const mapAreas = useMemo(() => {
    const q = search.compound.trim().toLowerCase();
    const list = q ? PINNED_COMPOUNDS.filter((c) => c.name.toLowerCase().includes(q)) : PINNED_COMPOUNDS;
    return list.map((c) => ({ n: c.name, c: [c.lat as number, c.lng as number] as [number, number] }));
  }, [search.compound]);

  useEffect(() => {
    if (!hasActiveFilters) return;
    const t = window.setTimeout(() => {
      document.getElementById('interactive-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveFilters]);
  const handleResetFilters = () => {
    setSearch({ compound: '', type: '', beds: '0', price: '', condition: '' });
    setSearchMode('buy');
  };

  /** Bridge between SmartFilterBar state and the hero search state. */
  const handleSmartChange = (v: SmartFilterValue) => {
    const nextPurpose: 'buy' | 'rent' = v.purpose === 'rent' ? 'rent' : 'buy';
    setSearchMode((prev) => (prev === 'new' ? nextPurpose : prev === nextPurpose ? prev : nextPurpose));
    setSelectedMapCompound(v.compound || null);
    setSearch({
      compound: v.compound,
      type: v.unitType,
      beds: v.rooms || '0',
      price: v.budget,
      condition: v.condition,
    });
  };

  async function submitInquiry(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, intent: inqMode, source: 'portal_home_inquiry' }),
      });
      // Honesty fix: the success card previously rendered even when the
      // POST failed (a 422 from the old required-email schema was shown to
      // the visitor as "your inquiry has been received" — the lead was
      // silently dropped). The confirmation now appears only on a real 2xx.
      if (res.ok) {
        setSent(true);
      } else {
        console.warn('[HomePage] Lead submission returned', res.status);
        setSubmitFailed(true);
      }
    } catch (err) {
      console.warn('[HomePage] Lead submission failed:', err);
      setSubmitFailed(true);
    }
  }

  return (
    <SiteShell active="home">
      <HomeHeroEditorial compoundCount={SHEET_TOTALS.compounds} />

      {/* SEARCH CARD */}
      <div className="wrap searchbar">
        <div
          className="search-card rv"
          style={{
            padding: '6px',
            background: theme === 'light' ? 'rgba(255, 255, 255, 0.94)' : 'rgba(255, 255, 255, 0.03)',
            borderRadius: '24px',
            backdropFilter: 'blur(24px)',
            border: theme === 'light' ? '1px solid rgba(0, 0, 0, 0.08)' : '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: theme === 'light' ? '0 20px 48px rgba(0,0,0,0.05), 0 2px 6px rgba(0,0,0,0.02)' : '0 24px 64px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.1)',
          }}
        >
          <div
            className="search-card-inner"
            style={{
              background: theme === 'light' ? '#ffffff' : 'rgba(15, 23, 42, 0.72)',
              borderRadius: '18px',
              padding: '18px',
              border: theme === 'light' ? '1px solid rgba(0, 0, 0, 0.04)' : 'none',
              boxShadow: theme === 'light' ? 'none' : 'inset 0 1px 4px rgba(0,0,0,0.5)',
            }}
          >
            {/* Top Bar: Tabs + Live Match Counter + Reset Button */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 14,
              }}
            >
              <div className="search-tabs" role="group" aria-label={isAr ? 'نوع البحث' : 'Search type'} style={{ margin: 0 }}>
                {(['buy', 'rent', 'new'] as const).map((mode) => (
                  <button
                    key={mode}
                    className={searchMode === mode ? 'active' : undefined}
                    type="button"
                    onClick={() => {
                      setSearchMode(mode);
                      setSearch((prev) => ({ ...prev, price: '0' }));
                    }}
                    style={{ transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1), background 0.3s ease' }}
                  >
                    {t(mode === 'buy' ? 'tabBuy' : mode === 'rent' ? 'tabRent' : 'tabNew')}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {/* Live Match Counter Pill */}
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 12px',
                    borderRadius: 999,
                    background: theme === 'light' ? 'rgba(184, 151, 88, 0.12)' : 'rgba(201, 148, 54, 0.12)',
                    border: theme === 'light' ? '1px solid rgba(184, 151, 88, 0.28)' : '1px solid rgba(201, 148, 54, 0.3)',
                    color: theme === 'light' ? '#8a6a2c' : '#e9c176',
                    fontSize: 11.5,
                    fontWeight: 700,
                  }}
                >
                  <Sparkles style={{ width: 13, height: 13 }} />
                  <span>
                    {hasActiveFilters && matchingCount > 0
                      ? (isAr ? `${matchingCount.toLocaleString()} سجل مطابق` : `${matchingCount.toLocaleString()} matching records`)
                      : (liveTotalCount === null ? (isAr ? 'جاري تحميل السجلات' : 'Loading catalog records') : (isAr ? `${liveTotalCount.toLocaleString()} سجل منشور` : `${liveTotalCount.toLocaleString()} published records`))}
                  </span>
                </div>

                {/* Reset Filters */}
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '5px 10px',
                      borderRadius: 999,
                      background: theme === 'light' ? 'rgba(0, 0, 0, 0.04)' : 'rgba(255, 255, 255, 0.06)',
                      border: theme === 'light' ? '1px solid rgba(0, 0, 0, 0.08)' : '1px solid rgba(255, 255, 255, 0.15)',
                      color: theme === 'light' ? '#424245' : 'rgba(255, 255, 255, 0.75)',
                      fontSize: 11,
                      cursor: 'pointer',
                      transition: 'all 0.2s ease',
                    }}
                    title={isAr ? 'إعادة ضبط كل الفلاتر' : 'Reset all search filters'}
                  >
                    <RotateCcw style={{ width: 11, height: 11 }} />
                    <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* SMART COMPACT FILTER — dropdown chips: compound/area, rooms, budget, unit type, condition */}
            <div className="search-fields" style={{ display: 'block' }}>
              <SmartFilterBar
                value={{
                  purpose: searchMode === 'rent' ? 'rent' : 'sale',
                  compound: search.compound,
                  rooms: search.beds === '0' ? '' : search.beds,
                  budget: search.price,
                  unitType: search.type,
                  condition: search.condition,
                }}
                onChange={handleSmartChange}
                compounds={compoundOptions}
                showPurpose={false}
                showCondition
                onReset={handleResetFilters}
                idPrefix="hero"
              />

              {/* Unit type / bedrooms / budget pills → replaced by SmartFilterBar above */}

              {/* Action Buttons */}
              <div className="field searchbtn" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Link
                  href={searchHref}
                  className="btn btn-pri"
                  id="hero-search-btn"
                  style={{
                    transform: 'translateZ(0)',
                    transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
                    cursor: 'pointer',
                  }}
                  onMouseDown={(e) => (e.currentTarget.style.transform = 'scale(0.95)')}
                  onMouseUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
                  onMouseLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
                >
                  <Search className="i" /> <span>{t('search')}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    if (search.compound.trim()) {
                      handleLocateOnMap(search.compound.trim());
                    } else {
                      scrollToInteractiveMap();
                    }
                  }}
                  className="btn"
                  id="hero-map-locate-btn"
                  title={isAr ? 'عرض وتحديد النتائج على الخريطة التفاعلية' : 'Explore Results on Interactive Masterplan Map'}
                  style={{
                    background: 'rgba(255, 255, 255, 0.08)',
                    backdropFilter: 'blur(8px)',
                    color: '#e2e8f0',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '0 14px',
                    borderRadius: 12,
                    height: 44,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <MapIcon className="i" style={{ width: 15, height: 15, color: '#e9c176' }} />
                  <span>{isAr ? 'الخريطة' : 'Map View'}</span>
                </button>
                <Link
                  href={netRadarHref}
                  className="btn"
                  id="hero-radar-btn"
                  title={isAr ? 'فتح رادار اصطياد وتأكيد الوحدات' : 'Open Listing Net Radar'}
                  style={{
                    background: 'linear-gradient(135deg, #c99436, #e9c176)',
                    color: '#0d0d0f',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    border: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '0 16px',
                    borderRadius: 12,
                    height: 44,
                    textDecoration: 'none',
                  }}
                >
                  <Radar className="i" /> <span>{isAr ? 'رادار الوحدات' : 'Listing Net'}</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* FEATURED PROPERTIES */}
      <section className="block" id="properties">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{t('eyeList')}</div>
              <h2>{t('featTit')}</h2>
              <p>{t('featSub')}</p>

              {/* Inventory Filter & Card Style Variation Controls */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
                {/* Inventory Category Filter Pills */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--muted, #94a3b8)', marginRight: 4 }}>
                    {isAr ? 'تصفية العقارات:' : 'Filter Units:'}
                  </span>
                  {([
                    { id: 'all', label: isAr ? 'جميع العقارات' : 'All Listings' },
                    { id: 'owner', label: isAr ? 'مباشر من المالك' : 'Direct Owner' },
                    { id: 'sale', label: isAr ? 'إعادة بيع' : 'Resale' },
                    { id: 'rent', label: isAr ? 'إيجار شهري' : 'Rent' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFeaturedFilter(opt.id)}
                      aria-pressed={featuredFilter === opt.id}
                      style={{
                        minHeight: 44,
                        padding: '8px 14px',
                        borderRadius: 20,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: `1px solid ${featuredFilter === opt.id ? 'var(--pri)' : 'var(--line)'}`,
                        background: featuredFilter === opt.id ? 'var(--pri)' : 'var(--surface)',
                        color: featuredFilter === opt.id ? '#0A192F' : 'var(--ink)',
                        transition: 'background-color 180ms ease, color 180ms ease, border-color 180ms ease, transform 120ms ease',
                      }}
                    >
                      {opt.id === 'owner' && <ShieldCheck className="i" aria-hidden="true" />}
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Card Style Variation Pills */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--muted, #94a3b8)', marginRight: 4 }}>
                    {isAr ? 'نمط العرض:' : 'Card Style:'}
                  </span>
                  {[
                    { id: 'showcase', label: isAr ? 'معرض الصور' : 'Showcase' },
                    { id: 'bento', label: isAr ? 'تحليلات العائد' : 'Financial Bento' },
                    { id: 'compact', label: isAr ? 'موجز تنفيذي' : 'Compact' },
                    { id: 'editorial', label: isAr ? 'تصميم هادئ' : 'Editorial' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCardVariant(opt.id as PropertyCardVariant)}
                      aria-pressed={cardVariant === opt.id}
                      style={{
                        minHeight: 44,
                        padding: '8px 14px',
                        borderRadius: 20,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: `1px solid ${cardVariant === opt.id ? 'var(--pri)' : 'var(--line)'}`,
                        background: cardVariant === opt.id ? 'var(--pri-soft)' : 'var(--surface)',
                        color: cardVariant === opt.id ? 'var(--pri-d)' : 'var(--ink)',
                        transition: 'background-color 180ms ease, color 180ms ease, border-color 180ms ease, transform 120ms ease',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Link href={localizedHref('/properties', isAr)} className="sec-link">
              <span>{t('viewAll')}</span> <ArrowRight className="i" />
            </Link>
          </div>
          <div className={`grid-props${cardVariant === 'compact' ? ' grid-props-compact' : ''}`} id="prop-grid">
            {displayedFeatured.map((p, i) => (
              <PropertyCard
                key={p.id}
                p={p}
                i={i}
                variant={cardVariant}
                onLocate={handleLocateOnMap}
              />
            ))}
          </div>
        </div>
      </section>

      {/* INTERACTIVE MASTERPLAN MAP SECTION (CANONICAL 4K & GIS ENGINE) */}
      <section className="block well" id="interactive-map">
        <div className="wrap">
          <div className="sec-head rv" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 20 }}>
            <div>
              <h2 style={{ fontSize: 'clamp(26px, 3.2vw, 38px)', fontFamily: 'var(--display)', color: 'var(--ink, #0f172a)', margin: '0 0 8px' }}>
                {t('mapTit')}
              </h2>
              <p style={{ color: 'var(--muted, #64748b)', fontSize: 15, margin: 0, maxWidth: 640 }}>
                {isAr
                  ? 'استكشف الكمبوندات اللي عندنا فيها وحدات. اضغط أي علامة للتفاصيل.'
                  : 'Explore the compounds we hold units in. Click any marker for details.'}
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Link href={localizedHref('/compounds', isAr)} className="sec-link" style={{ color: '#8a6a2c', fontWeight: 700, fontSize: 14, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span>
                  {isAr
                    ? `${SHEET_TOTALS.pinned} كمبوند على الخريطة من ${SHEET_TOTALS.compounds} في الشيت`
                    : `${SHEET_TOTALS.pinned} of ${SHEET_TOTALS.compounds} sheet compounds on the map`}
                </span>{' '}
                <ArrowRight className="i" style={{ width: 16, height: 16 }} />
              </Link>
            </div>
          </div>

          {/* Interactive Master Cartographic Map Canvas - always on: it answers
              to the cursor and to the smart filter, and the filter is no longer
              a precondition for seeing it. */}
          <>
          <div className="map-workspace rv" style={{ borderRadius: 20, overflow: 'hidden', border: theme === 'light' ? '1px solid rgba(0, 0, 0, 0.08)' : '1px solid rgba(200, 150, 26, 0.25)', boxShadow: theme === 'light' ? '0 16px 40px rgba(0, 0, 0, 0.05)' : '0 25px 60px rgba(0, 0, 0, 0.85)', background: theme === 'light' ? '#ffffff' : '#061122' }}>
            <HomeAreaMap
              areas={mapAreas}
              selected={selectedMapCompound}
              onSelect={(name) => setSelectedMapCompound(name)}
              onHover={setHoveredMapCompound}
              height={520}
            />
          
          </div>
          <p className="map-source-note" style={{ margin: '10px 2px 0', fontSize: 12, lineHeight: 1.6, opacity: 0.72 }}>
            {isAr
              ? `${SHEET_TOTALS.pinned} كمبوند على الخريطة بإحداثيات مؤكدة من مصدر، ${SHEET_TOTALS.unpinned} كمبوند في الشيت بدون إحداثي مؤكد فلم تُرسم له علامة.`
              : `${SHEET_TOTALS.pinned} compounds pinned, each point checked against a source. ${SHEET_TOTALS.unpinned} compounds are in the sheet but have no verified point, so they carry no pin.`}
            {UNPINNED_COMPOUNDS.length > 0 && (
              <>
                {' '}
                {isAr ? 'بدون علامة: ' : 'Listed without a pin: '}
                {UNPINNED_COMPOUNDS.map((c, i) => (
                  <span key={c.name}>
                    {i > 0 ? ' · ' : ''}
                    {isAr && c.nameAr ? c.nameAr : c.name} ({c.units})
                  </span>
                ))}
              </>
            )}
          </p>
          <div className="map-status" role="status" aria-live="polite">
            {hoveredMapCompound && !selectedMapCompound && (
              <span className="map-hover-hint">
                {isAr
                  ? `${hoveredMapCompound} · اضغط لعرض وحداتها`
                  : `${hoveredMapCompound} · click to see its units`}
              </span>
            )}
            {inventoryStatus === 'loading' && (isAr ? 'جاري مزامنة المخزون الحي…' : 'Syncing live inventory…')}
            {inventoryStatus === 'error' && (isAr ? 'تعذر تحميل المخزون. لا نعرض بيانات بديلة.' : 'Inventory could not be loaded. No substitute inventory is shown.')}
            {inventoryStatus === 'ready' && (
              isAr
                ? `${matchingCount.toLocaleString()} وحدة تطابق اختياراتك`
                : `${matchingCount.toLocaleString()} units match your selections`
            )}
          </div>

          <p className="map-note">{isAr ? 'المواقع على الخريطة تقريبية للمناطق وليست عناوين الوحدات. اضغط على أي نقطة لعرض وحداتها.' : 'Marker positions are approximate area locations, not unit addresses. Click a marker to see that compound\'s units.'}</p>

          {/* Synchronized Properties Deck for Active Compound */}
          {selectedMapCompound && (
            <div className="active-compound-deck rv" style={{ marginTop: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.12em', color: '#c8961a', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles style={{ width: 14, height: 14 }} />
                    <span>{isAr ? 'وحدات معتمدة ومطابقة على الخريطة' : 'Verified Units Matching Selected Masterplan'}</span>
                  </div>
                  <h3 style={{ fontSize: 'clamp(20px, 2.4vw, 28px)', fontFamily: 'var(--display)', color: 'var(--ink, #0f172a)', margin: '4px 0 0' }}>
                    {selectedMapCompound} {isAr ? '— الوحدات المتاحة حالياً' : '— Active Inventory'}
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Link
                    href={localizedHref(`/properties?compound=${encodeURIComponent(selectedMapCompound)}`, isAr)}
                    className="btn btn-pri"
                    style={{ padding: '8px 18px', fontSize: 13, fontWeight: 700, borderRadius: 10, display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}
                  >
                    <span>{isAr ? `تصفح كل وحدات ${selectedMapCompound}` : `Browse All in ${selectedMapCompound}`}</span>
                    <ArrowRight style={{ width: 14, height: 14 }} />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setSheetModalCompound(selectedMapCompound);
                      setSheetModalOpen(true);
                    }}
                    className="btn"
                    style={{
                      padding: '8px 18px',
                      fontSize: 13,
                      fontWeight: 700,
                      borderRadius: 10,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'linear-gradient(135deg, rgba(200, 150, 26, 0.25), rgba(200, 150, 26, 0.1))',
                      border: '1px solid rgba(200, 150, 26, 0.5)',
                      color: '#e9c176',
                      cursor: 'pointer',
                    }}
                  >
                    <FileSpreadsheet style={{ width: 15, height: 15 }} />
                    <span>{isAr ? 'فتح كشف الإكسل للوحدات' : 'Open Excel Units Sheet'}</span>
                  </button>
                  <a
                    href={
                      selectedMapCompound
                        ? `/api/inventory/sheets/compound?name=${encodeURIComponent(selectedMapCompound)}`
                        : '/api/inventory/sheets/all'
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn"
                    style={{
                      padding: '8px 14px',
                      fontSize: 12,
                      fontWeight: 700,
                      borderRadius: 10,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      border: '1px solid rgba(200, 150, 26, 0.35)',
                      color: 'var(--ink, #0f172a)',
                      textDecoration: 'none',
                    }}
                    title={
                      isAr
                        ? 'كل وحدات الكومباوند المختار من الداتابيز كملف إكسل (مش بس اللي عليها صور)'
                        : 'The selected compound\'s full inventory from the database as Excel (not only the photographed units)'
                    }
                  >
                    <span>{isAr ? 'إكسل الكومباوند' : 'Compound Excel'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setSelectedMapCompound(null)}
                    style={{ background: 'transparent', border: '1px solid rgba(0,0,0,0.15)', padding: '7px 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, color: 'var(--muted, #64748b)', cursor: 'pointer' }}
                  >
                    {isAr ? 'إلغاء التحديد' : 'Clear Selection'}
                  </button>
                </div>
              </div>

              {/* Grid of properties for selected compound */}
              <div className="grid-props">
                {compoundLoading && matchingCompoundListings.length === 0 ? (
                  <div style={{ gridColumn: '1 / -1', padding: '40px 24px', textAlign: 'center', color: 'var(--muted, #64748b)' }}>
                    <div style={{ display: 'inline-block', width: 26, height: 26, border: '2.5px solid rgba(201,148,54,0.3)', borderTopColor: '#e9c176', borderRadius: '50%', animation: 'spin 0.8s linear infinite', marginBottom: 12 }} />
                    <p style={{ margin: 0, fontSize: 14, fontWeight: 500 }}>
                      {isAr ? `جاري تحميل وحدات ${selectedMapCompound} المعتمدة من قاعدة البيانات…` : `Loading verified units in ${selectedMapCompound} from database…`}
                    </p>
                  </div>
                ) : matchingCompoundListings.length > 0 ? (
                  matchingCompoundListings.slice(0, 4).map((p, i) => (
                    <PropertyCard key={p.id} p={p} i={i} onLocate={handleLocateOnMap} />
                  ))
                ) : (
                  <div style={{ gridColumn: '1 / -1', padding: '32px 24px', background: 'rgba(200, 150, 26, 0.05)', border: '1px dashed rgba(200, 150, 26, 0.35)', borderRadius: 14, textAlign: 'center' }}>
                    <p style={{ margin: '0 0 14px', fontSize: 14.5, color: 'var(--ink, #0f172a)', fontWeight: 600 }}>
                      {isAr
                        ? `يتم مزامنة وحدات جديدة في ${selectedMapCompound} حالياً مع المكتب الاستشاري. يمكنك تصفح العقارات أو طلب استفسار فوري.`
                        : `Live units in ${selectedMapCompound} are being synchronized with the advisory desk. Browse our master directory or request an instant portfolio match.`}
                    </p>
                    <a
                      href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(`Hello Sierra Estates, I am inquiring about available resale & rental units in ${selectedMapCompound}.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-pri"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 20px', borderRadius: 10, fontSize: 13, textDecoration: 'none', background: '#059669', color: '#fff' }}
                    >
                      <Phone style={{ width: 15, height: 15 }} />
                      <span>{isAr ? `استفسار فوري عن ${selectedMapCompound}` : `Instant WhatsApp Inquiry for ${selectedMapCompound}`}</span>
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
          </>
        </div>
      </section>

      {/* MARKET TICKER */}
      <div className="ticker">
        <div className="row" id="ticker-row">
          {ticker.map((s, i) => <span key={i}>{s}</span>)}
        </div>
      </div>

      {/* AI HUB */}
      <section className="ai-hub" id="ai">
        <div className="ai-gridlines" aria-hidden="true" />
        <div className="ai-watermark" id="ai-watermark" aria-hidden="true" />
        <div className="wrap">
          <div className="ai-eye rv"><span className="live" /> <span>{t('aiEye')}</span></div>
          <h2 className="rv">Intelligence Engine<sup>™</sup></h2>
          <p className="ai-lead rv">{t('aiSub')}</p>
          <div className="ai-scan" />
          <div className="ai-grid" id="ai-grid">
            {AI_TOOLS.map((tool, i) => (
              <Link
                key={tool.k}
                href={localizedHref(tool.href, isAr)}
                title={crossLanguageNote(tool.href, isAr, 'هذه الصفحة بالإنجليزية فقط')}
                className={`ai-card rv d${(i % 4) + 1}`}
              >
                <span className="ai-ic">{AI_ICONS[tool.k]}</span>
                <h4>{t(tool.t)}</h4>
                <p>{t(tool.s)}</p>
                {tool.live && <span className="live-tag">{t('aiLive')}</span>}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* PRICE & YIELD LAB (top of page: the differentiator) */}
      <HomeIntelLab comps={intelComps} status={inventoryStatus} />

      {/* STATS — Phase 8.1: every figure here is DERIVED, not asserted:
          live public-inventory count, real curated compound total, and two
          100% process/positioning statements (review pipeline + market focus).
          The removed hardcoded claims (1900+ listings, 53 compounds, 68 licensed
          agents, EGP 4.2B closed) had no data source. */}
      <section className="stats">
        <div className="wrap">
          <div className="stat rv"><b>{liveTotalCount === null ? '…' : liveTotalCount.toLocaleString()}</b><span>{t('stat1')}</span></div>
          <div className="stat rv d1"><b>{SHEET_TOTALS.compounds}</b><span>{t('stat2')}</span></div>
          <div className="stat rv d2"><b>100%</b><span>{t('stat3')}</span></div>
          <div className="stat rv d3"><b>100%</b><span>{t('stat4')}</span></div>
        </div>
      </section>


      {/* IMPORTANT PROJECTS */}
      <section className="block cairo-project-feature" id="important-projects" aria-labelledby="important-projects-title">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{t('cairoProjectEyebrow')}</div>
              <h2 id="important-projects-title">{t('cairoProjectTitle')}</h2>
              <p>{t('cairoProjectBody')}</p>
            </div>
            <Link href={localizedHref('/cairo-plaza', isAr)} className="sec-link">
              <span>{t('cairoProjectLink')}</span> <ArrowRight className="i" />
            </Link>
          </div>
          <Link href={localizedHref('/cairo-plaza', isAr)} className="cairo-project-feature__link rv" aria-label={t('cairoProjectLink')}>
            <span className="cairo-project-feature__index">01</span>
            <span className="cairo-project-feature__name">{isAr ? 'كايرو بلازا' : 'Cairo Plaza'}</span>
            <span className="cairo-project-feature__place">{isAr ? 'أمام محطة مترو المطرية' : 'In front of Al-Mataria Metro Station'}</span>
            <ArrowRight className="i" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* WHY SIERRA */}
      <section className="block" id="agents">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <h2>Why Sierra Estates<sup>™</sup></h2>
              <p>{t('whySub')}</p>
            </div>
          </div>
          <div className="net-banner rv">
            <div className="nb-left">
              <h3>{t('netTit')}</h3>
              <p>{t('netBody')}</p>
            </div>
            <div className="nb-stats">
              {/* Phase 8.1: the unsupported 1,500+/240+ network-size counters
                  are removed — qualitative, truthful capability statements only. */}
              <div className="nb-stat"><b>Market-Wide</b><span>{t('netS1L')}</span></div>
              <div className="nb-stat"><b>AI-Benchmarked</b><span>{t('netS2L')}</span></div>
              <div className="nb-stat"><b>100%</b><span>{t('netS3L')}</span></div>
            </div>
          </div>
          <div className="grid-feat">
            <div className="feat rv"><div className="ic"><Radar className="i" /></div><h4>{t('w1t')}</h4><p>{t('w1s')}</p></div>
            <div className="feat rv d1"><div className="ic"><TrendingUp className="i" /></div><h4>{t('w2t')}</h4><p>{t('w2s')}</p></div>
            <div className="feat rv d2"><div className="ic"><HeartHandshake className="i" /></div><h4>{t('w3t')}</h4><p>{t('w3s')}</p></div>
            <div className="feat rv d3"><div className="ic"><BadgeCheck className="i" /></div><h4>{t('w4t')}</h4><p>{t('w4s')}</p></div>
          </div>
        </div>
      </section>

      {/* COMPOUNDS GRID */}
      <section className="block well" id="compounds">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{t('eyeCpd')}</div>
              <h2>{t('cpdTit')}</h2>
              <p>{t('cpdSub')}</p>
            </div>
            <Link href={localizedHref('/compounds', isAr)} className="sec-link">
              <span>{t('allCpds')}</span> <ArrowRight className="i" />
            </Link>
          </div>
          <div className="grid-comp" id="comp-grid">
            {compoundTiles.map(({ n, c, img }, i) => (
              <Link key={n} className={`comp rv d${i + 1}`} href={localizedHref(`/properties?compound=${encodeURIComponent(c.n)}`, isAr)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img} alt={c.n} loading="lazy" />
                <div className="co-scrim" />
                <div className="co-count">AI {c.ai.toFixed(1)} · {c.g}</div>
                <div className="co-body">
                  <h4 className="co-title">{c.n}</h4>
                  <span className="co-meta">{c.z} · EGP {c.priceM}M avg</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* PROPERTY SHOWCASE VIDEO */}
      <section className="block" id="showcase">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{isAr ? 'اختيارات هذا الأسبوع' : 'This week’s edit'}</div>
              <h2>{isAr ? 'شاهد العقارات الأقرب لك' : 'See the homes worth your time'}</h2>
              <p>{isAr ? 'جولة سريعة في أفضل العقارات المنتقاة من شبكة Sierra.' : 'A fast, cinematic pass through the strongest homes in the Sierra network.'}</p>
            </div>
            <Link href={localizedHref('/properties', isAr)} className="sec-link">
              <span>{isAr ? 'كل العقارات' : 'Browse all homes'}</span> <ArrowRight className="i" />
            </Link>
          </div>
          <PropertyShowcaseVideo />
        </div>
      </section>

      {/* DIRECT LIVE 3D VIRTUAL TOUR */}
      <section className="block well" id="tour">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{isAr ? 'جولة افتراضية مباشرة' : 'Direct Live Walkthrough'}</div>
              <h2>{isAr ? 'تجوّل في وحدتك ثلاثية الأبعاد الآن' : 'Walk Through Your Next Home in Full 3D'}</h2>
              <p>{isAr ? 'تجربة تفاعلية مباشرة بدقة سينمائية 4K للتنقل بين الغرف ومطالعة المخطط والتفاصيل فورا.' : 'Direct interactive 4K cinema experience to navigate room-by-room, inspect floor plans, and view finishes.'}</p>
            </div>
            <Link href={localizedHref('/virtual-tour', isAr)} className="sec-link">
              <span>{isAr ? 'افتح الصفحة كاملة' : 'Open full page'}</span> <ArrowRight className="i" />
            </Link>
          </div>
          <VirtualTourBanner />
        </div>
      </section>

      {/* TESTIMONIALS */}
      <section className="block testi-band" id="testimonials">
        <div className="wrap">
          <div className="sec-head rv">
            <div>
              <div className="eyebrow">{t('eyeTesti')}</div>
              <h2>{t('testiTit')}</h2>
              <p>{t('testiSub')}</p>
            </div>
          </div>
          <div className="grid-testi" id="testi-grid">
            {[1, 2, 3].map((n, i) => {
              const nm = t(`t${n}n`);
              const initials = nm.split(' ').slice(0, 2).map((w) => w[0]).join('');
              return (
                <div key={n} className={`tcard rv d${i + 1}`}>
                  <div className="stars">
                    {[0, 1, 2, 3, 4].map((k) => <Star key={k} className="i" />)}
                  </div>
                  <p>“{t(`t${n}q`)}”</p>
                  <div className="who">
                    <span className="av">{initials}</span>
                    <span><b>{nm}</b><small>{t(`t${n}r`)}</small></span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* PERFECT CHOICE + INQUIRY */}
      <section className="block" id="inquiry">
        <div className="wrap">
          <div className="perfect rv">
            <div className="pf-left">
              <h2>{t('perfTit')}</h2>
              <p>{t('perfSub')}</p>
              <div className="pf-item"><span className="num">01</span><div><h4>{t('pc1t')}</h4><p>{t('pc1s').replace('{u}', liveTotalCount === null ? '' : `${liveTotalCount.toLocaleString('en-US')} `).replace('{c}', String(SHEET_TOTALS.compounds))}</p></div></div>
              <div className="pf-item"><span className="num">02</span><div><h4>{t('pc2t')}</h4><p>{t('pc2s')}</p></div></div>
              <div className="pf-item"><span className="num">03</span><div><h4>{t('pc3t')}</h4><p>{t('pc3s')}</p></div></div>
            </div>

            <form className="inq" id="inq-form" onSubmit={submitInquiry}>
              <h3>{t('inqTit')}</h3>
              <p>{t('inqSub')}</p>
              <div className="seg" id="inq-seg">
                {(['buy', 'rent', 'sell'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={inqMode === m ? 'on' : undefined}
                    onClick={() => setInqMode(m)}
                  >
                    {t(m === 'buy' ? 'inqBuy' : m === 'rent' ? 'inqRent' : 'inqSell')}
                  </button>
                ))}
              </div>
              <div className="frow">
                <div>
                  <label htmlFor="inq-name">{t('inqName')}</label>
                  <input type="text" id="inq-name" name="name" required placeholder="Your Full Name"
                    value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="inq-phone">{t('inqPhone')}</label>
                  <input type="tel" id="inq-phone" name="phone" dir="ltr" required placeholder="+2 01XXXXXXXXX"
                    value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
              </div>
              <div className="frow">
                <div>
                  <label htmlFor="inq-email">{t('inqEmail')}</label>
                  <input type="email" id="inq-email" name="email" dir="ltr" placeholder="you@example.com"
                    value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
                <div>
                  <label id="inq-zone-label" style={{ display: 'block', marginBottom: 8 }}>{t('inqZone')}</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-labelledby="inq-zone-label">
                    {['z1', 'z2', 'z3', 'z4'].map((k) => {
                      const val = t(k);
                      const isSelected = form.zone === val;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setForm({ ...form, zone: val })}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: isSelected ? 700 : 500,
                            background: isSelected ? 'rgba(201, 148, 54, 0.22)' : 'rgba(255, 255, 255, 0.05)',
                            color: isSelected ? '#e9c176' : 'inherit',
                            border: isSelected ? '1px solid #c99436' : '1px solid rgba(255, 255, 255, 0.12)',
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                          }}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                  <input type="hidden" name="zone" value={form.zone} />
                </div>
              </div>
              <div className="frow">
                <div>
                  <label id="inq-type-label" style={{ display: 'block', marginBottom: 8 }}>{t('inqType2')}</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-labelledby="inq-type-label">
                    {['lVilla', 'lApt', 'lTwin', 'lPent'].map((k) => {
                      const val = t(k);
                      const isSelected = form.type === val;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setForm({ ...form, type: val })}
                          style={{
                            padding: '6px 12px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: isSelected ? 700 : 500,
                            background: isSelected ? 'rgba(201, 148, 54, 0.22)' : 'rgba(255, 255, 255, 0.05)',
                            color: isSelected ? '#e9c176' : 'inherit',
                            border: isSelected ? '1px solid #c99436' : '1px solid rgba(255, 255, 255, 0.12)',
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                          }}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                  <input type="hidden" name="type" value={form.type} />
                </div>
                <div>
                  <label htmlFor="inq-budget">{t('inqBudget')}</label>
                  <input type="text" id="inq-budget" name="budget" dir="ltr" placeholder="10,000,000"
                    value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />
                </div>
              </div>
              <button className="btn btn-pri" type="submit">
                <Send className="i" /> <span>{t('inqSend')}</span>
              </button>
              {sent && (
                <div id="inq-success" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, color: '#10b981' }}>
                  <CheckCircle style={{ width: 18, height: 18 }} />
                  <span>Thank you! Your inquiry has been received. Our team will contact you within 24 hours.</span>
                </div>
              )}
              {submitFailed && (
                <div id="inq-error" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, color: '#f59e0b' }} role="alert">
                  <span>Something went wrong sending your inquiry — please try again or reach us on WhatsApp.</span>
                </div>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="block" id="contact">
        <div className="wrap">
          <div className="cta rv">
            <div className="ct-txt">
              <h2>{t('ctaTit')}</h2>
              <p>{t('ctaSub')}</p>
            </div>
            <div className="ct-act">
              <Link href={localizedHref('/request', isAr)} className="btn btn-pri" style={{ transform: 'translateZ(0)', transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Sparkles className="i" style={{ color: '#061122' }} /> <span>{isAr ? 'اطلب وحدتك' : 'Request Property'}</span>
              </Link>
              <Link href="/easy-listing" title={crossLanguageNote('/easy-listing', isAr, 'هذه الصفحة بالإنجليزية فقط')} className="btn btn-white" style={{ transform: 'translateZ(0)', transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                <Plus className="i" /> <span>{t('ctaBtn1')}</span>
              </Link>
              <a href={`https://wa.me/${SiteConfig.contact.whatsapp}`} target="_blank" rel="noopener noreferrer" className="btn btn-out" style={{ transform: 'translateZ(0)', transition: 'transform 0.4s cubic-bezier(0.16, 1, 0.3, 1)' }} onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.95)'} onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'} onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}>
                <Phone className="i" /> <span><bdi dir="ltr">{SiteConfig.contact.whatsappDisplay}</bdi></span>
              </a>
            </div>
            <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
              <Mail className="i" style={{ color: '#0A192F' }} />
              <a href="mailto:info@Sierra-Estates.net" style={{ color: '#0A192F', fontWeight: 600 }}>info@Sierra-Estates.net</a>
            </div>
          </div>
        </div>
      </section>

      {/* PARTNERS */}
      <div className="partners">
        <div className="wrap">
          <div className="p-eye rv">{t('partEye')}</div>
          <div className="row rv d1">
            {['EMAAR MISR', 'SODIC', 'MOUNTAIN VIEW', 'PALM HILLS', 'ORA', 'LA VISTA', 'HYDE PARK', 'MARAKEZ'].map((p) => (
              <span key={p}>{p}</span>
            ))}
          </div>
        </div>
      </div>
    
      {/* Interactive Compound Excel Sheet Modal */}
      <CompoundExcelSheetModal
        isOpen={sheetModalOpen}
        onClose={() => setSheetModalOpen(false)}
        compoundName={sheetModalCompound}
        isAr={isAr}
      />

      {inspectedMapUnit && (
        <UnitDetailModal
          unit={inspectedMapUnit}
          onClose={() => setInspectedMapUnit(null)}
          lang={isAr ? 'ar' : 'en'}
          isDarkMode={homepageMapTheme === 'dark'}
          onBookViewing={(u) => {
            const msg = encodeURIComponent(
              `Hello Sierra Estates, I would like to book a viewing / inquire about unit ${u.unitCode} in ${u.compoundNameEn}.`
            );
            window.open(`https://wa.me/${SiteConfig.contact.whatsapp}?text=${msg}`, '_blank', 'noopener,noreferrer');
          }}
        />
      )}
    </SiteShell>
  );
}
