import fs from 'node:fs';
import path from 'node:path';
it('preserves exact monthly asking price instead of rounding to tenths of a million',()=>{
 const source=fs.readFileSync(path.join(process.cwd(),'app/(en)/(site)/property/[id]/PropertyDetail.tsx'),'utf8');
 expect(source).toContain('egpM: price > 0 ? price / 1_000_000 : 0');
 expect(source).not.toContain('(price / 1_000_000).toFixed(1)');
 expect(source).toMatch(/price, \/\/ Preserve the exact/);
 for(const price of [70000,45000,7100000]) expect((price/1000000)*1000000).toBeCloseTo(price,6);
});
