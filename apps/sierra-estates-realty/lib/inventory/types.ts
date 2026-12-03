export interface InventoryUnit {
  id: string;
  code: string;
  compound: string;
  location: string;
  zone?: string;
  propertyType: string;
  mode: 'sale' | 'rent';
  price: number;
  priceLabel?: string;
  egpM?: number;
  usd?: number;
  beds?: number;
  bath?: number;
  area?: number;
  aiScore?: number;
  img?: string;
  images?: string[];
  finishing?: string;
  isDirectOwner?: boolean;
  advertiserType?: string;
  tag?: string;
  segment?: string;
  lat?: number;
  lng?: number;
}
