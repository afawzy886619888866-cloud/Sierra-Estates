export interface RoiInputs { price: number; monthlyRent: number; annualCosts: number; annualGrowthPct: number; years: number }
export function calculateRoi(input: RoiInputs) {
  const { price, monthlyRent, annualCosts, annualGrowthPct, years } = input;
  if (!Object.values(input).every(Number.isFinite)) throw new Error('Enter a number in every field.');
  if (price <= 0 || monthlyRent < 0 || annualCosts < 0 || annualGrowthPct < -100 || annualGrowthPct > 100 || !Number.isInteger(years) || years < 1 || years > 50) throw new Error('Check the input ranges.');
  const annualGross = monthlyRent * 12;
  const annualNet = annualGross - annualCosts;
  const futureValue = price * Math.pow(1 + annualGrowthPct / 100, years);
  const netRentTotal = annualNet * years;
  const profit = futureValue - price + netRentTotal;
  return { annualGross, annualNet, futureValue, netRentTotal, profit, grossYield: annualGross / price * 100, netYield: annualNet / price * 100, totalReturn: profit / price * 100, paybackYears: annualNet > 0 ? price / annualNet : null };
}
