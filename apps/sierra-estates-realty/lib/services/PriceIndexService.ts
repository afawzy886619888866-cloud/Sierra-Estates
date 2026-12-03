export interface PriceIndexCompoundRow {
  id: string;
  nameEn: string;
  nameAr: string;
  zone: string;
  zoneAr: string;
  tier: 'Ultra Luxury' | 'Prime' | 'Core';
  totalUnitsTracked: number;
  avgPricePerSqm: number;
  minPricePerSqm: number;
  maxPricePerSqm: number;
  momChangePercent: number;
  yoyChangePercent: number;
  projected3YrROI: number;
  annualRentalYield: number;
}

export interface MonthlyPriceIndex {
  period: string;
  marketSummary: {
    avgPricePerSqm: number;
    momChangePercent: number;
    yoyChangePercent: number;
    totalAnalyzedUnits: number;
    totalTrackedCompounds: number;
    topAppreciatingCompound: {
      nameEn: string;
      nameAr: string;
      changePercent: number;
    };
  };
  historicalTrend: Array<{
    month: string;
    labelEn: string;
    labelAr: string;
    avgPricePerSqm: number;
    indexBase100: number;
  }>;
  compounds: PriceIndexCompoundRow[];
}

const INDEX_DATA: MonthlyPriceIndex = {
  period: 'December 2026',
  marketSummary: {
    avgPricePerSqm: 75850,
    momChangePercent: 2.4,
    yoyChangePercent: 26.8,
    totalAnalyzedUnits: 1942,
    totalTrackedCompounds: 52,
    topAppreciatingCompound: {
      nameEn: 'Hyde Park',
      nameAr: 'هايد بارك',
      changePercent: 3.8,
    },
  },
  historicalTrend: [
    { month: '2026-07', labelEn: 'Jul', labelAr: 'يوليو', avgPricePerSqm: 67200, indexBase100: 100.0 },
    { month: '2026-08', labelEn: 'Aug', labelAr: 'أغسطس', avgPricePerSqm: 68900, indexBase100: 102.5 },
    { month: '2026-09', labelEn: 'Sep', labelAr: 'سبتمبر', avgPricePerSqm: 70450, indexBase100: 104.8 },
    { month: '2026-10', labelEn: 'Oct', labelAr: 'أكتوبر', avgPricePerSqm: 72300, indexBase100: 107.6 },
    { month: '2026-11', labelEn: 'Nov', labelAr: 'نوفمبر', avgPricePerSqm: 74050, indexBase100: 110.2 },
    { month: '2026-12', labelEn: 'Dec', labelAr: 'ديسمبر', avgPricePerSqm: 75850, indexBase100: 112.9 },
  ],
  compounds: [
    {
      id: 'mivida',
      nameEn: 'Mivida',
      nameAr: 'ميفيدا إعمار',
      zone: 'Golden Square',
      zoneAr: 'المربع الذهبي',
      tier: 'Ultra Luxury',
      totalUnitsTracked: 286,
      avgPricePerSqm: 92500,
      minPricePerSqm: 78000,
      maxPricePerSqm: 118000,
      momChangePercent: 2.9,
      yoyChangePercent: 29.4,
      projected3YrROI: 78,
      annualRentalYield: 11.4,
    },
    {
      id: 'hyde-park',
      nameEn: 'Hyde Park',
      nameAr: 'هايد بارك',
      zone: 'Golden Square',
      zoneAr: 'المربع الذهبي',
      tier: 'Ultra Luxury',
      totalUnitsTracked: 312,
      avgPricePerSqm: 76400,
      minPricePerSqm: 62000,
      maxPricePerSqm: 96000,
      momChangePercent: 3.8,
      yoyChangePercent: 31.2,
      projected3YrROI: 84,
      annualRentalYield: 12.8,
    },
    {
      id: 'eastown',
      nameEn: 'Eastown SODIC',
      nameAr: 'إيستاون سوديك',
      zone: 'South 90th St',
      zoneAr: 'شارع التسعين الجنوبي',
      tier: 'Ultra Luxury',
      totalUnitsTracked: 194,
      avgPricePerSqm: 84000,
      minPricePerSqm: 71000,
      maxPricePerSqm: 102000,
      momChangePercent: 2.3,
      yoyChangePercent: 24.5,
      projected3YrROI: 72,
      annualRentalYield: 12.1,
    },
    {
      id: 'mv-icity',
      nameEn: 'Mountain View iCity',
      nameAr: 'ماونتن فيو أي سيتي',
      zone: 'Northern Extension',
      zoneAr: 'الامتداد الشمالي',
      tier: 'Prime',
      totalUnitsTracked: 268,
      avgPricePerSqm: 71200,
      minPricePerSqm: 58000,
      maxPricePerSqm: 89000,
      momChangePercent: 3.1,
      yoyChangePercent: 27.9,
      projected3YrROI: 81,
      annualRentalYield: 13.6,
    },
    {
      id: 'villette',
      nameEn: 'Villette SODIC',
      nameAr: 'فيليت سوديك',
      zone: 'Golden Square',
      zoneAr: 'المربع الذهبي',
      tier: 'Ultra Luxury',
      totalUnitsTracked: 142,
      avgPricePerSqm: 88900,
      minPricePerSqm: 74000,
      maxPricePerSqm: 112000,
      momChangePercent: 2.6,
      yoyChangePercent: 26.1,
      projected3YrROI: 76,
      annualRentalYield: 10.9,
    },
    {
      id: 'taj-city',
      nameEn: 'Taj City',
      nameAr: 'تاج سيتي',
      zone: 'Suez Road',
      zoneAr: 'طريق السويس',
      tier: 'Core',
      totalUnitsTracked: 229,
      avgPricePerSqm: 62800,
      minPricePerSqm: 51000,
      maxPricePerSqm: 76000,
      momChangePercent: 2.1,
      yoyChangePercent: 23.4,
      projected3YrROI: 74,
      annualRentalYield: 14.2,
    },
  ],
};

export const PriceIndexService = {
  async getMonthlyPriceIndex(): Promise<MonthlyPriceIndex> {
    return INDEX_DATA;
  },
  getBenchmarkPricePerSqm(compound: string): number {
    const lower = compound.trim().toLowerCase();
    const match = INDEX_DATA.compounds.find(
      (c) => c.nameEn.toLowerCase().includes(lower) || lower.includes(c.nameEn.toLowerCase()),
    );
    return match ? match.avgPricePerSqm : INDEX_DATA.marketSummary.avgPricePerSqm;
  },
  generateDatasetSchema(data: MonthlyPriceIndex) {
    return {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: `Sierra Estates New Cairo Real Estate Price Index (${data.period})`,
      description: `Monthly benchmark of New Cairo price per square meter (${data.marketSummary.avgPricePerSqm} EGP/m²).`,
      url: 'https://sierra-estates.net/price-index',
      creator: {
        '@type': 'Organization',
        name: 'Sierra Estates',
      },
    };
  },
};
