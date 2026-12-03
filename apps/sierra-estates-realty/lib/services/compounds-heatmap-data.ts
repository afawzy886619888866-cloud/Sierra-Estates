export interface CompoundHeatmapMetric {
  id: string;
  name: string;
  nameAr: string;
  zone: string;
  investmentTier: 'Tier 1 Ultra' | 'Prime Core' | 'High Yield' | 'Growth Corridor';
  rentalCapRate: number;
  avgPricePerSqm: number;
  fiveYearAppreciation: number;
  activeInventoryCount: number;
  avgResalePrice: number;
  avgRentalPriceMonthly: number;
  liquidityScore: number;
  recommendation: string;
}

export const COMPOUNDS_HEATMAP_DATA: CompoundHeatmapMetric[] = [
  {
    id: 'mivida',
    name: 'Mivida',
    nameAr: 'ميفيدا إعمار',
    zone: 'Golden Square',
    investmentTier: 'Tier 1 Ultra',
    rentalCapRate: 11.4,
    avgPricePerSqm: 92500,
    fiveYearAppreciation: 148,
    activeInventoryCount: 184,
    avgResalePrice: 21500000,
    avgRentalPriceMonthly: 68000,
    liquidityScore: 9.6,
    recommendation: 'Strong Buy · Liquidity Leader',
  },
  {
    id: 'hyde-park',
    name: 'Hyde Park',
    nameAr: 'هايد بارك',
    zone: 'Golden Square',
    investmentTier: 'Prime Core',
    rentalCapRate: 12.8,
    avgPricePerSqm: 76400,
    fiveYearAppreciation: 162,
    activeInventoryCount: 245,
    avgResalePrice: 15800000,
    avgRentalPriceMonthly: 52000,
    liquidityScore: 9.4,
    recommendation: 'High Appreciation Arbitrage',
  },
  {
    id: 'mv-icity',
    name: 'Mountain View iCity',
    nameAr: 'ماونتن فيو أي سيتي',
    zone: 'Northern Extension',
    investmentTier: 'High Yield',
    rentalCapRate: 13.6,
    avgPricePerSqm: 71200,
    fiveYearAppreciation: 155,
    activeInventoryCount: 210,
    avgResalePrice: 14200000,
    avgRentalPriceMonthly: 49500,
    liquidityScore: 9.5,
    recommendation: 'Top Family Rental Demand',
  },
  {
    id: 'eastown',
    name: 'Eastown SODIC',
    nameAr: 'إيستاون سوديك',
    zone: 'South 90th St',
    investmentTier: 'Tier 1 Ultra',
    rentalCapRate: 12.1,
    avgPricePerSqm: 84000,
    fiveYearAppreciation: 138,
    activeInventoryCount: 132,
    avgResalePrice: 14900000,
    avgRentalPriceMonthly: 55000,
    liquidityScore: 9.3,
    recommendation: 'Corporate Tenant Favorite',
  },
  {
    id: 'taj-city',
    name: 'Taj City',
    nameAr: 'تاج سيتي',
    zone: 'Suez Road',
    investmentTier: 'High Yield',
    rentalCapRate: 14.2,
    avgPricePerSqm: 62800,
    fiveYearAppreciation: 144,
    activeInventoryCount: 198,
    avgResalePrice: 10600000,
    avgRentalPriceMonthly: 41000,
    liquidityScore: 8.9,
    recommendation: 'Entry Yield Outperformer',
  },
  {
    id: 'al-rehab',
    name: 'Al Rehab City',
    nameAr: 'مدينة الرحاب',
    zone: '1st Settlement',
    investmentTier: 'Prime Core',
    rentalCapRate: 11.9,
    avgPricePerSqm: 58500,
    fiveYearAppreciation: 122,
    activeInventoryCount: 310,
    avgResalePrice: 8900000,
    avgRentalPriceMonthly: 36000,
    liquidityScore: 9.2,
    recommendation: 'Cashflow Stability Core',
  },
];

export function getCompoundsHeatmapData(): CompoundHeatmapMetric[] {
  return COMPOUNDS_HEATMAP_DATA;
}
