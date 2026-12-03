'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface HomeMapArea {
  n: string;
  c: [number, number];
  z?: string;
}

interface Props {
  areas: HomeMapArea[];
  selected: string | null;
  onSelect: (name: string) => void;
  height?: number;
}

/**
 * Homepage map: plain OpenStreetMap raster tiles (no API key) with one gold
 * marker per source-checked compound. Marker positions are approximate area
 * positions, not unit addresses. Clicking a marker selects that compound and
 * the page filters its inventory deck to it.
 */
export default function HomeAreaMap({ areas, selected, onSelect, height = 520 }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<Map<string, L.CircleMarker>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { scrollWheelZoom: false, zoomControl: true, attributionControl: true })
      .setView([30.03, 31.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    map.current = m;
    const pts: L.LatLngExpression[] = [];
    areas.forEach((a) => {
      if (!a.c || a.c.length !== 2) return;
      const mk = L.circleMarker(a.c, {
        radius: 8, color: '#0d0d0d', weight: 2, fillColor: '#d1c292', fillOpacity: 0.95,
      }).addTo(m);
      mk.bindTooltip(a.n, { direction: 'top', offset: [0, -6] });
      mk.on('click', () => onSelectRef.current(a.n));
      markers.current.set(a.n, mk);
      pts.push(a.c);
    });
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts as L.LatLngTuple[]), { padding: [30, 30] });
    setTimeout(() => m.invalidateSize(), 200);
    return () => {
      m.remove();
      map.current = null;
      markers.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    markers.current.forEach((mk, name) => {
      const on = name === selected;
      mk.setStyle({ radius: on ? 12 : 8, fillColor: on ? '#ffffff' : '#d1c292', color: on ? '#9c8243' : '#0d0d0d', weight: on ? 4 : 2 });
      if (on) {
        mk.bringToFront();
        map.current?.panTo(mk.getLatLng(), { animate: true });
      }
    });
  }, [selected]);

  return <div ref={el} className="home-area-map" style={{ height, width: '100%' }} role="application" aria-label="Map of Fifth Settlement compounds" />;
}
