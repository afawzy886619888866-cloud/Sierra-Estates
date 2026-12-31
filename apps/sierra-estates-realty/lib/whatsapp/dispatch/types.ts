/**
 * Shapes shared by the admin WhatsApp dispatcher.
 *
 * WHY: the dispatcher is the only path that sends a unit to a real client's
 * phone, so every value that decides WHO is written down and handed to the
 * confirm step explicitly — a preview, a job, and an outcome each carry the
 * line, the recipient and the unit code. Nothing is re-derived at send time.
 */

/** One listing as the dispatcher reads it from the CRM or a Sheet range. */
export interface DispatchUnit {
  unitCode: string;
  compound?: string | null;
  dealType?: string | null;
  propertyType?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  price?: number | null;
  currency?: string | null;
  status?: string | null;
  /** Photo URLs; only R2-hosted ones pass the photo gate. */
  photos?: string[] | null;
  /** Owner contact. Read only so it can be stripped — never rendered. */
  ownerPhone?: string | null;
  Owner_Phone?: string | null;
  owner_phone?: string | null;
  ownerName?: string | null;
  Owner_Name?: string | null;
  owner_name?: string | null;
  [key: string]: unknown;
}

export interface DispatchRecipient {
  /** Raw phone as given by the CRM, the Sheet or the admin. Normalized before use. */
  phone: string;
  /** Client name the admin addressed, when there is one. Never the owner's. */
  name?: string | null;
  /** The unit this recipient gets, for a batch that carries several units. */
  unitCode?: string | null;
}

export type DispatchOutcomeStatus = 'sent' | 'failed' | 'skipped';

export interface DispatchOutcome {
  jobId: string;
  unitCode: string;
  phone: string;
  status: DispatchOutcomeStatus;
  at: string;
  error?: string;
  messageId?: string;
}

export type DispatchJobStatus = 'previewed' | 'running' | 'stopped' | 'completed' | 'expired';

export interface DispatchJob {
  jobId: string;
  kind: 'single_unit' | 'campaign';
  line: string;
  createdAt: string;
  expiresAt: string;
  status: DispatchJobStatus;
  /** The exact text each recipient will receive, keyed by phone. */
  messages: Array<{ phone: string; text: string; unitCode: string }>;
  /** Recipients dropped before preview: duplicates, missing photos, opted out. */
  skipped: Array<{ phone: string; unitCode: string; reason: string }>;
  outcomes: DispatchOutcome[];
  requestedBy: string;
  /** Set once confirm has been called with a valid jobId. */
  confirmedAt?: string;
}

/** What a preview returns. It is the product: the admin reads this and nothing has been sent. */
export interface DispatchPreview {
  jobId: string;
  recipientCount: number;
  line: string;
  sampleMessage: string;
  estimatedDurationSec: number;
  expiresAt: string;
  skipped: Array<{ phone: string; unitCode: string; reason: string }>;
  photoCount: number;
}

export interface DispatchCampaignStatus {
  jobId: string;
  line: string;
  status: DispatchJobStatus;
  sent: number;
  failed: number;
  skipped: number;
  replied: number;
  pending: number;
  outcomes: DispatchOutcome[];
}

/** Injected sender: one WhatsApp text through the OpenWA gateway. */
export type DispatchSender = (
  line: string,
  phone: string,
  text: string,
) => Promise<{ ok: boolean; messageId?: string; error?: string }>;
