'use client';
import React, { useMemo, useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Tooltip, ZoomControl, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { InventoryUnit } from '@/lib/inventory/types';
import { sourceBackedCenter } from '@/lib/site/registry/verified-centers';
import { MANUAL_TARGETS } from '@/lib/site/registry/manual-targets';
function ResetMap() { const map = useMap(); return <button className="registry-reset" type="button" onClick={() => map.setView([30.027,31.535],12)} aria-label="Reset map view">◎</button>; }
export default function RegistryMap({ units, isAr, onCompound }: { units: InventoryUnit[]; isAr: boolean; onCompound: (name: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const groups = useMemo(() => {
    const result = new Map<string,{ name: string; count: number; photos: number; lat: number; lng: number; approx: boolean; sourceUrl: string }>();
    for (const u of units) {
      const name = u.compound || u.location;
      const center = sourceBackedCenter(name);
      if (!center) continue;
      const key=name.toLowerCase().trim();
      const row = result.get(key) || {name,count:0,photos:0,lat:center.lat,lng:center.lng,approx:true,sourceUrl:center.sourceUrl};
      row.count++; if(u.hasPhoto) row.photos++; result.set(key,row);
    }
    return [...result.values()].sort((a,b)=>b.count-a.count);
  },[units]);
  const current = groups.find(g=>g.name===selected);
  return <section className="registry-section" aria-label={isAr ? 'خريطة الكمبوندات والوحدات' : 'Compound and property map'}>
    <div className="registry-top"><span>MASTER REGISTRY / {isAr ? 'القاهرة الجديدة' : 'NEW CAIRO'}</span><span>{groups.length} {isAr ? 'منطقة لها إحداثيات في النتائج' : 'areas with coordinates in results'}</span></div>
    <div className="registry-map">
      <MapContainer center={[30.027,31.535]} zoom={12} minZoom={10} maxZoom={17} scrollWheelZoom={false} zoomControl={false} style={{height:'100%',width:'100%'}}>
        <TileLayer className="registry-base-tiles" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
        <ZoomControl position="topleft" /><ResetMap />
        {groups.map(g=><CircleMarker key={g.name} center={[g.lat,g.lng]} radius={Math.min(23,9+Math.log2(g.count+1)*2)} pathOptions={{color:selected===g.name?'#f7e9d0':'#c59a76',weight:selected===g.name?3:1.5,fillColor:selected===g.name?'#c59a76':'#183b49',fillOpacity:.9}} eventHandlers={{click:()=>setSelected(g.name)}}><Tooltip direction="top" opacity={1} permanent={g.count>30}><span>{g.name} · {g.count}</span></Tooltip></CircleMarker>)}
      </MapContainer>
      <div className="registry-hud"><span>{isAr ? 'مراكز مناطق تقريبية' : 'Approximate area centers'}</span><b>{isAr ? 'اختر نقطة لاستكشاف الوحدات' : 'Select a point to explore properties'}</b></div>
      {current && <aside className="registry-detail"><button type="button" className="registry-close" aria-label={isAr?'إغلاق':'Close'} onClick={()=>setSelected(null)}>×</button><small>{isAr?'من نتائج الكتالوج الحالية':'FROM CURRENT CATALOG RESULTS'}</small><h2>{current.name}</h2><p>{current.count.toLocaleString()} {isAr?'سجل منشور':'published records'} · {current.photos} {isAr?'بصور مرفقة':'with photo links'}</p><p>{isAr?'الموضع مركز تقريبي للمنطقة وليس عنوان الوحدة أو حدود الكمبوند.':'Position is an approximate area center, not a unit address or compound boundary.'}</p><a href={current.sourceUrl} target="_blank" rel="noopener noreferrer">{isAr?'مصدر الموقع التقريبي ↗':'Approximate location source ↗'}</a><button className="registry-show" type="button" onClick={()=>onCompound(current.name)}>{isAr?'عرض الوحدات':'Show properties'} ↗</button></aside>}
    </div>
    <div className="registry-bottom"><p>{isAr?'الأرقام من النتائج المحمّلة فقط. تُعرض نقاط المناطق التي تم التحقق من مصدر موقعها؛ باقي المناطق متاحة بالبحث دون نقطة. لا نُقدّر أسعارًا أو خطط سداد.':'Counts reflect loaded results only. Only source-checked areas are plotted; other areas remain searchable without a pin. Missing prices and payment plans are not estimated.'}</p><div className="registry-targets"><span>{isAr?'من دليل تغطية سييرا:':'From Sierra’s coverage guide:'}</span>{MANUAL_TARGETS.slice(0,8).map(t=><button key={t.en} type="button" onClick={()=>onCompound(t.en)}>{isAr?t.ar:t.en}</button>)}</div></div>
  </section>;
}
