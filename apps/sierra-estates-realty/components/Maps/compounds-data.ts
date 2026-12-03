import { HZDATA } from '@/lib/site/data';

export interface CompoundLocation {
  id: string;
  nameEn: string;
  nameAr: string;
  zone: string;
  lat: number;
  lng: number;
  avgPriceM?: number;
  growth?: string;
}

export const COMPOUND_LOCATIONS: CompoundLocation[] = HZDATA.compounds.map((c, idx) => ({
  id: `cpd-${idx + 1}`,
  nameEn: c.n,
  nameAr: c.n,
  zone: c.z,
  lat: c.c[0],
  lng: c.c[1],
  avgPriceM: c.priceM,
  growth: c.g,
}));
