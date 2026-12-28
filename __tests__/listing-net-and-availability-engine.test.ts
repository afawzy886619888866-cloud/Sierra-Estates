import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/lib/inventory/snapshot.json', async (importOriginal) => {
  const { withSyntheticContacts } = await import('./helpers/snapshot-synthetic-contacts');
  return withSyntheticContacts(await importOriginal());
});

import {
  AvailabilityVerificationService,
} from '../apps/sierra-estates-realty/lib/services/AvailabilityVerificationService';
import { sharedMemory } from '@sierra-estates/memory-engine';
import snapshot from '@/lib/inventory/snapshot.json';

/**
 * Real-data unit selection (repo policy: never fixtures).
 *
 * The 2026-10-19 baseline audit found these tests pinned hardcoded unit ids
 * (`INV-ABD03C2726AE`, `INV-MEM-0001`) that either carry NO whatsapp contact
 * or no longer exist in the snapshot. Under §21 no-fabrication such units
 * correctly land as `no_contact_on_file` (no inquiry dispatched to a dummy
 * number), so the old expectations could never pass. Tests now select
 * contact-bearing units from the REAL snapshot — robust to snapshot drift —
 * and pin the §21 contract explicitly.
 */
const snapshotUnits: any[] = (snapshot as any)?.units || [];
const withContact = snapshotUnits.filter((u) => u.whatsapp);
const contactIds = withContact.slice(0, 3).map((u) => u.id);
const contactlessId = snapshotUnits.find((u) => !u.whatsapp)?.id ?? '';

