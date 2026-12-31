"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import styles from "./CartographicMap.module.css";
import { fetchInventory } from "@/lib/client/inventory-fetch";
import { getCompoundGisData } from "@/lib/gis/compound-polygons";
import { SiteConfig } from '@/lib/config';

const InventoryMap = dynamic(() => import("@/components/client/InventoryMap"), {
  ssr: false,
  loading: () => (
    <div
      style={{
        display: "grid",
        placeItems: "center",
        height: "100%",
        minHeight: 540,
        background: "#001f38",
        color: "#00aeff",
        fontFamily: "monospace",
        fontSize: 13,
      }}
    >
      Loading Live Geographic GIS Engine…
    </div>
  ),
});
import {
  Compound,
  UnitListing,
  COMPOUNDS,
  UNIT_LISTINGS,
  hydrateRegistryWithLiveInventory,
} from "./registryData";
import { SHIELD_TIGHT } from '@/lib/brand';
import {
  ZoomIn,
  ZoomOut,
  Plus,
  Minus,
  RotateCcw,
  Layers,
  SlidersHorizontal,
  ArrowRight,
  Table2,
  Navigation,
  Sparkles,
  Maximize2,
  Sun,
  Moon,
  Flame,
  QrCode,
  MessageCircle,
  ExternalLink,
  Download,
  X,
} from "lucide-react";

/**
 * "Below the compound benchmark" badge for a live pin.
 *
 * PUBLIC CLAIM RULE (2026-12-20): a discount percentage is published only when
 * every number behind it is real — the unit's own price and area, and the
 * compound's benchmark price per m² from the GIS catalogue. No benchmark for
 * that compound, no percentage.
 *
 * The flat 78,000 EGP/m² this used to apply to every pin was one number for
 * Madinaty and for Hyde Park, which is how "-53%" and "-48%" reached a public
 * page. Above 50% below the benchmark the row's own data is likelier wrong than
 * the market (a rent row filed as a sale, or an area recorded in different
 * units), so that comparison is not published either.
 */
const GEM_MIN_DISCOUNT_PCT = 15;
const GEM_MAX_DISCOUNT_PCT = 50;

function unitGemBadge(
  u: any,
  benchmarkPriceSqm: number,
): { isGem: boolean; discountPct: number } {
  const none = { isGem: false, discountPct: 0 };
  const price = Number(u?.price);
  const area = Number(u?.area);
  if (!Number.isFinite(price) || price <= 0) return none;
  if (!Number.isFinite(area) || area <= 0) return none;
  if (u?.mode !== "sale") return none;
  if (!Number.isFinite(benchmarkPriceSqm) || benchmarkPriceSqm <= 0) return none;
  const unitPriceSqm = Math.round(price / area);
  if (unitPriceSqm <= 0) return none;
  const discountPct = Math.round(
    ((benchmarkPriceSqm - unitPriceSqm) / benchmarkPriceSqm) * 100,
  );
  if (discountPct < GEM_MIN_DISCOUNT_PCT || discountPct > GEM_MAX_DISCOUNT_PCT) {
    return none;
  }
  return { isGem: true, discountPct };
}

/**
 * The price shown on a live pin: the unit's real price, or "price on request".
 * Never a bare currency code, never a 0 displayed as a price.
 */
function unitPriceText(u: any, isAr: boolean): string {
  const onRequest = isAr ? "السعر عند الطلب" : "Price on request";
  const price = Number(u?.price);
  if (!Number.isFinite(price) || price <= 0) return onRequest;
  const label = typeof u?.priceLabel === "string" ? u.priceLabel.trim() : "";
  // A label with no digits carries no price ("Price on request", "—").
  if (label && /\d/.test(label)) return label;
  return price.toLocaleString("en-US");
}

/** The zone filters the smart-filter panel offers. One list, so the button and
 *  the panel can never disagree about a zone. */
const ZONE_FILTERS = [
  { id: "all", en: "All 18 Master Enclaves", ar: "جميع المشروعات (18)" },
  { id: "golden-square", en: "Golden Square", ar: "المربع الذهبي" },
  { id: "near-auc", en: "Near AUC", ar: "قريب من الجامعة الأمريكية" },
  { id: "near-capital", en: "Near New Capital", ar: "قريب من العاصمة الإدارية" },
  { id: "suez-axis", en: "Suez Road Axis", ar: "محور طريق السويس" },
  { id: "southern", en: "South 90th & Sokhna", ar: "التسعين الجنوبي والسخنة" },
] as const;

/**
 * What the pin itself carries: a number and nothing else.
 *
 * The chip used to read "RENT EGP 65,000" / "RESALE EGP 2,875,000", which at 45
 * pins turned the map into a wall of text. The compound name is already on the
 * map, so the pin only has to answer "how much". A price we do not know prints
 * "?" and keeps "Price on request" in its tooltip: the pin never invents one.
 */
function unitChipText(u: any): string {
  const price = Number(u?.price);
  if (!Number.isFinite(price) || price <= 0) return "?";
  if (price >= 1_000_000) {
    const millions = price / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
  }
  if (price >= 1_000) return `${Math.round(price / 1_000)}K`;
  return String(Math.round(price));
}

interface CartographicMapProps {
  lang: "en" | "ar";
  isDarkMode: boolean;
  onSelectCompoundToExcel: (compound: Compound) => void;
  onSelectUnit: (unit: UnitListing) => void;
  onToggleTheme?: () => void;
  selectedCompoundId?: string | null;
}

