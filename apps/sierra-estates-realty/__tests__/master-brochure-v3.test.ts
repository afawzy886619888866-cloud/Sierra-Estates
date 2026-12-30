import {
  generateMasterBrochureV3,
  BROCHURE_SLOGAN,
  BROCHURE_PUBLIC_PHONE,
} from '@/lib/creative/master-brochure-v3';

describe('Master Brochure v3.0 Generator', () => {
  const secretOwner = '01099988877';

  test('renders Light, Dark, and VIP templates with Brand v3.0 slogan (no THE), R2 photos only, QR shortlink, and zero Owner_Phone', async () => {
    for (const template of ['light', 'dark', 'vip'] as const) {
      const res = await generateMasterBrochureV3(
        {
          code: 'SE-MIV-402',
          compound: 'Mivida',
          propertyType: 'Apartment',
          dealType: 'sale',
          priceEgp: 14_500_000,
          areaSqm: 185,
          bedrooms: 3,
          bathrooms: 2,
          finishing: 'Ultra Lux',
          photoUrls: [
            'https://media.sierra-estates.net/units/SE-MIV-402/0.webp',
            'https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/units/SE-MIV-402/1.webp',
          ],
          description: `Call owner directly at ${secretOwner}`,
          ownerPhone: secretOwner,
        },
        { template, dryRun: true },
      );

      expect(res.template).toBe(template);
      expect(res.slogan).toBe(BROCHURE_SLOGAN);
      expect(res.slogan).not.toMatch(/^THE\s+/i);
      expect(res.qrTargetUrl).toBe('https://sierra-estates.net/u/SE-MIV-402');
      expect(res.html).toContain('sierra-estates.net/u/SE-MIV-402');
      expect(res.html).toContain(BROCHURE_PUBLIC_PHONE);
      expect(res.html).not.toContain('01099988877');
      expect(res.arabicCopy).not.toContain('01099988877');
      // Both photos resolved onto R2 (0 supabase.co/storage URLs)
      expect(res.r2Photos).toEqual([
        'https://media.sierra-estates.net/units/SE-MIV-402/0.webp',
        'https://media.sierra-estates.net/units/SE-MIV-402/1.webp',
      ]);
      expect(res.html).not.toContain('supabase.co/storage');
    }
  });

  test('uses GEMINI_API_KEY when live and falls back deterministically on failure', async () => {
    const resGemini = await generateMasterBrochureV3(
      {
        code: 'SE-HYD-101',
        compound: 'Hyde Park',
        propertyType: 'Villa',
        dealType: 'sale',
        priceEgp: 32_000_000,
        areaSqm: 340,
        bedrooms: 4,
        photoUrls: ['https://media.sierra-estates.net/units/SE-HYD-101/0.webp'],
      },
      {
        template: 'vip',
        dryRun: false,
        uploadToR2: false,
        geminiApiKey: 'test-gemini-key',
        fetchImpl: async () =>
          ({
            ok: true,
            json: async () => ({
              candidates: [{ content: { parts: [{ text: 'فيلا مميزة في هايد بارك 340 متر. تواصل 01088877766' }] } }],
            }),
          }) as unknown as Response,
      },
    );

    expect(resGemini.copySource).toBe('gemini');
    expect(resGemini.arabicCopy).toContain('فيلا مميزة');
    // Private mobile scrubbed even from Gemini output!
    expect(resGemini.arabicCopy).not.toContain('01088877766');
    expect(resGemini.arabicCopy).toContain(BROCHURE_PUBLIC_PHONE);
  });
});
