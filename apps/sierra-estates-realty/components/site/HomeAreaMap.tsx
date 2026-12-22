'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@/app/site-styles/map-pins.css';

export interface HomeMapArea {
  n: string;
  c: [number, number];
  z?: string;
}

interface Props {
  areas: HomeMapArea[];
  selected: string | null;
  onSelect: (name: string) => void;
  /** Fires as the cursor enters and leaves a compound pin, so the page can preview it. */
  onHover?: (name: string | null) => void;
  height?: number;
}

/** Two pins closer than this on screen are drawn as one cluster. */
const CLUSTER_PX = 44;

function pinIcon(count: number, on: boolean) {
  const size = count > 1 ? Math.min(46, 28 + Math.log2(count) * 7) : 22;
  const cls = `hz-pin${count > 1 ? ' hz-pin-cluster' : ''}${on ? ' hz-pin-on' : ''}`;
  const body =
    count > 1
      ? `<span class="${cls}" style="--hz-size:${size}px"><span class="hz-pin-halo"></span><span class="hz-pin-count">${count}</span></span>`
      : `<span class="${cls}" style="--hz-size:${size}px"><span class="hz-pin-halo"></span><span class="hz-pin-core"></span></span>`;
  return L.divIcon({ className: 'hz-pin-wrap', html: body, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

/**
 * Compound map: OpenStreetMap raster tiles (no API key) with one designed pin
 * per source-checked compound. Pins that fall within ~44px of each other at the
 * current zoom are drawn as one cluster with a count, so a dense run of
 * compounds reads as a single object rather than a pile.
 *
 * Marker positions are approximate area positions, not unit addresses.
 */
export default function HomeAreaMap({ areas, selected, onSelect, onHover, height = 520 }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;

  const draw = () => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const valid = areas.filter((a) => Array.isArray(a.c) && a.c.length === 2);
    if (!valid.length) return;

    const zoom = m.getZoom();
    const projected = valid.map((a) => ({ a, p: m.project(L.latLng(a.c[0], a.c[1]), zoom) }));
    const taken = new Array(projected.length).fill(false);
    const groups: { lat: number; lng: number; items: typeof projected }[] = [];

    for (let i = 0; i < projected.length; i++) {
      if (taken[i]) continue;
      taken[i] = true;
      const items = [projected[i]];
      for (let j = i + 1; j < projected.length; j++) {
        if (taken[j]) continue;
        if (projected[i].p.distanceTo(projected[j].p) <= CLUSTER_PX) {
          items.push(projected[j]);
          taken[j] = true;
        }
      }
      groups.push({
        lat: items.reduce((s, it) => s + it.a.c[0], 0) / items.length,
        lng: items.reduce((s, it) => s + it.a.c[1], 0) / items.length,
        items,
      });
    }

    groups.forEach((group) => {
      const names = group.items.map((it) => it.a.n);
      const on = names.length === 1 && names[0] === selected;
      const mk = L.marker(L.latLng(group.lat, group.lng), {
        icon: pinIcon(names.length, on),
        title: names.length > 1 ? `${names.length} compounds` : names[0],
        keyboard: true,
        riseOnHover: true,
      }).addTo(g);
      mk.bindTooltip(names.length > 1 ? `${names.length} compounds` : names[0], { direction: 'top', offset: [0, -10], className: 'hz-tip' });
      mk.on('click', () => {
        if (names.length === 1) onSelectRef.current(names[0]);
        else m.setView(L.latLng(group.lat, group.lng), Math.min(16, m.getZoom() + 2), { animate: true });
      });
      // Hover answers immediately: no click, and no need to run the smart
      // filter first.
      mk.on('mouseover', () => {
        const node = mk.getElement();
        if (node) node.querySelector('.hz-pin')?.classList.add('hz-pin-hov');
        if (names.length === 1) onHoverRef.current?.(names[0]);
      });
      mk.on('mouseout', () => {
        const node = mk.getElement();
        if (node) node.querySelector('.hz-pin')?.classList.remove('hz-pin-hov');
        if (names.length === 1) onHoverRef.current?.(null);
      });
    });
  };

  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { scrollWheelZoom: false, zoomControl: true, attributionControl: true }).setView([30.03, 31.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    m.on('zoomend', () => drawRef.current());
    setTimeout(() => m.invalidateSize(), 200);
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw when the filtered set or the selection changes; open on the result.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    draw();
    const valid = areas.filter((a) => Array.isArray(a.c) && a.c.length === 2);
    if (valid.length > 1) {
      // Fit the dense core, not the whole set: one compound that genuinely sits
      // far from the rest (Uptown Cairo is 30 km west) would otherwise pull the
      // view out until every pin is a dot in the same street pattern.
      const cLat = valid.reduce((s, a) => s + a.c[0], 0) / valid.length;
      const cLng = valid.reduce((s, a) => s + a.c[1], 0) / valid.length;
      const byDistance = [...valid].sort(
        (a, b) => Math.hypot(a.c[0] - cLat, a.c[1] - cLng) - Math.hypot(b.c[0] - cLat, b.c[1] - cLng),
      );
      const core = byDistance.slice(0, Math.max(2, Math.ceil(byDistance.length * 0.85)));
      const bounds = L.latLngBounds(L.latLng(core[0].c[0], core[0].c[1]), L.latLng(core[0].c[0], core[0].c[1]));
      core.forEach((a) => bounds.extend(L.latLng(a.c[0], a.c[1])));
      m.fitBounds(bounds, { padding: [34, 34], maxZoom: 14 });
    } else if (valid.length === 1) m.setView(L.latLng(valid[0].c[0], valid[0].c[1]), 14);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areas]);

  useEffect(() => {
    draw();
    const hit = areas.find((a) => a.n === selected);
    if (hit && map.current) map.current.panTo(L.latLng(hit.c[0], hit.c[1]), { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  return <div ref={el} className="home-area-map" style={{ height, width: '100%' }} role="application" aria-label="Map of Fifth Settlement compounds" />;
}