export const CartographicMap: React.FC<CartographicMapProps> = ({
  lang,
  isDarkMode,
  onSelectCompoundToExcel,
  onSelectUnit,
  onToggleTheme,
  selectedCompoundId,
}) => {
  const isAr = lang === "ar";

  const [activeZoneFilter, setActiveZoneFilter] = useState<string>("all");
  /** Closed on first load: the map opens with compound names only. */
  const [filterPanelOpen, setFilterPanelOpen] = useState<boolean>(false);
  const hasFilterSelection = activeZoneFilter !== "all";
  /** The map's own pixel box: the pin layout needs it to know when two chips
   *  would land on top of each other. */
  const [mapBox, setMapBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [viewEngine, setViewEngine] = useState<"4k-masterplan" | "live-gis">(
    "4k-masterplan",
  );
  const [rawLiveUnits, setRawLiveUnits] = useState<any[]>([]);
  const [showRadarRings, setShowRadarRings] = useState<boolean>(true);
  const [showRoadLabels, setShowRoadLabels] = useState<boolean>(true);
  const [showYieldHeatmap, setShowYieldHeatmap] = useState<boolean>(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [hoveredCompoundId, setHoveredCompoundId] = useState<string | null>(
    selectedCompoundId || null,
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showWhatsAppModal, setShowWhatsAppModal] = useState<boolean>(false);
  const [liveSyncedCount, setLiveSyncedCount] = useState<number>(
    UNIT_LISTINGS.length,
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  // Sync with live /api/inventory when mounted
  useEffect(() => {
    let active = true;
    fetchInventory("?limit=500")
      .then((data) => {
        if (!active || !data || !Array.isArray(data.units)) return;
        const { unitListings } = hydrateRegistryWithLiveInventory(
          data.units as any[],
          data.compoundCounts,
        );
        setRawLiveUnits(data.units || []);
        setLiveSyncedCount(data.count || unitListings.length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedCompoundId) {
      setHoveredCompoundId(selectedCompoundId);
    }
  }, [selectedCompoundId]);

  // Filter compounds by active zone filter
  const filteredCompounds =
    activeZoneFilter === "all"
      ? COMPOUNDS
      : activeZoneFilter === "golden-square"
        ? COMPOUNDS.filter((c) => c.zoneEn.toLowerCase().includes("golden square"))
        : activeZoneFilter === "near-auc"
          ? COMPOUNDS.filter(
              (c) =>
                (c.driveTimeToAucMin && c.driveTimeToAucMin <= 10) ||
                c.zoneEn.toLowerCase().includes("auc") ||
                c.zoneEn.toLowerCase().includes("golden square"),
            )
          : activeZoneFilter === "near-capital"
            ? COMPOUNDS.filter(
                (c) =>
                  (c.driveTimeToNewCapitalMin && c.driveTimeToNewCapitalMin <= 15) ||
                  c.zoneEn.toLowerCase().includes("suez") ||
                  c.nameEn.toLowerCase().includes("mostakbal"),
              )
            : activeZoneFilter === "suez-axis"
              ? COMPOUNDS.filter((c) => c.zoneEn.includes("Suez"))
              : activeZoneFilter === "southern"
                ? COMPOUNDS.filter(
                    (c) =>
                      c.zoneEn.includes("South") || c.zoneEn.includes("Sokhna"),
                  )
                : COMPOUNDS;

  // ---------------------------------------------------------------------
  // Zoom & pan
  // The map zooms from two places only: the on-map + and − buttons on a
  // desktop, and a two-finger pinch on a touch screen. The mouse wheel is
  // never used for zoom, so a wheel over the map is the page scrolling as
  // usual and the artwork is never yanked into itself.
  // ---------------------------------------------------------------------
  const MIN_ZOOM = 0.85;

  // The backdrop artwork is 1376px wide. Zooming past its native resolution
  // is what made the map look pixelated, so the ceiling follows the artwork:
  // on a wide screen it stops earlier, on a narrow phone it goes further.
  const BACKDROP_NATIVE_WIDTH = 1376;
  const [maxZoom, setMaxZoom] = useState<number>(2.4);
  useEffect(() => {
    const measure = () => {
      const w = containerRef.current?.clientWidth || 0;
      if (!w) return;
      const ceiling = BACKDROP_NATIVE_WIDTH / w;
      setMaxZoom(Math.max(1.6, Math.min(4, +ceiling.toFixed(2))));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [viewEngine]);

  // Last known cursor position over the viewport: button zoom grows around
  // the point the pointer is on, not the centre of the map.
  const cursorRef = useRef<{ x: number; y: number } | null>(null);

  const clampPan = (p: { x: number; y: number }, z: number) => {
    const maxPan = 480 * z;
    return {
      x: Math.max(-maxPan, Math.min(maxPan, p.x)),
      y: Math.max(-maxPan, Math.min(maxPan, p.y)),
    };
  };

  /**
   * Changes the zoom while holding one point of the map still. `anchor` is in
   * client coordinates; without it the centre of the map holds still. `base`
   * lets a pinch keep recomputing from where the gesture started instead of
   * accumulating rounding drift.
   */
  const zoomTo = (
    nextZoom: number,
    anchor?: { x: number; y: number } | null,
    base?: { zoom: number; pan: { x: number; y: number } },
  ) => {
    const z0 = base ? base.zoom : zoomLevel;
    const t0 = base ? base.pan : panOffset;
    const z1 = Math.max(MIN_ZOOM, Math.min(maxZoom, +nextZoom.toFixed(3)));
    const el = containerRef.current;
    if (!el) {
      setZoomLevel(z1);
      return;
    }
    const rect = el.getBoundingClientRect();
    // The pointer is remembered from the last time it was over the map, so a
    // press on the + button still grows the spot the visitor was looking at.
    // A remembered point that is no longer inside the map falls back to the
    // centre rather than yanking the artwork sideways.
    const inside =
      !!anchor &&
      anchor.x >= rect.left &&
      anchor.x <= rect.right &&
      anchor.y >= rect.top &&
      anchor.y <= rect.bottom;
    const a = inside
      ? {
          x: anchor.x - rect.left - rect.width / 2,
          y: anchor.y - rect.top - rect.height / 2,
        }
      : { x: 0, y: 0 };
    const ratio = z1 / z0;
    setZoomLevel(z1);
    setPanOffset(
      clampPan(
        { x: a.x - ratio * (a.x - t0.x), y: a.y - ratio * (a.y - t0.y) },
        z1,
      ),
    );
  };

  const handleZoomIn = () => zoomTo(zoomLevel + 0.25, cursorRef.current);
  const handleZoomOut = () => zoomTo(zoomLevel - 0.25, cursorRef.current);
  const handleResetZoom = () => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
  };

  // Mouse: drag to pan, and remember where the pointer is for button zoom.
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    cursorRef.current = { x: e.clientX, y: e.clientY };
    if (!isDragging) return;
    const nextX = e.clientX - dragStart.x;
    const nextY = e.clientY - dragStart.y;
    setPanOffset(clampPan({ x: nextX, y: nextY }, zoomLevel));
  };

  const handleMouseUp = () => setIsDragging(false);
  // Leaving the map stops a drag but keeps the last point the pointer was on:
  // that point is what the + and − buttons zoom around.
  const handleMouseLeave = () => setIsDragging(false);

  // Touch: one finger pans, two fingers pinch-zoom around the fingers.
  // There is no one-finger zoom.
  const pinchRef = useRef<{
    distance: number;
    zoom: number;
    pan: { x: number; y: number };
  } | null>(null);

  const touchDistance = (t: React.TouchList) =>
    Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const touchMid = (t: React.TouchList) => ({
    x: (t[0].clientX + t[1].clientX) / 2,
    y: (t[0].clientY + t[1].clientY) / 2,
  });

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length >= 2) {
      setIsDragging(false);
      pinchRef.current = {
        distance: Math.max(1, touchDistance(e.touches)),
        zoom: zoomLevel,
        pan: panOffset,
      };
      return;
    }
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      setIsDragging(true);
      setDragStart({ x: touch.clientX - panOffset.x, y: touch.clientY - panOffset.y });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length >= 2 && pinchRef.current) {
      const p = pinchRef.current;
      const d = Math.max(1, touchDistance(e.touches));
      const mid = touchMid(e.touches);
      zoomTo(p.zoom * (d / p.distance), mid, { zoom: p.zoom, pan: p.pan });
      return;
    }
    if (!isDragging || e.touches.length !== 1) return;
    const touch = e.touches[0];
    setPanOffset(
      clampPan(
        { x: touch.clientX - dragStart.x, y: touch.clientY - dragStart.y },
        zoomLevel,
      ),
    );
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) pinchRef.current = null;
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      setIsDragging(true);
      setDragStart({ x: touch.clientX - panOffset.x, y: touch.clientY - panOffset.y });
    } else if (e.touches.length === 0) {
      setIsDragging(false);
    }
  };

  // Toggle fullscreen
  const toggleFullscreen = () => {
    if (!frameRef.current) return;
    if (!document.fullscreenElement) {
      frameRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Local theme state if not externally controlled
  const [internalDarkMode, setInternalDarkMode] = useState<boolean>(isDarkMode);

  useEffect(() => {
    setInternalDarkMode(isDarkMode);
  }, [isDarkMode]);

  const activeDarkMode = onToggleTheme ? isDarkMode : internalDarkMode;
  const toggleThemeMode = () => {
    if (onToggleTheme) {
      onToggleTheme();
    } else {
      setInternalDarkMode((prev) => !prev);
    }
  };

  // Measure the map so the pin layout can be computed in pixels, not guesses.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setMapBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /**
   * Where the live pins may stand.
   *
   * On a 390px phone the map is about 340px wide, so a 45-pin spray put three
   * chips on top of each other and covered the compound names. Two rules fix
   * that without hiding a price that has room:
   *   - a chip is drawn only if no drawn chip is within one chip-width and
   *     one chip-height of it (so two chips can never overlap, at any zoom);
   *   - a chip keeps clear of its compound's name badge, standing above or
   *     below the name instead of on it;
   *   - on a phone at most five are drawn, and the rest are counted.
   * Positions are percentages of the map, and zoom scales the map, so a layout
   * that is clean at 100% stays clean at every zoom level.
   */
  const livePinLayout = useMemo(() => {
    const pins: { u: any; x: number; y: number; compoundNameEn: string }[] = [];
    if (!hasFilterSelection) return { pins, hidden: 0 };
    const w = mapBox.w || 900;
    const h = mapBox.h || 520;
    const narrow = w < 640;
    const minDxPct = (54 / w) * 100; // one chip wide, plus a hair
    const minDyPct = (24 / h) * 100; // one chip tall, plus a hair
    // Half the name badge, half the chip, and a hair: a chip centred closer
    // than this still puts its edge over the letters.
    const nameClearPct = (24 / h) * 100;
    const nameHalfWidthPct = ((narrow ? 62 : 48) / w) * 100; // half a name badge
    const maxPins = narrow ? 5 : 45;
    let hidden = 0;
    rawLiveUnits.slice(0, 45).forEach((u, idx) => {
      const matchedCompound = COMPOUNDS.find(
        (c) =>
          u.compound &&
          (c.nameEn.toLowerCase().includes(String(u.compound).toLowerCase()) ||
            String(u.compound).toLowerCase().includes(c.nameEn.toLowerCase())),
      );
      if (!matchedCompound) return;
      const angle = (idx * 137.5 * Math.PI) / 180;
      const ring = narrow ? 9 + (idx % 3) * 3.5 : 2.4 + (idx % 3) * 1.5;
      let x = matchedCompound.xPct + Math.cos(angle) * ring;
      let y = matchedCompound.yPct + Math.sin(angle) * ring * 0.7;
      if (Math.abs(y - matchedCompound.yPct) < nameClearPct) {
        y = matchedCompound.yPct + (Math.sin(angle) >= 0 ? nameClearPct : -nameClearPct);
      }
      x = Math.min(97, Math.max(3, x));
      y = Math.min(97, Math.max(3, y));
      const clash = pins.some(
        (p) => Math.abs(p.x - x) < minDxPct && Math.abs(p.y - y) < minDyPct,
      );
      // A chip belongs to one compound but can land next to another one's name:
      // on a phone the ring is 30-55px wide and the badges are close together.
      // So every name badge is protected, not only the chip's own.
      const onSomeName = COMPOUNDS.some(
        (c) => Math.abs(c.yPct - y) < nameClearPct && Math.abs(c.xPct - x) < nameHalfWidthPct,
      );
      if (clash || onSomeName || pins.length >= maxPins) {
        hidden += 1;
        return;
      }
      pins.push({ u, x, y, compoundNameEn: matchedCompound.nameEn });
    });
    return { pins, hidden };
  }, [hasFilterSelection, rawLiveUnits, mapBox.w, mapBox.h]);

  return (
    <div className={styles.mapRoot}>
      {/* Top Map Action Toolbar */}
      <div
        className={`${styles.toolbar} ${activeDarkMode ? styles.toolbarDark : styles.toolbarLight}`}
      >
        {/* Smart filter: a button, not a row of pills sitting open on the map.
            Nothing beyond the compound names is drawn until a zone is chosen. */}
        <div className={styles.filterWrap}>
          <button
            type="button"
            onClick={() => setFilterPanelOpen((prev) => !prev)}
            className={`${styles.filterButton} ${activeDarkMode ? styles.filterButtonDark : styles.filterButtonLight} ${hasFilterSelection ? styles.filterButtonActive : ""}`}
            aria-expanded={filterPanelOpen}
            aria-haspopup="true"
          >
            <SlidersHorizontal style={{ width: 13, height: 13 }} />
            <span>{isAr ? "فلتر ذكي" : "Smart filter"}</span>
            {hasFilterSelection && (
              <span className={styles.filterButtonValue}>
                {isAr
                  ? ZONE_FILTERS.find((z) => z.id === activeZoneFilter)?.ar
                  : ZONE_FILTERS.find((z) => z.id === activeZoneFilter)?.en}
              </span>
            )}
          </button>
          {hasFilterSelection && livePinLayout.hidden > 0 && (
            <span
              className={styles.filterHiddenCount}
              title={
                isAr
                  ? `${livePinLayout.hidden} وحدة كمان في المنطقة — قلّل الزوم أو اختار كومباوند`
                  : `${livePinLayout.hidden} more units in this zone — zoom in or pick a compound`
              }
            >
              +{livePinLayout.hidden}
            </span>
          )}
          {filterPanelOpen && (
            <div
              className={`${styles.filterPanel} ${activeDarkMode ? styles.filterPanelDark : styles.filterPanelLight}`}
            >
              <div className={styles.filterPanelHead}>
                <span>{isAr ? "المنطقة" : "Zone"}</span>
                <button
                  type="button"
                  className={styles.filterPanelClose}
                  onClick={() => setFilterPanelOpen(false)}
                  aria-label={isAr ? "إغلاق الفلتر" : "Close filter"}
                >
                  <X style={{ width: 12, height: 12 }} />
                </button>
              </div>
              <div className={styles.filterOptions}>
                {ZONE_FILTERS.map((z) => {
                  const isActive = activeZoneFilter === z.id;
                  const btnClass = isActive
                    ? styles.zoneBtnActive
                    : activeDarkMode
                      ? styles.zoneBtnInactiveDark
                      : styles.zoneBtnInactiveLight;
                  return (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => {
                        setActiveZoneFilter(z.id);
                        setFilterPanelOpen(false);
                      }}
                      className={`${styles.zoneBtn} ${btnClass}`}
                    >
                      {isAr ? z.ar : z.en}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* View Toggles, Theme Toggle & Zoom Controls */}
        <div className={styles.toolbarControls}>
          {/* Dual Engine Switcher: 4K Masterplan Visualizer vs Live Geographic GIS Map */}
          <div className={styles.engineToggleGroup}>
            <button
              type="button"
              onClick={() => setViewEngine("4k-masterplan")}
              className={`${styles.engineBtn} ${viewEngine === "4k-masterplan" ? styles.engineBtnActive : ""}`}
              title="4K Masterplan Visualizer"
            >
              <Sparkles style={{ width: 13, height: 13 }} />
              <span>{isAr ? "المخطط 4K" : "4K Masterplan"}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewEngine("live-gis")}
              className={`${styles.engineBtn} ${viewEngine === "live-gis" ? styles.engineBtnActive : ""}`}
              title="Live Geographic GIS Map (Leaflet / Retina Tiles)"
            >
              <Navigation style={{ width: 13, height: 13 }} />
              <span>
                {isAr ? "الخريطة الحية (GIS)" : "Live Geographic GIS"}
              </span>
            </button>
          </div>

          {/* Official WhatsApp Business Platform & VIP QR Code Trigger */}
          <button
            type="button"
            onClick={() => setShowWhatsAppModal(true)}
            className={`${styles.whatsAppBtn} ${activeDarkMode ? styles.whatsAppBtnDark : styles.whatsAppBtnLight}`}
            title={
              isAr
                ? "منصة واتساب للأعمال الرسمية ورمز الاستجابة السريعة (QR)"
                : "Sierra Estates Official WhatsApp Business Platform & VIP QR Code"
            }
          >
            <QrCode style={{ width: 14, height: 14, color: "#10b981" }} />
            <span>{isAr ? "واتساب بزنس (QR)" : "WhatsApp QR"}</span>
          </button>

          {/* Prominent Dark & Light Edition Toggle Button */}
          <button
            type="button"
            onClick={toggleThemeMode}
            title={
              activeDarkMode
                ? "التبديل إلى النسخة المضيئة (Alabaster Light Edition)"
                : "التبديل إلى النسخة الليلية (Midnight Obsidian Edition)"
            }
            className={`${styles.themeModeBtn} ${activeDarkMode ? styles.themeModeBtnDark : styles.themeModeBtnLight}`}
          >
            {activeDarkMode ? (
              <>
                <Sun style={{ width: 14, height: 14, color: "#facc15" }} />
                <span>{isAr ? "النسخة المضيئة" : "Light Edition"}</span>
              </>
            ) : (
              <>
                <Moon style={{ width: 14, height: 14, color: "#b45309" }} />
                <span>{isAr ? "النسخة الليلية" : "Dark Edition"}</span>
              </>
            )}
          </button>

          {/* AUC Radar Rings Toggle */}
          <button
            type="button"
            onClick={() => setShowRadarRings(!showRadarRings)}
            className={`${styles.featureToggle} ${
              showRadarRings
                ? activeDarkMode
                  ? styles.featureToggleActiveDark
                  : styles.featureToggleActiveLight
                : activeDarkMode
                  ? styles.featureToggleInactiveDark
                  : styles.featureToggleInactiveLight
            }`}
          >
            <Layers style={{ width: 14, height: 14 }} />
            <span>{isAr ? "حلقات AUC" : "AUC Radar"}</span>
          </button>

          {/* Expressways Toggle */}
          <button
            type="button"
            onClick={() => setShowRoadLabels(!showRoadLabels)}
            className={`${styles.featureToggle} ${
              showRoadLabels
                ? activeDarkMode
                  ? styles.featureToggleActiveDark
                  : styles.featureToggleActiveLight
                : activeDarkMode
                  ? styles.featureToggleInactiveDark
                  : styles.featureToggleInactiveLight
            }`}
          >
            <Navigation style={{ width: 14, height: 14 }} />
            <span>{isAr ? "المحاور الرئيسية" : "Expressways"}</span>
          </button>

          {/* Yield Heatmap Overlay Toggle */}
          <button
            type="button"
            onClick={() => setShowYieldHeatmap(!showYieldHeatmap)}
            className={`${styles.featureToggle} ${
              showYieldHeatmap
                ? activeDarkMode
                  ? styles.featureToggleActiveDark
                  : styles.featureToggleActiveLight
                : activeDarkMode
                  ? styles.featureToggleInactiveDark
                  : styles.featureToggleInactiveLight
            }`}
            title={
              isAr
                ? "عرض الخريطة الحرارية للعوائد الإيجارية"
                : "Toggle Rental Yield Heatmap Overlay"
            }
          >
            <Flame style={{ width: 14, height: 14, color: "#06b6d4" }} />
            <span>{isAr ? "طبقة العوائد" : "Yield Heat"}</span>
          </button>

          {/* Zoom Buttons & Percentage Indicator */}
          <div
            className={`${styles.zoomGroup} ${activeDarkMode ? styles.zoomGroupDark : styles.zoomGroupLight}`}
          >
            <button
              type="button"
              onClick={handleZoomIn}
              title="Zoom In (تكبير)"
              className={styles.zoomBtn}
            >
              <ZoomIn style={{ width: 14, height: 14 }} />
            </button>
            <span className={styles.zoomPercentage}>
              {Math.round(zoomLevel * 100)}%
            </span>
            <button
              type="button"
              onClick={handleZoomOut}
              title="Zoom Out (تصغير)"
              className={styles.zoomBtn}
            >
              <ZoomOut style={{ width: 14, height: 14 }} />
            </button>
            <button
              type="button"
              onClick={handleResetZoom}
              title="Reset Zoom & Pan (إعادة الضبط)"
              className={styles.zoomBtn}
              style={{ borderLeft: "1px solid rgba(148, 163, 184, 0.3)" }}
            >
              <RotateCcw style={{ width: 14, height: 14 }} />
            </button>
          </div>

          {/* Fullscreen Button */}
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            className={`${styles.iconBtn} ${activeDarkMode ? styles.iconBtnDark : styles.iconBtnLight}`}
          >
            <Maximize2 style={{ width: 14, height: 14 }} />
          </button>
        </div>
      </div>

      {/* Main Cartographic Frame Container */}
      <div className={styles.mapFrameWrapper} ref={frameRef}>
        <div
          className={`${styles.editorialFrame} ${activeDarkMode ? styles.editorialFrameDark : styles.editorialFrameLight}`}
        >
          {/* Inner hairline framing line */}
          <div className={styles.innerFramingLine} />

          {/* Top Title Banner */}
          <div
            className={`${styles.hudBanner} ${activeDarkMode ? styles.hudBannerDark : styles.hudBannerLight}`}
          >
            <span className={styles.hudBannerTitle}>
              {activeDarkMode
                ? isAr
                  ? "النسخة الليلية الفاخرة · SIERRA NOCTURNE"
                  : "SIERRA ESTATES · OBSIDIAN NOCTURNE MASTERPLAN"
                : isAr
                  ? "النسخة المضيئة الملكية · SIERRA ALABASTER"
                  : "SIERRA ESTATES · ROYAL ALABASTER MASTERPLAN"}
            </span>
            <span className={styles.hudBannerDot}>·</span>
            <span className={styles.hudBannerDomain}>sierra-estates.net</span>
            <span style={{ color: "#94a3b8" }}>·</span>
            <span className={styles.hudBannerSub}>
              {isAr
                ? "المخطط الأصلي للقاهرة الجديدة 2026"
                : "New Cairo Master Registry 2026"}
            </span>
          </div>

          {/* In-Map Quick Dark/Light Switcher Pill */}
          <button
            type="button"
            onClick={toggleThemeMode}
            title={
              activeDarkMode
                ? "التبديل إلى النسخة المضيئة (Light)"
                : "التبديل إلى النسخة الليلية (Dark)"
            }
            className={`${styles.quickThemePill} ${activeDarkMode ? styles.quickThemePillDark : styles.quickThemePillLight}`}
          >
            {activeDarkMode ? (
              <>
                <Sun style={{ width: 12, height: 12, color: "#facc15" }} />
                <span>{isAr ? "فاتح" : "Light"}</span>
              </>
            ) : (
              <>
                <Moon style={{ width: 12, height: 12, color: "#b45309" }} />
                <span>{isAr ? "غامق" : "Dark"}</span>
              </>
            )}
          </button>

          {viewEngine === "live-gis" ? (
            <div className={styles.gisEmbedWrap}>
              <InventoryMap
                hideToolbar={true}
                units={rawLiveUnits}
                lang={lang}
                isDarkMode={activeDarkMode}
                onSelect={(unit: any) => onSelectUnit?.(unit)}
                onSelectCompound={(cName: string) => {
                  const match = COMPOUNDS.find(
                    (c) => c.nameEn.toLowerCase() === cName.toLowerCase(),
                  );
                  if (match) onSelectCompoundToExcel(match);
                }}
              />
            </div>
          ) : (
            /* Interactive map viewport: drag to pan, +/− or pinch to zoom.
               No wheel handler on purpose - the wheel belongs to the page. */
            <div
              ref={containerRef}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseLeave}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              className={`${styles.viewport} ${isDragging ? styles.viewportDragging : ""}`}
            >
              {/* GPU-Accelerated 4K Infinite Canvas Layer */}
              <div
                className={styles.canvasTransform}
                style={{
                  transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomLevel})`,
                  transition: isDragging
                    ? "none"
                    : "transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                }}
              >
                {/* Base Cartographic Backdrop Image with Dedicated Dark & Light Editions */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    activeDarkMode
                      ? "/maps/new-cairo-masterplan-dark.jpg"
                      : "/maps/new-cairo-masterplan-light.jpg"
                  }
                  alt={
                    activeDarkMode
                      ? "New Cairo City 4K Master Registry Map (Dark Edition)"
                      : "New Cairo City 4K Master Registry Map (Light Edition)"
                  }
                  decoding="async"
                  className={`${styles.backdropImage} ${activeDarkMode ? styles.backdropDark : styles.backdropLight}`}
                  draggable={false}
                />

                {/* Luxury Palette Overlay Tint */}
                <div
                  className={
                    activeDarkMode
                      ? styles.colorTintDark
                      : styles.colorTintLight
                  }
                />

                {/* Subtle Editorial Edge Vignette */}
                <div
                  className={
                    activeDarkMode ? styles.vignetteDark : styles.vignetteLight
                  }
                />

                {/* Infinite-Resolution SVG Vector CAD Overlay */}
                <svg
                  className={styles.svgCadLayer}
                  viewBox="0 0 1000 562.5"
                  preserveAspectRatio="xMidYMid meet"
                  shapeRendering="geometricPrecision"
                  textRendering="geometricPrecision"
                >
                  <defs>
                    <filter
                      id="whiteGlow"
                      x="-50%"
                      y="-50%"
                      width="200%"
                      height="200%"
                    >
                      <feGaussianBlur
                        in="SourceGraphic"
                        stdDeviation="3.5"
                        result="blur1"
                      />
                      <feGaussianBlur
                        in="SourceGraphic"
                        stdDeviation="1.5"
                        result="blur2"
                      />
                      <feMerge>
                        <feMergeNode in="blur1" />
                        <feMergeNode in="blur2" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                    <filter
                      id="goldNeonGlow"
                      x="-50%"
                      y="-50%"
                      width="200%"
                      height="200%"
                    >
                      <feGaussianBlur
                        in="SourceGraphic"
                        stdDeviation="3"
                        result="blur1"
                      />
                      <feGaussianBlur
                        in="SourceGraphic"
                        stdDeviation="1.2"
                        result="blur2"
                      />
                      <feMerge>
                        <feMergeNode in="blur1" />
                        <feMergeNode in="blur2" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                    <filter
                      id="goldDropGlow"
                      x="-50%"
                      y="-50%"
                      width="200%"
                      height="200%"
                    >
                      <feDropShadow
                        dx="0"
                        dy="0"
                        stdDeviation="5"
                        floodColor="#C9A84C"
                        floodOpacity="0.85"
                      />
                      <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                    <filter
                      id="softGlow"
                      x="-30%"
                      y="-30%"
                      width="160%"
                      height="160%"
                    >
                      <feGaussianBlur
                        in="SourceGraphic"
                        stdDeviation="2"
                        result="blur"
                      />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Concentric Radar Overlay from AUC Epicenter */}
                  {showRadarRings && (
                    <g opacity={activeDarkMode ? "0.75" : "0.6"}>
                      <circle
                        cx="498"
                        cy="285"
                        r="42"
                        fill="none"
                        stroke={activeDarkMode ? "#FFFFFF" : "#B8860B"}
                        strokeWidth={0.8 / Math.sqrt(zoomLevel)}
                        strokeDasharray="3 3"
                        opacity="0.6"
                      />
                      <circle
                        cx="498"
                        cy="285"
                        r="95"
                        fill="none"
                        stroke={activeDarkMode ? "#38BDF8" : "#0284C7"}
                        strokeWidth={1 / Math.sqrt(zoomLevel)}
                        opacity="0.5"
                      />
                      <circle
                        cx="498"
                        cy="285"
                        r="150"
                        fill="none"
                        stroke={activeDarkMode ? "#D4AF37" : "#B45309"}
                        strokeWidth={1 / Math.sqrt(zoomLevel)}
                        strokeDasharray="4 4"
                        opacity="0.45"
                      />
                      <circle
                        cx="498"
                        cy="285"
                        r="210"
                        fill="none"
                        stroke="#D4AF37"
                        strokeWidth={1.2 / Math.sqrt(zoomLevel)}
                        opacity="0.5"
                      />
                      <circle
                        cx="498"
                        cy="285"
                        r="280"
                        fill="none"
                        stroke={activeDarkMode ? "#38BDF8" : "#0284C7"}
                        strokeWidth={0.9 / Math.sqrt(zoomLevel)}
                        strokeDasharray="6 4"
                        opacity="0.35"
                      />
                    </g>
                  )}

                  {/* Compound Subtle Glowing Boundaries */}
                  {filteredCompounds.map((c) => {
                    const cx = (c.xPct / 100) * 1000;
                    const cy = (c.yPct / 100) * 562.5;
                    const isHovered = c.id === hoveredCompoundId;

                    return (
                      <g key={c.id}>
                        <ellipse
                          cx={cx}
                          cy={cy}
                          rx={c.boundaryRadiusX}
                          ry={c.boundaryRadiusY}
                          fill={
                            isHovered
                              ? activeDarkMode
                                ? "rgba(56, 189, 248, 0.22)"
                                : "rgba(217, 119, 6, 0.18)"
                              : "rgba(255, 255, 255, 0.02)"
                          }
                          stroke={
                            isHovered
                              ? activeDarkMode
                                ? "#FDE047"
                                : "#B45309"
                              : c.nameEn.toLowerCase().includes("katameya") || c.nameEn.toLowerCase().includes("taj")
                                ? "#10B981"
                                : c.nameEn.toLowerCase().includes("mountain") || c.nameEn.toLowerCase().includes("villette") || c.nameEn.toLowerCase().includes("eastown")
                                  ? "#00F0FF"
                                  : "#C9A84C"
                          }
                          strokeWidth={
                            (isHovered ? 3.0 : 2.5) / Math.sqrt(zoomLevel)
                          }
                          strokeDasharray={isHovered ? "none" : "4 2"}
                          /* The glow is a hover cue, not a permanent overlay: one
                             filtered shape under the cursor instead of eighteen. */
                          filter={isHovered ? "url(#goldDropGlow)" : undefined}
                          opacity={isHovered ? 1 : 0.6}
                        />

                        {/* Progressive Vector CAD Detail when zoomed in or hovered */}
                        {(zoomLevel >= 1.35 || isHovered) && (
                          <g opacity={isHovered ? 0.95 : 0.72}>
                            <ellipse
                              cx={cx}
                              cy={cy}
                              rx={c.boundaryRadiusX * 0.55}
                              ry={c.boundaryRadiusY * 0.55}
                              fill="rgba(56, 189, 248, 0.12)"
                              stroke={activeDarkMode ? "#38BDF8" : "#0284C7"}
                              strokeWidth={0.75 / Math.sqrt(zoomLevel)}
                              strokeDasharray="2 1.5"
                            />
                            <line
                              x1={cx - c.boundaryRadiusX * 0.85}
                              y1={cy}
                              x2={cx + c.boundaryRadiusX * 0.85}
                              y2={cy}
                              stroke={activeDarkMode ? "#D4AF37" : "#B45309"}
                              strokeWidth={0.55 / Math.sqrt(zoomLevel)}
                              strokeDasharray="1.5 1.5"
                            />
                            <line
                              x1={cx}
                              y1={cy - c.boundaryRadiusY * 0.85}
                              x2={cx}
                              y2={cy + c.boundaryRadiusY * 0.85}
                              stroke={activeDarkMode ? "#D4AF37" : "#B45309"}
                              strokeWidth={0.55 / Math.sqrt(zoomLevel)}
                              strokeDasharray="1.5 1.5"
                            />
                            <text
                              x={cx}
                              y={cy + c.boundaryRadiusY + 8}
                              textAnchor="middle"
                              fontSize={Math.max(
                                5.5,
                                8.5 / Math.sqrt(zoomLevel),
                              )}
                              fontFamily="monospace"
                              fontWeight="bold"
                              fill={activeDarkMode ? "#FDE047" : "#78350F"}
                            >
                              {c.nameEn.toUpperCase()}
                            </text>
                          </g>
                        )}

                        {/* Line pointer & index marker when hovered */}
                        {isHovered && (
                          <g>
                            <line
                              x1={cx}
                              y1={cy - c.boundaryRadiusY}
                              x2={cx}
                              y2={cy - c.boundaryRadiusY - 14}
                              stroke={activeDarkMode ? "#FDE047" : "#B45309"}
                              strokeWidth={1.5 / Math.sqrt(zoomLevel)}
                              filter="url(#softGlow)"
                            />
                            <circle
                              cx={cx}
                              cy={cy - c.boundaryRadiusY - 14}
                              r={3 / Math.sqrt(zoomLevel)}
                              fill={activeDarkMode ? "#FDE047" : "#B45309"}
                              filter="url(#goldNeonGlow)"
                            />
                          </g>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Road Axis Floating Badges */}
                {showRoadLabels && (
                  <div className={styles.roadBadgesLayer}>
                    <div
                      className={`${styles.roadBadge} ${activeDarkMode ? styles.roadBadgeDark : styles.roadBadgeLight}`}
                      style={{ top: "13%", left: "47%" }}
                    >
                      Cairo Ring Road · الطريق الدائري
                    </div>
                    <div
                      className={`${styles.roadBadge} ${activeDarkMode ? styles.roadBadgeDark : styles.roadBadgeLight}`}
                      style={{ top: "8%", left: "72%" }}
                    >
                      Suez-Cairo Desert Road · طريق السويس
                    </div>
                    <div
                      className={`${styles.roadBadge} ${activeDarkMode ? styles.roadBadgeDark : styles.roadBadgeLight}`}
                      style={{ bottom: "23%", left: "40%" }}
                    >
                      Middle Ring Road · الدائري الأوسطي
                    </div>
                    <div
                      className={`${styles.roadBadge} ${activeDarkMode ? styles.roadBadgeDark : styles.roadBadgeLight}`}
                      style={{ bottom: "7%", left: "58%" }}
                    >
                      Ain Sokhna Road · طريق العين السخنة
                    </div>
                    <div
                      className={`${styles.roadBadge} ${activeDarkMode ? styles.roadBadgeHeroDark : styles.roadBadgeHeroLight}`}
                      style={{ top: "50%", left: "57%" }}
                    >
                      90th Street · شارع التسعين
                    </div>
                  </div>
                )}

                {/* Interactive Transparent Hit Targets & Floating Popup Signs */}
                {filteredCompounds.map((compound) => {
                  const isHovered = compound.id === hoveredCompoundId;

                  return (
                    <div
                      key={compound.id}
                      className={styles.compoundTarget}
                      style={{
                        left: `${compound.xPct}%`,
                        top: `${compound.yPct}%`,
                        width: `${compound.boundaryRadiusX * 2}px`,
                        height: `${compound.boundaryRadiusY * 2}px`,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCompoundToExcel(compound);
                      }}
                      onMouseEnter={() => setHoveredCompoundId(compound.id)}
                      onMouseLeave={() => setHoveredCompoundId(null)}
                      title={`Click to open ${compound.nameEn} Excel Sheet`}
                    >
                      {/* Permanent Glowing Compound Name Badges (Google Stitch + Obsidian Luxury Tokens) */}
                      <div
                        className={`${styles.permanentCompoundBadge} ${
                          isHovered || compound.id === selectedCompoundId
                            ? styles.permanentCompoundBadgeHover
                            : ""
                        }`}
                        style={{
                          transform: `translate(-50%, -50%) scale(${Math.max(0.72, Math.min(1.25, 1 / Math.sqrt(zoomLevel)))})`,
                        }}
                      >
                        <span className={styles.badgeGlowDot} />
                        <span>{isAr ? compound.nameAr : compound.nameEn}</span>
                        {hasFilterSelection && compound.unitsCount > 0 && (
                          <span className={styles.badgeUnitsCount}>
                            {compound.unitsCount}
                          </span>
                        )}
                      </div>

                      {/* Optional Yield Heat Pill when layer active */}
                      {showYieldHeatmap && (
                        <div className={styles.yieldPill}>
                          {compound.rentalYieldRange.split("-")[1]?.trim() ||
                            compound.rentalYieldRange}
                        </div>
                      )}

                      {/* DYNAMIC POP-UP SIGN (Appears right above compound when hovered) */}
                      {isHovered && (
                        <div
                          className={`${styles.popupCard} ${activeDarkMode ? styles.popupCardDark : styles.popupCardLight}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectCompoundToExcel(compound);
                          }}
                        >
                          {/* Top Kicker */}
                          <div className={styles.popupHeader}>
                            <span className={styles.popupIndex}>
                              №{" "}
                              {compound.indexNumber < 10
                                ? `0${compound.indexNumber}`
                                : compound.indexNumber}{" "}
                              · {compound.zoneEn}
                            </span>
                            <span className={styles.popupUnitsBadge}>
                              {compound.unitsCount} Units
                            </span>
                          </div>

                          {/* Compound Title */}
                          <h4 className={styles.popupTitleEn}>
                            {compound.nameEn}
                          </h4>
                          <div className={styles.popupTitleAr}>
                            {compound.nameAr}
                          </div>

                          {/* Pricing & Rent Summary */}
                          <div className={styles.popupPricingGrid}>
                            <div>
                              <span className={styles.popupMetricLabel}>
                                {isAr ? "يبدأ البيع من:" : "Resale from:"}
                              </span>
                              <span className={styles.popupPriceValue}>
                                EGP{" "}
                                {(compound.startingPriceEgp / 1000000).toFixed(
                                  1,
                                )}
                                M
                              </span>
                            </div>
                            <div>
                              <span className={styles.popupMetricLabel}>
                                {isAr ? "يبدأ الإيجار من:" : "Rent from:"}
                              </span>
                              <span className={styles.popupRentValue}>
                                EGP{" "}
                                {(compound.startingRentEgp / 1000).toFixed(0)}
                                k/mo
                              </span>
                            </div>
                          </div>

                          {/* Cap Rate Yield Badge */}
                          <div className={styles.popupYieldRow}>
                            <span>
                              {isAr ? "العائد الإيجاري:" : "Cap Rate Yield:"}
                            </span>
                            <strong style={{ color: "#10b981" }}>
                              {compound.rentalYieldRange}
                            </strong>
                          </div>

                          {/* Drive Times */}
                          <div className={styles.popupDriveRow}>
                            <span>AUC: {compound.driveTimeToAucMin}m</span>
                            <span>
                              Capital: {compound.driveTimeToNewCapitalMin}m
                            </span>
                            <span>
                              Airport: {compound.driveTimeToAirportMin}m
                            </span>
                          </div>

                          {/* WhatsApp Instant Inquiry CTA */}
                          <div
                            className={styles.popupWaRow}
                            onClick={(e) => {
                              e.stopPropagation();
                              const text = isAr
                                ? `مرحباً سييرا استيتس، أود الاستفسار عن وحدات متاحة في مشروع ${compound.nameAr} (${compound.nameEn})`
                                : `Hello Sierra Estates, I would like to inquire about available units in ${compound.nameEn}`;
                              window.open(
                                `https://wa.me/${SiteConfig.contact.whatsapp}?text=${encodeURIComponent(text)}`,
                                "_blank",
                              );
                            }}
                            title={
                              isAr
                                ? "بدء محادثة واتساب فورية عن هذا المشروع"
                                : "Start instant WhatsApp conversation about this compound"
                            }
                          >
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                color: "#10b981",
                              }}
                            >
                              <MessageCircle
                                style={{ width: 13, height: 13 }}
                              />
                              <span>
                                {isAr
                                  ? "استفسار عبر واتساب"
                                  : "WhatsApp Inquiry"}
                              </span>
                            </span>
                            <ExternalLink
                              style={{
                                width: 12,
                                height: 12,
                                color: "#10b981",
                              }}
                            />
                          </div>

                          {/* CTA Prompt */}
                          <div className={styles.popupCtaRow}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <Table2 style={{ width: 14, height: 14 }} />
                              <span>
                                {isAr
                                  ? "فتح في شيت الإكسيل"
                                  : "Open in Excel Sheet"}
                              </span>
                            </span>
                            <ArrowRight style={{ width: 14, height: 14 }} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Live Verified Inventory Pins (Supabase / Real_Available_Units).
                    livePinLayout decides which ones fit without covering each
                    other or a compound name; the rest are counted on the filter
                    button. */}
                {livePinLayout.pins.map(({ u, x: posX, y: posY, compoundNameEn }, idx) => {
                  const isRent = u.mode === "rent";
                  const benchmarkPriceSqm =
                    getCompoundGisData(compoundNameEn)?.avgPriceSqmEgp ?? 0;
                  const { isGem, discountPct } = unitGemBadge(u, benchmarkPriceSqm);
                  const priceText = unitPriceText(u, isAr);

                  return (
                    <div
                      key={`live-unit-${u.id || idx}`}
                      className={styles.masterplanUnitPin}
                      style={{
                        left: `${posX}%`,
                        top: `${posY}%`,
                        transform: `translate(-50%, -50%) scale(${Math.max(0.72, Math.min(1.15, 1 / Math.sqrt(zoomLevel)))})`,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectUnit?.(u);
                      }}
                      title={`${u.compound} · ${isRent ? (isAr ? "إيجار" : "Rent") : isAr ? "إعادة بيع" : "Resale"} · ${priceText}`}
                    >
                      <span className={styles.pinPrice}>{unitChipText(u)}</span>
                      {Number(u.aiScore) > 0 && (
                        <span style={{ fontSize: 9, opacity: 0.9, color: "#FDE047" }}>
                          ★{Number(u.aiScore).toFixed(1)}
                        </span>
                      )}
                      {isGem && (
                        <span className={styles.pinGemBadge}>
                          💎 -{discountPct}%
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Bottom Left: Vintage Compass Rose & Metric Scale Bar */}
              <div className={styles.compassContainer}>
                <div className={styles.compassRose}>
                  <svg
                    style={{
                      width: "100%",
                      height: "100%",
                      filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                    }}
                    viewBox="0 0 100 100"
                  >
                    <circle
                      cx="50"
                      cy="50"
                      r="46"
                      fill="none"
                      stroke="#D4AF37"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                      opacity="0.6"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r="40"
                      fill="none"
                      stroke="#D4AF37"
                      strokeWidth="1.2"
                      opacity="0.8"
                    />
                    <polygon points="50,6 45,50 50,44" fill="#B8860B" />
                    <polygon points="50,6 55,50 50,44" fill="#E5C158" />
                    <polygon points="50,94 45,50 50,56" fill="#78350F" />
                    <polygon points="50,94 55,50 50,56" fill="#B8860B" />
                    <polygon points="94,50 50,45 56,50" fill="#E5C158" />
                    <polygon points="94,50 50,55 56,50" fill="#B8860B" />
                    <polygon points="6,50 50,45 44,50" fill="#78350F" />
                    <polygon points="6,50 50,55 44,50" fill="#B8860B" />
                    <text
                      x="50"
                      y="4"
                      textAnchor="middle"
                      fill="#B8860B"
                      fontSize="8"
                      fontWeight="bold"
                      fontFamily="Cinzel"
                    >
                      N
                    </text>
                    <text
                      x="96"
                      y="52"
                      textAnchor="start"
                      fill="#B8860B"
                      fontSize="8"
                      fontWeight="bold"
                      fontFamily="Cinzel"
                    >
                      E
                    </text>
                    <text
                      x="50"
                      y="99"
                      textAnchor="middle"
                      fill="#B8860B"
                      fontSize="8"
                      fontWeight="bold"
                      fontFamily="Cinzel"
                    >
                      S
                    </text>
                    <text
                      x="2"
                      y="52"
                      textAnchor="end"
                      fill="#B8860B"
                      fontSize="8"
                      fontWeight="bold"
                      fontFamily="Cinzel"
                    >
                      W
                    </text>
                  </svg>
                </div>

                <div
                  className={`${styles.scaleBox} ${activeDarkMode ? styles.scaleBoxDark : styles.scaleBoxLight}`}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 9,
                      fontFamily: "monospace",
                      letterSpacing: "0.05em",
                    }}
                  >
                    <span>0</span>
                    <span>1</span>
                    <span style={{ fontWeight: 800, color: "#9a7b3e" }}>
                      METRIC
                    </span>
                    <span>3 KM</span>
                  </div>
                  <div
                    style={{
                      width: 110,
                      height: 6,
                      border: activeDarkMode
                        ? "1px solid rgba(212, 175, 55, 0.4)"
                        : "1px solid #64748b",
                      display: "flex",
                      marginTop: 2,
                    }}
                  >
                    <div
                      style={{
                        width: "33.3%",
                        background: activeDarkMode ? "#facc15" : "#1e293b",
                      }}
                    />
                    <div
                      style={{ width: "33.3%", background: "transparent" }}
                    />
                    <div
                      style={{
                        width: "33.3%",
                        background: activeDarkMode ? "#facc15" : "#1e293b",
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Bottom Right: Sierra Estates Seal */}
              <div
                className={`${styles.sealSignature} ${activeDarkMode ? styles.sealSignatureDark : styles.sealSignatureLight}`}
              >
                <div className={styles.sealLogoWrap}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={SHIELD_TIGHT}
                    alt="Sierra Estates Official Seal"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "contain",
                    }}
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 6 }}
                  >
                    <span
                      style={{
                        fontFamily:
                          "var(--font-cinzel, var(--font-playfair, serif))",
                        fontWeight: 900,
                        fontSize: 13,
                        letterSpacing: "0.06em",
                      }}
                    >
                      SIERRA ESTATES
                    </span>
                    <span
                      style={{
                        fontSize: 9.5,
                        fontFamily: "monospace",
                        fontWeight: 800,
                        color: activeDarkMode ? "#38bdf8" : "#0066aa",
                      }}
                    >
                      sierra-estates.net
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 9,
                      fontFamily: "monospace",
                      textTransform: "uppercase",
                      letterSpacing: "0.12em",
                      color: activeDarkMode ? "#fbbf24" : "#854d0e",
                      fontWeight: 800,
                    }}
                  >
                    FUTURE OF REAL ESTATE
                  </span>
                  <span
                    style={{
                      fontSize: 8.5,
                      fontFamily: "monospace",
                      color: activeDarkMode ? "#94a3b8" : "#64748b",
                    }}
                  >
                    {isAr
                      ? "المخطط الرقمي المعتمد 2026"
                      : "New Cairo Official Master Plan 2026"}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* On-map zoom controls. On a desktop these two buttons are the
              only way to zoom; each press holds the point under the pointer
              still, so it grows where the visitor is looking. */}
          {viewEngine === "4k-masterplan" && (
            <div
              className={`${styles.mapZoomCluster} ${activeDarkMode ? styles.mapZoomClusterDark : styles.mapZoomClusterLight}`}
              role="group"
              aria-label={isAr ? "تكبير وتصغير الخريطة" : "Map zoom controls"}
            >
              <button
                type="button"
                onClick={handleZoomIn}
                className={`${styles.mapZoomBtn} ${activeDarkMode ? styles.mapZoomBtnDark : styles.mapZoomBtnLight}`}
                aria-label={isAr ? "تكبير الخريطة" : "Zoom in"}
                title={isAr ? "تكبير" : "Zoom in"}
              >
                <Plus style={{ width: 22, height: 22 }} strokeWidth={2.5} />
              </button>
              <span className={styles.mapZoomReadout}>
                {Math.round(zoomLevel * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomOut}
                className={`${styles.mapZoomBtn} ${activeDarkMode ? styles.mapZoomBtnDark : styles.mapZoomBtnLight}`}
                aria-label={isAr ? "تصغير الخريطة" : "Zoom out"}
                title={isAr ? "تصغير" : "Zoom out"}
              >
                <Minus style={{ width: 22, height: 22 }} strokeWidth={2.5} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Fast Instruction Strip */}
      <div
        className={`${styles.instructionStrip} ${activeDarkMode ? styles.instructionStripDark : styles.instructionStripLight}`}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkles
            style={{ width: 15, height: 15, color: "#dfad3a", flexShrink: 0 }}
          />
          <span style={{ fontWeight: 600 }}>
            {isAr
              ? "مرر الماوس فوق أي مشروع لظهور حدوده المضيئة ورقم الوحدة، واضغط عليه لفتح جدول الإكسيل الشامل لوحدات الإيجار وإعادة البيع."
              : "Hover near any compound to see its glowing perimeter and index number. Click on it to open its full Excel inventory sheet."}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{ color: "#94a3b8", fontFamily: "monospace", fontSize: 11 }}
          >
            {filteredCompounds.length} Active Enclaves · {liveSyncedCount}{" "}
            Verified Units
          </span>
        </div>
      </div>

      {/* Interactive WhatsApp Business VIP QR Modal */}
      {showWhatsAppModal && (
        <div
          className={styles.qrModalOverlay}
          onClick={() => setShowWhatsAppModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Sierra Estates WhatsApp Business Platform"
        >
          <div
            className={`${styles.qrModalCard} ${!activeDarkMode ? styles.qrModalCardLight : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.qrModalCloseBtn}
              onClick={() => setShowWhatsAppModal(false)}
              aria-label="Close"
            >
              <X style={{ width: 18, height: 18 }} />
            </button>

            <div className={styles.qrModalHeader}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={SHIELD_TIGHT}
                alt="Sierra Estates"
                className={styles.qrModalShield}
              />
              <div>
                <h3 className={styles.qrModalTitle}>
                  {isAr ? 'سييرا إيستيتس' : 'SIERRA ESTATES'}
                </h3>
                <div style={{ fontSize: 10, color: '#EAB308', fontWeight: 800, letterSpacing: '0.12em', marginTop: 2, marginBottom: 4 }}>
                  {isAr ? 'مستقبل الاستثمار العقاري' : 'FUTURE OF REAL ESTATE'}
                </div>
                <div className={styles.qrModalSub}>
                  {isAr
                    ? "منصة واتساب للأعمال الرسمية"
                    : "Official WhatsApp Business Platform"}
                </div>
              </div>
            </div>

            <div className={styles.qrModalPreview}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/assets/sierra-whatsapp-business-card.png"
                alt="Sierra Estates WhatsApp Business QR Card"
              />
            </div>

            <div className={styles.qrModalActions}>
              <a
                href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=Hello%20Sierra%20Estates`}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.qrChatBtn}
              >
                <MessageCircle style={{ width: 18, height: 18 }} />
                <span>
                  {isAr
                    ? `بدء المحادثة على واتساب (${SiteConfig.contact.whatsappDisplay})`
                    : `Open WhatsApp (${SiteConfig.contact.whatsappDisplay})`}
                </span>
                <ExternalLink style={{ width: 14, height: 14 }} />
              </a>

              <a
                href="/downloads/sierra-whatsapp-business-card.png"
                download="Sierra-Estates-WhatsApp-Business-QR.png"
                className={styles.qrDownloadBtn}
              >
                <Download style={{ width: 15, height: 15 }} />
                <span>
                  {isAr
                    ? "تحميل كارت VIP عالي الدقة (PNG)"
                    : "Download High-Res VIP QR Card (PNG)"}
                </span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CartographicMap;
