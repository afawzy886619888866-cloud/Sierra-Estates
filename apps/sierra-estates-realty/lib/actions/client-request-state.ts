import type { MatchedUnitSummary } from '@/lib/services/ClientRequestPipeline';

/**
 * Client-request form state — plain module, deliberately NOT a server action
 * file. A `'use server'` module may only export async functions, so exporting
 * this object from lib/actions/client-request.ts broke the action bundle.
 */

export interface ClientRequestFormState {
  status: 'idle' | 'success' | 'error';
  message: string;
  fieldErrors?: Record<string, string>;
  requestCode?: string;
  matchedUnits?: MatchedUnitSummary[];
}

export const initialClientRequestState: ClientRequestFormState = { status: 'idle', message: '' };
