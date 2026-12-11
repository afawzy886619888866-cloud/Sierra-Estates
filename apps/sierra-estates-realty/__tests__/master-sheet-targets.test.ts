import { reviewSheetTargets, type SheetTargetInput, type SheetTargetCandidate } from '@/lib/services/master-sheet-targets';
const row: SheetTargetInput = { sheetRow: 2, code: 'MS-1', compound: 'Mivida', price: 5000000, area: 180, dealType: 'Sale', phone: '01012345678' };
const target: SheetTargetCandidate = { id: 'real-db-id', ref_id: 'MS-1', compound: 'Mivida', price: 5000000, area_sqm: 180, deal_type: 'resale', owner_phone: '+20 1012345678' };
describe('pure sheet target review', () => {
  it('retains the real primary key only when identifier, unit and contact evidence agree', () => {
    expect(reviewSheetTargets([row], [target])[0]).toEqual({ sheetRow: 2, status: 'evidence_matched', targetId: 'real-db-id', candidateIds: ['real-db-id'], reasons: [], writeApproved: false });
  });
  it('does not create identities for missing matches', () => {
    expect(reviewSheetTargets([row], [])[0]).toMatchObject({ status: 'unresolved', targetId: null, reasons: ['no_identifier_match'] });
  });
  it('does not choose one namespace over another conflicting match', () => {
    const result = reviewSheetTargets([row], [target, { ...target, id: 'other', ref_id: null, code: 'MS-1' }])[0];
    expect(result.targetId).toBeNull(); expect(result.reasons).toContain('ambiguous_identifier');
  });
  it.each(['compound', 'price', 'area_sqm', 'deal_type', 'owner_phone'] as const)('refuses conflicting %s evidence', (field) => {
    const mismatch = { ...target, [field]: field === 'price' || field === 'area_sqm' ? 1 : 'different' };
    expect(reviewSheetTargets([row], [mismatch])[0].targetId).toBeNull();
  });
  it('deduplicates the same target found in several namespaces', () => {
    expect(reviewSheetTargets([row], [{ ...target, code: row.code, unit_code: row.code }])[0].candidateIds).toHaveLength(1);
  });
  it('refuses duplicate source codes and malformed phone suffix matches', () => {
    expect(reviewSheetTargets([row, { ...row, sheetRow: 3 }], [target])[0].reasons).toContain('duplicate_sheet_identity');
    expect(reviewSheetTargets([{ ...row, phone: '12345678' }], [target])[0].reasons).toContain('contact_unconfirmed');
  });
});
