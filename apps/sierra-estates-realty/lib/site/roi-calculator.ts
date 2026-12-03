export interface RoiInput {
  price: number;
  monthlyRent: number;
  annualCosts: number;
  annualGrowthPct: number;
  years: number;
}

export interface RoiResult {
  grossYield: number;
  netYield: number;
  annualNet: number;
  futureValue: number;
  profit: number;
  totalReturn: number;
  paybackYears: number | null;
}

export function calculateRoi(input: RoiInput): RoiResult {
  const { price, monthlyRent, annualCosts, annualGrowthPct, years } = input;
  if (!Number.isFinite(price) || price <= 0) throw new Error('Invalid price');
  if (!Number.isFinite(monthlyRent) || monthlyRent < 0) throw new Error('Invalid monthly rent');
  if (!Number.isFinite(annualCosts) || annualCosts < 0) throw new Error('Invalid annual costs');
  if (!Number.isFinite(annualGrowthPct) || annualGrowthPct < -100 || annualGrowthPct > 100) {
    throw new Error('Invalid growth percentage');
  }
  if (!Number.isInteger(years) || years < 1 || years > 50) throw new Error('Invalid horizon');

  const annualGross = monthlyRent * 12;
  const annualNet = annualGross - annualCosts;
  const grossYield = (annualGross / price) * 100;
  const netYield = (annualNet / price) * 100;
  const futureValue = price * Math.pow(1 + annualGrowthPct / 100, years);
  const profit = futureValue - price + annualNet * years;
  const totalReturn = (profit / price) * 100;
  const paybackYears = annualNet > 0 ? price / annualNet : null;

  return {
    grossYield,
    netYield,
    annualNet,
    futureValue,
    profit,
    totalReturn,
    paybackYears,
  };
}
