/**
 * BRAND CONFIGURATION REGRESSION TEST (Phase 1, master execution command)
 *
 * Guards the active display brand: exactly "Sierra Estates". The old blended
 * string "Sierra Blu Realty / Sierra Estates" must never come back into  // brand-ok: this test exists to keep the old blended name out and the legal entity name intact
 * production-facing configuration, while the legal entity name stays
 * truthful and separate.
 */
import { SiteConfig } from '../lib/config';

describe('Active brand configuration', () => {
  it('uses exactly "Sierra Estates" as the active display brand', () => {
    expect(SiteConfig.branding.name).toBe('Sierra Estates');
  });

  it('never re-introduces the blended "Sierra Blu Realty / Sierra Estates" string', () => {  // brand-ok: this test exists to keep the old blended name out and the legal entity name intact
    expect(SiteConfig.branding.name).not.toContain('/');
    expect(SiteConfig.branding.name).not.toContain('Sierra Blu');  // brand-ok: this test exists to keep the old blended name out and the legal entity name intact
  });

  it('keeps the legal entity name separate and truthful (unchanged)', () => {
    expect(SiteConfig.branding.legalName).toBe(
      'Sierra Blu Realty & Sierra Estates Real Estate Investment'  // brand-ok: this test exists to keep the old blended name out and the legal entity name intact
    );
  });
});
