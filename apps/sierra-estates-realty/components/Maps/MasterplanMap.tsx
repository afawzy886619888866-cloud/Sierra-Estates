'use client';

import React from 'react';
import LiveMap, { type MapUnitPin } from './LiveMap';

export default function MasterplanMap({
  units,
  initialTheme = 'dark',
  initialLang = 'en',
  activeUnitId,
  flyToCoords,
  flyToZoom,
  onSelectUnit,
  height = '100%',
}: {
  units: MapUnitPin[];
  inventoryRows?: unknown[];
  initialTheme?: 'light' | 'dark';
  initialLang?: 'en' | 'ar';
  activeUnitId?: string | null;
  flyToCoords?: [number, number] | null;
  flyToZoom?: number;
  onSelectUnit?: (unit: MapUnitPin) => void;
  height?: number | string;
}) {
  return (
    <LiveMap
      units={units}
      mode={initialTheme}
      lang={initialLang}
      activeUnitId={activeUnitId}
      flyToCoords={flyToCoords}
      flyToZoom={flyToZoom}
      onSelectUnit={onSelectUnit}
      height={height}
    />
  );
}
