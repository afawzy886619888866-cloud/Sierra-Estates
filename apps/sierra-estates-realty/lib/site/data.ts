export interface SiteCompound {
  n: string;
  z: string;
  c: [number, number];
  priceM: number;
  ai: number;
  g: string;
  units?: number;
}

export interface SiteListingItem {
  id: number | string;
  code: string;
  cmp: string;
  zone: string;
  type: string;
  beds: number;
  bath: number;
  area: number;
  price: number;
  egpM: number;
  usd: number;
  ai: number;
  tag: string | null;
  mode: 'sale' | 'rent';
  agent: string;
  ago: string;
  img: string;
  finishing?: string;
}

const COMPOUNDS: SiteCompound[] = [
  { n: 'Mivida', z: '5th Settlement', c: [30.0148, 31.4842], priceM: 18.5, ai: 9.4, g: '+22%', units: 2400 },
  { n: 'Hyde Park', z: '5th Settlement', c: [30.0085, 31.4981], priceM: 17.8, ai: 9.6, g: '+24%', units: 2100 },
  { n: 'Mountain View iCity', z: '5th Settlement', c: [30.0365, 31.5221], priceM: 14.2, ai: 9.5, g: '+25%', units: 1820 },
  { n: 'Eastown', z: '5th Settlement', c: [30.0175, 31.4918], priceM: 13.4, ai: 9.1, g: '+19%', units: 1600 },
  { n: 'Villette', z: 'Golden Square', c: [30.0252, 31.5034], priceM: 21.0, ai: 9.3, g: '+21%', units: 880 },
  { n: 'Taj City', z: 'Ring Road', c: [30.0721, 31.4148], priceM: 10.6, ai: 8.9, g: '+20%', units: 1950 },
  { n: 'Al Rehab', z: 'New Cairo', c: [30.0581, 31.4926], priceM: 8.4, ai: 8.7, g: '+16%', units: 4200 },
  { n: 'Madinaty', z: 'Madinaty', c: [30.0972, 31.6352], priceM: 7.2, ai: 8.8, g: '+15%', units: 8500 },
  { n: 'Palm Hills NC', z: 'Golden Square', c: [30.0218, 31.5315], priceM: 22.4, ai: 9.2, g: '+23%', units: 1200 },
  { n: 'Lake View', z: 'Golden Square', c: [30.0212, 31.4810], priceM: 24.0, ai: 9.1, g: '+18%', units: 640 },
  { n: 'Katameya Heights', z: '5th Settlement', c: [29.9978, 31.4412], priceM: 32.5, ai: 9.5, g: '+19%', units: 520 },
  { n: 'Katameya Dunes', z: '5th Settlement', c: [30.0021, 31.4715], priceM: 28.0, ai: 9.3, g: '+20%', units: 610 },
  { n: 'Uptown Cairo', z: 'Mokattam', c: [30.0241, 31.3095], priceM: 19.4, ai: 9.4, g: '+27%', units: 3200 },
  { n: 'El Patio Oro', z: 'Golden Square', c: [30.0195, 31.5122], priceM: 15.6, ai: 9.0, g: '+21%', units: 760 },
  { n: 'Sarai', z: 'Mostakbal City', c: [30.0765, 31.6512], priceM: 8.9, ai: 8.6, g: '+22%', units: 2100 },
  { n: 'Cairo Plaza', z: 'El-Mataria', c: [30.1213, 31.3137], priceM: 6.5, ai: 8.9, g: '+18%', units: 320 },
];

const COMPOUND_IMGS: Record<string, string> = {
  Mivida: 'https://images.unsplash.com/photo-1613977257363-707ba9348227?auto=format&fit=crop&w=900&q=80',
  'Hyde Park': 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=900&q=80',
  'Mountain View iCity': 'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=900&q=80',
  Eastown: 'https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=900&q=80',
  Villette: 'https://images.unsplash.com/photo-1600047509807-ba8f99d2cdde?auto=format&fit=crop&w=900&q=80',
  'Taj City': 'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=900&q=80',
  'Al Rehab': 'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=900&q=80',
  Madinaty: 'https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=900&q=80',
  'Palm Hills NC': 'https://images.unsplash.com/photo-1600573472591-ee6b68d14c68?auto=format&fit=crop&w=900&q=80',
};