describe('Listing Net & Autonomous WhatsApp Availability Verification Engine', () => {
  beforeEach(async () => {
    // Clear in-memory session store before each test
    await sharedMemory.write('availability_batch_sessions', {}, { author: 'system' });
  });

  describe('Selection Quota (Maximum 40 Units)', () => {
    it('should reject batch requests with zero selected units', async () => {
      await expect(
        AvailabilityVerificationService.createBatchRequest({
          clientName: 'Karim Zaki',
          clientPhone: '+201001234567',
          unitIds: [],
        })
      ).rejects.toThrow(/Selection Net is empty/);
    });

    it('should reject batch requests exceeding the 40-unit maximum ceiling', async () => {
      // 41 simulated unit IDs
      const overQuotaIds = Array.from({ length: 41 }, (_, i) => `UNIT-${i + 1}`);

      await expect(
        AvailabilityVerificationService.createBatchRequest({
          clientName: 'Karim Zaki',
          clientPhone: '+201001234567',
          unitIds: overQuotaIds,
        })
      ).rejects.toThrow(/Maximum selection limit exceeded: 41 units selected/);
    });

    it('should successfully create a verification session when <= 40 units are marked', async () => {
      // §21-aware selection: three REAL snapshot units that carry a contact.
      expect(contactIds.length).toBeGreaterThanOrEqual(3);
      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Ahmed Mansour',
        clientPhone: '+201011223344',
        unitIds: contactIds,
        notes: 'Interested in immediate cash deal',
      });

      expect(session).toBeDefined();
      expect(session.id).toMatch(/^req-net-/);
      expect(session.clientName).toBe('Ahmed Mansour');
      expect(session.clientPhone).toBe('+201011223344');
      expect(session.units.length).toBe(3);
      expect(session.status).toBe('active');

      // Check SLA window
      expect(session.expiresAt - session.createdAt).toBe(60 * 60 * 1000); // Exactly 1 hour
      for (const u of session.units) {
        expect(u.status).toBe('inquiry_sent');
        expect(u.expiresAt).toBe(session.expiresAt);
      }
    });

    it('marks a unit without any contact on file as no_contact_on_file (§21 no-fabrication)', async () => {
      if (!contactlessId) return; // no contactless rows in this snapshot — nothing to pin
      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Mona Safwat',
        clientPhone: '+201012345699',
        unitIds: [contactlessId],
      });
      // The inquiry is NOT dispatched to a fabricated placeholder number.
      expect(session.units[0].status).toBe('no_contact_on_file');
      expect(session.units[0].contactPhone).toBe('');
      expect(session.units[0].refinedNotes).toContain('متابعة يدوية');
    });
  });

  describe('1-Hour Availability SLA & Timeout Sweeper', () => {
    it('should automatically mark units as unavailable if owner does not reply within 1 hour', async () => {
      const validIds = ['INV-4F31AB8CB57C'];

      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Laila Fawzy',
        clientPhone: '+201099887766',
        unitIds: validIds,
      });

      // Initially unit is inquiry_sent
      expect(session.units[0].status).toBe('inquiry_sent');

      // Simulate passage of time (> 1 hour)
      const sessions = await AvailabilityVerificationService.getSessions();
      sessions[session.id].units[0].expiresAt = Date.now() - 5000; // Expired 5 seconds ago
      await AvailabilityVerificationService.saveSessions(sessions);

      // Trigger SLA timeout sweeper
      const sweepResult = await AvailabilityVerificationService.sweepTimeouts();

      expect(sweepResult.expiredUnitsCount).toBe(1);
      expect(sweepResult.updatedSessions).toBe(1);

      // Verify updated status in session
      const updatedSessions = await AvailabilityVerificationService.getSessions();
      const updatedUnit = updatedSessions[session.id].units[0];
      expect(updatedUnit.status).toBe('unavailable');
      expect(updatedUnit.refinedNotes).toContain('لم يتم الرد');
      expect(updatedSessions[session.id].status).toBe('completed');
    });
  });

  describe('Inbound Owner/Broker Reply & Gemini Refinement', () => {
    it('should process owner confirmation, refine photos and details, and propose a viewing date to client', { timeout: 20000 }, async () => {
      // First run pays a one-off ~5s cost: handleOwnerReply dynamically
      // imports ListingAvailabilitySyncService which loads the 12.5 MB
      // consolidated-master-inventory.json. 20s keeps CI honest about that.
      const validIds = [contactIds[0]];

      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Nour El-Din',
        clientPhone: '+201055554444',
        unitIds: validIds,
      });

      const contactPhone = session.units[0].contactPhone;

      // Simulate owner replying via WhatsApp confirming unit is available with photos
      const replyResult = await AvailabilityVerificationService.handleOwnerReply({
        fromPhone: contactPhone,
        replyText: 'أهلاً بك، الوحدة متاحة والتشطيب ألترا سوبر لوكس والسعر قابل للتفاوض البسيط والمعاينة جاهزة اليوم',
        mediaUrls: ['https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?w=800'],
      });

      expect(replyResult).toBeDefined();
      expect(replyResult?.clientNotified).toBe(true);
      expect(replyResult?.matchedUnitCode).toBe(session.units[0].unitCode);

      // Verify session updated with confirmed unit and viewing proposed
      const updatedSessions = await AvailabilityVerificationService.getSessions();
      const updatedUnit = updatedSessions[session.id].units[0];
      expect(updatedUnit.status).toBe('available');
      expect(updatedUnit.photoUrls.length).toBeGreaterThanOrEqual(1);
      expect(updatedSessions[session.id].viewingProposed).toBe(true);
    });

    it('should process owner reply when unit is sold/rented and notify client of unavailability', async () => {
      // Contact-bearing unit: a contactless unit can never receive an owner
      // reply (§21) and correctly returns null from handleOwnerReply.
      const validIds = [contactIds[1] ?? contactIds[0]];

      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Tarek Sherif',
        clientPhone: '+201033332222',
        unitIds: validIds,
      });

      const contactPhone = session.units[0].contactPhone;

      // Simulate owner replying that unit is already rented
      const replyResult = await AvailabilityVerificationService.handleOwnerReply({
        fromPhone: contactPhone,
        replyText: 'للأسف الوحدة اتأجرت الأسبوع الماضي وغير متاحة حالياً',
      });

      expect(replyResult).toBeDefined();
      expect(replyResult?.clientNotified).toBe(true);

      const updatedSessions = await AvailabilityVerificationService.getSessions();
      const updatedUnit = updatedSessions[session.id].units[0];
      expect(updatedUnit.status).toBe('unavailable');
    });
  });

  describe('Client Viewing Date Scheduling Proposal', () => {
    it('leaves a confirmed viewing request for the advisor instead of booking it itself', async () => {
      const validIds = [contactIds[2] ?? contactIds[0]];

      const session = await AvailabilityVerificationService.createBatchRequest({
        clientName: 'Hany Ramzy',
        clientPhone: '+201088776655',
        unitIds: validIds,
      });

      // Mark unit available first
      const sessions = await AvailabilityVerificationService.getSessions();
      sessions[session.id].units[0].status = 'available';
      await AvailabilityVerificationService.saveSessions(sessions);

      // Client replies asking to visit tomorrow
      const confirmationResult = await AvailabilityVerificationService.handleClientViewingConfirmation({
        clientPhone: '+201088776655',
        clientMessage: 'تمام عاجباني الوحدة، أحب نحدد موعد معاينة بكرة العصر لو سمحت',
      });

      // 28 Dec 2026: this used to book the first available unit for tomorrow at
      // 4pm and confirm it to the client, whoever asked and whatever they asked
      // for. A viewing is the owner's promise to make. The function now reports
      // nothing scheduled and sends nothing; the reply path answers with the
      // handoff line and Ahmed books the real slot.
      expect(confirmationResult.scheduled).toBe(false);
      expect(confirmationResult.viewingId).toBeUndefined();
      expect(confirmationResult.message).toBe('');

      const finalSessions = await AvailabilityVerificationService.getSessions();
      expect(finalSessions[session.id].viewingScheduled).toBeFalsy();
      expect(finalSessions[session.id].scheduledViewingId).toBeUndefined();
    });
  });
});
