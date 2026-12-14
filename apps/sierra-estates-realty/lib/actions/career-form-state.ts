/**
 * Careers form state — plain module, deliberately NOT a server action file.
 *
 * A `'use server'` module may only export async functions. Exporting the
 * initial state object from lib/actions/career-application.ts made Next.js
 * throw "A 'use server' file can only export async functions, found object."
 * on every submission, so the form returned 500 and nothing was saved.
 */

export interface CareerFormState {
  status: 'idle' | 'success' | 'error';
  message: string;
  fieldErrors?: Record<string, string>;
  appId?: string;
  delivery?: { sheet: boolean; telegram: boolean; statusRecorded: boolean };
}

export const initialCareerFormState: CareerFormState = { status: 'idle', message: '' };
