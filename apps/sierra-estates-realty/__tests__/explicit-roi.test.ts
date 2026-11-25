import { calculateRoi } from '@/lib/site/roi-calculator';
describe('explicit input investment scenarios',()=>{
 const base={price:10000000,monthlyRent:50000,annualCosts:100000,annualGrowthPct:0,years:5};
 it('keeps zero appreciation and uses the provided costs',()=>{expect(calculateRoi(base)).toMatchObject({annualNet:500000,grossYield:6,netYield:5,totalReturn:25,paybackYears:20});});
 it('does not invent payback for negative net rent',()=>{expect(calculateRoi({...base,monthlyRent:0}).paybackYears).toBeNull();});
 it('rejects non-finite inputs and invalid horizons',()=>{expect(()=>calculateRoi({...base,price:0})).toThrow();expect(()=>calculateRoi({...base,years:1.5})).toThrow();expect(()=>calculateRoi({...base,annualCosts:NaN})).toThrow();});
 it('shows loss scenarios honestly',()=>{expect(calculateRoi({...base,monthlyRent:0,annualCosts:0,annualGrowthPct:-10,years:1}).totalReturn).toBeCloseTo(-10);});
});