const LISTINGS: SiteListingItem[] = [
  {
    id: 1,
    code: 'SE-MIV-S-245-0101',
    cmp: 'Mivida',
    zone: '5th Settlement',
    type: 'Villa',
    beds: 4,
    bath: 5,
    area: 385,
    price: 28500000,
    egpM: 28.5,
    usd: 587628,
    ai: 9.4,
    tag: 'Direct Owner',
    mode: 'sale',
    agent: 'Sierra Advisor Desk',
    ago: '2h ago',
    img: COMPOUND_IMGS.Mivida,
    finishing: 'Fully finished',
  },
  {
    id: 2,
    code: 'SE-HP-S-185-0204',
    cmp: 'Hyde Park',
    zone: '5th Settlement',
    type: 'Apartment',
    beds: 3,
    bath: 3,
    area: 185,
    price: 9800000,
    egpM: 9.8,
    usd: 202061,
    ai: 9.2,
    tag: 'Direct Owner',
    mode: 'sale',
    agent: 'Sierra Advisor Desk',
    ago: '4h ago',
    img: COMPOUND_IMGS['Hyde Park'],
    finishing: 'Fully finished',
  },
  {
    id: 3,
    code: 'SE-MVI-R-210-0312',
    cmp: 'Mountain View iCity',
    zone: '5th Settlement',
    type: 'Duplex',
    beds: 3,
    bath: 3,
    area: 210,
    price: 55000,
    egpM: 0.06,
    usd: 1100,
    ai: 9.5,
    tag: 'Furnished',
    mode: 'rent',
    agent: 'Sierra Advisor Desk',
    ago: '1h ago',
    img: COMPOUND_IMGS['Mountain View iCity'],
    finishing: 'Furnished',
  },
  {
    id: 4,
    code: 'SE-EST-S-165-0418',
    cmp: 'Eastown',
    zone: '5th Settlement',
    type: 'Apartment',
    beds: 3,
    bath: 2,
    area: 165,
    price: 11200000,
    egpM: 11.2,
    usd: 230927,
    ai: 9.0,
    tag: 'Verified',
    mode: 'sale',
    agent: 'Sierra Advisor Desk',
    ago: '6h ago',
    img: COMPOUND_IMGS.Eastown,
    finishing: 'Fully finished',
  },
  {
    id: 5,
    code: 'SE-VIL-S-260-0507',
    cmp: 'Villette',
    zone: 'Golden Square',
    type: 'Townhouse',
    beds: 4,
    bath: 4,
    area: 260,
    price: 21500000,
    egpM: 21.5,
    usd: 443298,
    ai: 9.3,
    tag: 'Direct Owner',
    mode: 'sale',
    agent: 'Sierra Advisor Desk',
    ago: '1d ago',
    img: COMPOUND_IMGS.Villette,
    finishing: 'Semi-finished',
  },
  {
    id: 6,
    code: 'SE-TAJ-R-145-0602',
    cmp: 'Taj City',
    zone: 'Ring Road',
    type: 'Apartment',
    beds: 2,
    bath: 2,
    area: 145,
    price: 38000,
    egpM: 0.04,
    usd: 760,
    ai: 8.9,
    tag: 'Ready',
    mode: 'rent',
    agent: 'Sierra Advisor Desk',
    ago: '3h ago',
    img: COMPOUND_IMGS['Taj City'],
    finishing: 'Furnished',
  },
  {
    id: 7,
    code: 'SE-MAD-R-130-0711',
    cmp: 'Madinaty',
    zone: 'Madinaty',
    type: 'Apartment',
    beds: 3,
    bath: 2,
    area: 130,
    price: 24000,
    egpM: 0.02,
    usd: 480,
    ai: 8.8,
    tag: 'Garden',
    mode: 'rent',
    agent: 'Sierra Advisor Desk',
    ago: '5h ago',
    img: COMPOUND_IMGS.Madinaty,
    finishing: 'Furnished',
  },
  {
    id: 8,
    code: 'SE-PH-S-310-0803',
    cmp: 'Palm Hills NC',
    zone: 'Golden Square',
    type: 'Twin House',
    beds: 4,
    bath: 4,
    area: 310,
    price: 24900000,
    egpM: 24.9,
    usd: 513402,
    ai: 9.2,
    tag: 'Prime Lot',
    mode: 'sale',
    agent: 'Sierra Advisor Desk',
    ago: '1d ago',
    img: COMPOUND_IMGS['Palm Hills NC'],
    finishing: 'Core & shell',
  },
];

export const HZDATA = {
  compounds: COMPOUNDS,
  featured: ['Mivida', 'Hyde Park', 'Mountain View iCity', 'Eastown', 'Villette', 'Palm Hills NC'],
  compoundImgs: COMPOUND_IMGS,
  listings: LISTINGS,
  unitsFor: (compound: string) =>
    LISTINGS.filter((u) => u.cmp.toLowerCase() === compound.toLowerCase()),
};
