import { sourceBackedCenter } from '@/lib/site/registry/verified-centers';
describe('source-backed registry centers',()=>{
 it('does not plot ambiguous or unknown locations',()=>{expect(sourceBackedCenter('unknown location')).toBeUndefined();expect(sourceBackedCenter('sodic')).toBeUndefined();expect(sourceBackedCenter('Mivida or Hyde Park')).toBeUndefined()});
 it('uses separately checked compound coordinates rather than inherited row defaults',()=>{expect(sourceBackedCenter('Mivida')?.lng).toBeCloseTo(31.53985,4);expect(sourceBackedCenter('Hyde Park')?.lat).toBeLessThan(30);expect(sourceBackedCenter('Fifth Square')?.lat).toBeGreaterThan(30.04)});
 it('preserves source links for every match',()=>{expect(sourceBackedCenter('Eastown')?.sourceUrl).toContain('query_place_id=');expect(sourceBackedCenter('Lake View Residence')?.checkedAt).toBe('2026-11-25')});
});
