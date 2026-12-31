import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  snakeCaseKey,
  camelCaseKey,
  toColumns,
  toRecord,
} from '../packages/db/lib/records';
import {
  resolveSupabaseUrl,
  resolveSupabaseAnonKey,
  resolveSupabaseServiceRoleKey,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
} from '../packages/db/lib/supabase';

describe('Supabase Record Layer & Credential Resolution Test Suite', () => {
  describe('Casing & Record Transformation', () => {
    it('converts camelCase strings to snake_case correctly', () => {
      expect(snakeCaseKey('createdAt')).toBe('created_at');
      expect(snakeCaseKey('ownerName')).toBe('owner_name');
      expect(snakeCaseKey('monthlyInstallment')).toBe('monthly_installment');
      expect(snakeCaseKey('already_snake_case')).toBe('already_snake_case');
    });

    it('converts snake_case strings to camelCase correctly', () => {
      expect(camelCaseKey('created_at')).toBe('createdAt');
      expect(camelCaseKey('owner_name')).toBe('ownerName');
      expect(camelCaseKey('monthly_installment')).toBe('monthlyInstallment');
      expect(camelCaseKey('alreadyCamelCase')).toBe('alreadyCamelCase');
    });

    it('transforms nested object keys toColumns (snake_case) including dates', () => {
      const input = {
        listingId: 'unit-101',
        compoundName: 'Mivida',
        pricingDetails: {
          originalPrice: 15_000_000,
          downPayment: 1_500_000,
        },
        tagsList: ['luxury', 'lake-view'],
      };

      const columns: Record<string, unknown> = toColumns(input);
      expect(columns.listing_id).toBe('unit-101');
      expect(columns.compound_name).toBe('Mivida');
      expect((columns.pricing_details as Record<string, unknown>).original_price).toBe(15_000_000);
      expect((columns.pricing_details as Record<string, unknown>).down_payment).toBe(1_500_000);
      expect(columns.tags_list).toEqual(['luxury', 'lake-view']);
    });

    it('transforms database columns toRecord (camelCase)', () => {
      const dbRecord = {
        ref_id: 'REF-778',
        area_sqm: 245,
        owner_details: {
          primary_phone: '+201001234567',
          verified_owner: true,
        },
      };

      const record: Record<string, unknown> = toRecord(dbRecord);
      expect(record.refId).toBe('REF-778');
      expect(record.areaSqm).toBe(245);
      expect((record.ownerDetails as Record<string, unknown>).primaryPhone).toBe('+201001234567');
      expect((record.ownerDetails as Record<string, unknown>).verifiedOwner).toBe(true);
    });
  });

  describe('Supabase Environment & Credential Resolution', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env = { ...originalEnv };
    });

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it('resolves Supabase URL from environment variables', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tyubilswpgmyjiaiyogh.supabase.co';
      delete process.env.SUPABASE_URL;
      expect(resolveSupabaseUrl()).toBe('https://tyubilswpgmyjiaiyogh.supabase.co');
    });

    it('falls back to placeholder URL in development if not provided', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_URL;
      delete process.env.POSTGRES_URL;

      expect(resolveSupabaseUrl()).toBe('https://placeholder.supabase.co');
    });

    it('refuses to fall back to placeholder in production and throws', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_URL;
      delete process.env.POSTGRES_URL;

      expect(() => resolveSupabaseUrl()).toThrow(/must be set in production/i);
    });

    it('resolves anon key from environment variables', () => {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'my-anon-key-123';
      expect(resolveSupabaseAnonKey()).toBe('my-anon-key-123');
    });

    it('refuses to fall back to placeholder anon key in production and throws', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      delete process.env.SUPABASE_ANON_KEY;

      expect(() => resolveSupabaseAnonKey()).toThrow(/must be set in production/i);
    });

    it('strictly requires SUPABASE_SERVICE_ROLE_KEY and never substitutes it', () => {
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'secret-role-key-999';
      expect(resolveSupabaseServiceRoleKey()).toBe('secret-role-key-999');

      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      delete process.env.SUPABASE_SERVICE_KEY;
      expect(() => resolveSupabaseServiceRoleKey()).toThrow(/SUPABASE_SERVICE_ROLE_KEY is required/i);
    });

    it('correctly detects if Supabase is configured', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tyubilswpgmyjiaiyogh.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      delete process.env.SUPABASE_SERVICE_KEY;

      expect(isSupabaseConfigured()).toBe(true);
      expect(isSupabaseAdminConfigured()).toBe(false);

      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role';
      expect(isSupabaseAdminConfigured()).toBe(true);
    });
  });
});
