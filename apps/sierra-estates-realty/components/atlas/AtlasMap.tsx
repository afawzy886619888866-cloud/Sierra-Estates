'use client';

import { useEffect } from 'react';
import { MapContainer, TileLayer, CircleMarker, Circle, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { AtlasPin } from '@/lib/atlas/merge';
import type { AtlasZone } from '@/lib/atlas/compounds';

export interface AtlasMapProps {
  theme: 'light' | 'dark';
  hovered: string | null;
  selected: string | null;
  onHover: (code: string | null) => void;
  onSelect: (code: string) => void;
  zoom: number;
  onZoom: (z: number) => void;
  pins: AtlasPin[];
  zones: AtlasZone[];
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

export default function AtlasMap({
  theme,
  hovered,
  selected,
  onHover,
  onSelect,
  zoom,
  onZoom,
  pins,
  zones,
}: AtlasMapProps) {
  const p = PALETTE[theme];
  const active = hovered || selected;
  const activePin = pins.find((c) => c.code === active) || null;
  const activeZone = activePin?.zoneEn || null;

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

      {zones.map((z) => {
        const isActive = activeZone === z.nameEn;
        return (
          <Circle
            key={z.nameEn}
            center={[z.lat, z.lng]}
            radius={z.radius}
            pathOptions={{
              color: p.zoneStroke,
              weight: isActive ? 1.6 : 0.8,
              opacity: isActive ? 0.9 : 0.4,
              fillColor: p.zoneFill,
              fillOpacity: isActive ? 0.12 : 0.045,
              dashArray: '3 6',
            }}
            interactive={false}
          />
        );
      })}

      {pins.map((c) => {
        const isActive = active === c.code;
        const inActiveZone = activeZone === c.zoneEn;
        // Radius tracks real stock: a compound with 400 units is visibly bigger
        // than one with 3, and an empty compound stays small.
        const base = c.kind === 'zone' ? 5 : c.units > 0 ? 6 + Math.min(Math.sqrt(c.units), 8) : 6;
        const r = isActive ? base + 4 : base;
        const fill =
          c.confidence === 'estimated' ? p.estimated : c.kind === 'zone' ? p.markerZone : p.marker;
        return (
          <CircleMarker
            key={c.code}
            center={[c.lat, c.lng]}
            radius={r}
            pathOptions={{
              color: isActive ? p.active : inActiveZone ? p.active : theme === 'light' ? '#ffffff' : '#0a0f16',
              weight: isActive ? 3 : inActiveZone ? 2 : 1.4,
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
                {c.units > 0 ? `${c.units.toLocaleString('en-US')} وحدة متاحة` : 'لا يوجد مخزون'}
              </span>
            </Tooltip>
          </CircleMarker>
        );
      })}

      {zoom >= 13 &&
        pins.map((c) => (
          <CircleMarker
            key={`lbl-${c.code}`}
            center={[c.lat, c.lng]}
            radius={0.1}
            pathOptions={{ opacity: 0, fillOpacity: 0 }}
            interactive={false}
          >
            <Tooltip permanent direction="right" offset={[6, 0]} opacity={0.92} className={`atlas-tip atlas-tip--static atlas-tip--${theme}`}>
              {c.nameAr}
            </Tooltip>
          </CircleMarker>
        ))}
    </MapContainer>
  );
}
