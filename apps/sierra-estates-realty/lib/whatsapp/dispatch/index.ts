/**
 * Admin WhatsApp dispatcher — public surface.
 *
 * Three intents: one unit to one client, a CRM/Sheet campaign filtered by month
 * and status, and campaign status with an immediate STOP. Guardrails live in
 * their own modules: line-guard (line-2 is never a dispatch line),
 * privacy-firewall (no owner contact, official footer always), photo-gate (R2
 * photos only), service (preview then confirm, pacing, daily cap, stop).
 */

export * from '@/lib/whatsapp/dispatch/types';
export * from '@/lib/whatsapp/dispatch/line-guard';
export * from '@/lib/whatsapp/dispatch/privacy-firewall';
export * from '@/lib/whatsapp/dispatch/photo-gate';
export * from '@/lib/whatsapp/dispatch/job-store';
export * from '@/lib/whatsapp/dispatch/authorize';
export * from '@/lib/whatsapp/dispatch/sources';
export * from '@/lib/whatsapp/dispatch/service';
