/**
 * What a client actually receives for a matched unit.
 *
 * The spec is three things per unit: its public code, the page a client can open
 * (/u/<code>), and one real photo when the unit has one. It also has to carry no
 * owner phone - the reply passes the outbound firewall before it is returned.
 */
import { handleLeilaLine2Message, type LeilaDependencies, type LeilaClientMemory } from '@/lib/server/leila-line2-agent';
import { SiteConfig } from '@/lib/config';

const R2_PHOTO = 'https://media.sierra-estates.net/property-media/units/SE27R-1042/photo-1.jpg';

function depsFor(inventory: Array<Record<string, unknown>>): LeilaDependencies {
  const store = new Map<string, LeilaClientMemory>();
  return {
    async loadMemory(phone) {
      return store.get(phone) || null;
    },
    async saveMemory(mem) {
      store.set(mem.phone, mem);
    },
    async searchInventory() {
      return inventory;
    },
    async saveClientRequest() {
      return { ok: true, id: 'req-1' };
    },
    async saveBooking() {
      return { ok: true, id: 'book-1' };
    },
    async notifyAhmedTelegram() {
      return { sent: true };
    },
  };
}

describe('Leila outbound unit line', () => {
  it('carries the public code, the /u/<code> link and one R2 photo, and no owner phone', async () => {
    const deps = depsFor([
      {
        id: 'unit-1',
        code: 'SE27R-1042',
        compound: 'Mivida',
        deal_type: 'rent',
        property_type: 'apartment',
        price: 45000,
        area_sqm: 160,
        bedrooms: 3,
        status: 'available',
        images: [R2_PHOTO],
        owner_phone: '+201092048333',
        owner_name: 'Mahmoud El-Sayed',
      },
    ]);

    const res = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '+201000000001', message: 'عايز شقة للإيجار في ميفيدا' },
      deps,
    );

    expect(res.replyText).toContain('SE27R-1042');
    expect(res.replyText).toContain(`${SiteConfig.siteUrl}/u/SE27R-1042`);
    expect(res.replyText).toContain(R2_PHOTO);
    // the owner's phone and name never reach the client
    expect(res.replyText).not.toContain('1092048333');
    expect(res.replyText.toLowerCase()).not.toContain('mahmoud');
  });
});

describe('Leila only quotes what the site would publish', () => {
  it('does not link a row whose code fell back to its uuid', async () => {
    const deps = depsFor([
      {
        id: '9c1c8c97-a2a5-4217-9869-f1cfa270238c',
        // no code, no unit_code: sanitizePublicUnit falls back to the id
        compound: 'Mivida',
        deal_type: 'rent',
        property_type: 'apartment',
        price: 45000,
        area_sqm: 160,
        bedrooms: 3,
        status: 'available',
        images: [R2_PHOTO],
      },
    ]);
    const res = await handleLeilaLine2Message(
      { sessionId: 'line-2', clientPhone: '+201000000002', message: 'عايز شقة للإيجار في ميفيدا' },
      deps,
    );
    expect(res.replyText).not.toContain('/u/9c1c8c97');
    expect(res.replyText).toContain(R2_PHOTO);
  });
});
