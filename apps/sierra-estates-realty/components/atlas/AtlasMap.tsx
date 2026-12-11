'use client';

import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, CircleMarker, Circle, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { ATLAS_COMPOUNDS, ATLAS_ZONES, stockFor } from '@/lib/atlas/compounds';

export interface AtlasMapProps {
  theme: 'light' | 'dark';
  hovered: string | null;
  selected: string | null;
  onHover: (code: string | null) => void;
  onSelect: (code: string) => void;
  zoom: number;
  onZoom: (z: number) => void;
}

const PALETTE = {
  light: {
    // Esri Light Gray Canvas: keyless, print-like basemap that suits the editorial direction.
    tiles:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    marker: '#1b2f4b',
    markerZone: '#8d99a8',
    active: '#b98a5e',
    zoneStroke: '#c2a071',
    zoneFill: '#1b2f4b',
    estimated: '#a8563a',
  },
  dark: {
    tiles:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    marker: '#e8d9c0',
    markerZone: '#6b7c8f',
    active: '#d8b072',
    zoneStroke: '#a98b5c',
    zoneFill: '#d8b072',
    estimated: '#ff9d6b',
  },
};

const SELECT_ZOOM = 14;

function ZoomWatcher({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMap();
  useEffect(() => {
    const handler = () => onZoom(map.getZoom());
    map.on('zoomend', handler);
    const zoomCmd = (e: Event) => {
      const delta = (e as CustomEvent<number>).detail || 0;
      if (delta > 0) map.zoomIn();
      else map.zoomOut();
    };
    window.addEventListener('atlas-zoom', zoomCmd);
    return () => {
      map.off('zoomend', handler);
      window.removeEventListener('atlas-zoom', zoomCmd);
    };
  }, [map, onZoom]);
  return null;
}

/**
 * Flies to the compound the moment it is selected. Only a change of selection
 * moves the camera, so hovering never yanks the map around.
 */
function FlyToSelected({ selected }: { selected: string | null }) {
  const map = useMap();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!selected || selected === last.current) return;
    const c = ATLAS_COMPOUNDS.find((x) => x.code === selected);
    if (!c) return;
    last.current = selected;
    map.flyTo([c.lat, c.lng], Math.max(map.getZoom(), SELECT_ZOOM), { duration: 0.7 });
  }, [selected, map]);
  return null;
}

export default function AtlasMap({ theme, hovered, selected, onHover, onSelect, zoom, onZoom }: AtlasMapProps) {
  const p = PALETTE[theme];
  const active = hovered || selected;
  const activeCompound = ATLAS_COMPOUNDS.find((c) => c.code === active) || null;
  const activeZone = activeCompound?.zoneEn || null;
  const selectedCompound = ATLAS_COMPOUNDS.find((c) => c.code === selected) || null;

  // Zone halos are a low-zoom context cue only: past z13 they swell into grey
  // discs that cover the streets, so they fade out and disappear.
  const zoneOpacity = zoom >= 14 ? 0 : zoom >= 13 ? 0.35 : 1;
  const showLabels = zoom >= 12;

  return (
    <MapContainer
      center={[30.032, 31.53]}
      zoom={12}
      minZoom={10}
      maxZoom={16}
      zoomControl={false}
      scrollWheelZoom
      className="atlas-leaflet"
      attributionControl={false}
    >
      <TileLayer url={p.tiles} maxZoom={16} maxNativeZoom={16} />
      <ZoomWatcher onZoom={onZoom} />
      <FlyToSelected selected={selected} />

      {zoneOpacity > 0 &&
        ATLAS_ZONES.map((z) => {
          const isActive = activeZone === z.nameEn;
          return (
            <Circle
              key={z.nameEn}
              center={[z.lat, z.lng]}
              radius={z.radius}
              pathOptions={{
                color: p.zoneStroke,
                weight: isActive ? 1.6 : 0.8,
                opacity: (isActive ? 0.9 : 0.4) * zoneOpacity,
                fillColor: p.zoneFill,
                fillOpacity: (isActive ? 0.12 : 0.045) * zoneOpacity,
                dashArray: '3 6',
              }}
              interactive={false}
            />
          );
        })}

      {ATLAS_COMPOUNDS.map((c) => {
        const stock = stockFor(c);
        const isActive = active === c.code;
        const isSelected = selected === c.code;
        const inActiveZone = activeZone === c.zoneEn;
        const base = c.kind === 'zone' ? 5 : stock ? 6 + Math.min(stock, 6) : 6;
        const r = isSelected ? base + 6 : isActive ? base + 4 : base;
        const fill = c.confidence === 'estimated' ? p.estimated : c.kind === 'zone' ? p.markerZone : p.marker;
        return (
          <CircleMarker
            key={c.code}
            center={[c.lat, c.lng]}
            radius={r}
            pathOptions={{
              color: isActive ? p.active : inActiveZone ? p.active : theme === 'light' ? '#ffffff' : '#0a0f16',
              weight: isSelected ? 3.5 : isActive ? 3 : inActiveZone ? 2 : 1.4,
              opacity: 1,
              fillColor: fill,
              fillOpacity: isActive ? 1 : 0.92,
              dashArray: c.confidence === 'estimated' ? '2 3' : undefined,
            }}
            eventHandlers={{
              mouseover: () => onHover(c.code),
              mouseout: () => onHover(null),
              click: () => onSelect(c.code),
            }}
          >
            <Tooltip direction="top" offset={[0, -6]} opacity={1} className={`atlas-tip atlas-tip--${theme}`}>
              <span className="atlas-tip__ar">{c.nameAr}</span>
              <span className="atlas-tip__en">{c.nameEn}</span>
              <span className="atlas-tip__meta">
                {stock === null ? 'منطقة' : stock > 0 ? `${stock} وحدة متاحة` : 'لا يوجد مخزون'}
              </span>
            </Tooltip>
          </CircleMarker>
        );
      })}

      {/* the selected pin gets a gold ring so it reads as chosen, not just hovered */}
      {selectedCompound && (
        <CircleMarker
          center={[selectedCompound.lat, selectedCompound.lng]}
          radius={18}
          pathOptions={{
            color: '#c8961a',
            weight: 2,
            opacity: 0.95,
            fillColor: '#c8961a',
            fillOpacity: 0.08,
          }}
          interactive={false}
        />
      )}

      {/* permanent labels from z12, so the map reads as a map before you zoom in */}
      {showLabels &&
        ATLAS_COMPOUNDS.filter((c) => c.code !== selected).map((c) => (
          <CircleMarker
            key={`lbl-${c.code}`}
            center={[c.lat, c.lng]}
            radius={0.1}
            pathOptions={{ opacity: 0, fillOpacity: 0 }}
            interactive={false}
          >
            <Tooltip
              permanent
              direction="right"
              offset={[7, 0]}
              opacity={1}
              className={`atlas-tip atlas-tip--static atlas-tip--${theme}`}
            >
              {c.nameEn}
            </Tooltip>
          </CircleMarker>
        ))}

      {/* the selected compound's name in a white pill, above the pin */}
      {selectedCompound && (
        <CircleMarker
          center={[selectedCompound.lat, selectedCompound.lng]}
          radius={0.1}
          pathOptions={{ opacity: 0, fillOpacity: 0 }}
          interactive={false}
        >
          <Tooltip permanent direction="top" offset={[0, -20]} opacity={1} className="atlas-tip atlas-tip--pill">
            {selectedCompound.nameAr}
          </Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
