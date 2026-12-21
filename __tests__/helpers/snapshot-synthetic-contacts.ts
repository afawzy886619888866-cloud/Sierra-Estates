/**
 * Test helper: after the owner-phone scrub (PR #155) the committed snapshot
 * carries no owner phones. Tests that need contact-bearing units get
 * SYNTHETIC numbers (obviously fake, 0100000xxxx) layered over the real
 * snapshot structure. No real owner number is ever needed in a test.
 */
export const PINNED_TEST_UNIT_IDS = ['INV-4F31AB8CB57C','INV-ABD03C2726AE','INV-MEM-0001'];

export function withSyntheticContacts(mod: any, _count = 0): any {
  const snap = mod?.default ?? mod;
  const units: any[] = Array.isArray(snap) ? snap : snap?.units || [];
  const patched = units.map((u, i) =>
    i % 4 === 0 || PINNED_TEST_UNIT_IDS.includes(u.id) || PINNED_TEST_UNIT_IDS.includes(u.code)
      ? {
          ...u,
          contactName: 'Test Owner',
          contactPhone: `0100000${String(1000 + i)}`,
          whatsapp: `20100000${String(1000 + i)}`,
        }
      : u,
  );
  // A fixture stands in for a CURRENT snapshot. The route refuses to export a
  // snapshot past its useful age (2026-12-21), and the committed file is old on
  // purpose — that is the staleness guard doing its job, not something a
  // privacy test should trip over.
  const out = Array.isArray(snap)
    ? patched
    : { ...snap, generatedAt: new Date().toISOString(), units: patched };
  return { ...mod, default: out };
}
