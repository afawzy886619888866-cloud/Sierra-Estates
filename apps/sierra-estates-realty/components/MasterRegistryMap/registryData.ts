export interface UnitListing {
  id: string;
  unitCode: string;
  compoundNameEn: string;
  compoundNameAr?: string;
  propertyType: string;
  mode: 'sale' | 'rent';
  priceEgp: number;
  areaSqm: number;
  bedrooms: number;
  bathrooms: number;
  zone?: string;
  finishing?: string;
  isDirectOwner?: boolean;
}

export const SAMPLE_REGISTRY_UNITS: UnitListing[] = [
  {
    id: 'SE-SL-MV-104',
    unitCode: 'SE-SL-MV-104',
    compoundNameEn: 'Mivida',
    compoundNameAr: 'ميفيدا',
    propertyType: 'Twin House',
    mode: 'sale',
    priceEgp: 24500000,
    areaSqm: 280,
    bedrooms: 4,
    bathrooms: 4,
    zone: 'Golden Square',
    finishing: 'Super Lux',
    isDirectOwner: true,
  },
  {
    id: 'SE-SL-HP-209',
    unitCode: 'SE-SL-HP-209',
    compoundNameEn: 'Hyde Park',
    compoundNameAr: 'هايد بارك',
    propertyType: 'Apartment',
    mode: 'sale',
    priceEgp: 9800000,
    areaSqm: 175,
    bedrooms: 3,
    bathrooms: 3,
    zone: '5th Settlement',
    finishing: 'Fully Finished',
  },
  {
    id: 'SE-RNT-ES-312',
    unitCode: 'SE-RNT-ES-312',
    compoundNameEn: 'Eastown',
    compoundNameAr: 'إيستاون سوديك',
    propertyType: 'Apartment',
    mode: 'rent',
    priceEgp: 55000,
    areaSqm: 160,
    bedrooms: 3,
    bathrooms: 2,
    zone: 'South 90th Street',
    finishing: 'Furnished',
    isDirectOwner: true,
  },
];
