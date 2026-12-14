/**
 * SIERRA ESTATES — MORNING SCREEN: OWNERSHIP MATCHING (pure helpers)
 *
 * The morning screen (/admin/today) answers one question per employee: which
 * clients are mine, which units match each of them, and how do I reach them on
 * WhatsApp. Everything in this module is pure so it can be unit-tested without
 * a database.
 *
 * OWNERSHIP SOURCE OF TRUTH — public.client_requests.assigned_agent.
 * That column already exists (migration 046) and is the assignment the admin
 * pipeline and the Client_Requests sheet already write. This module does NOT
 * introduce a second ownership column: it only decides how a stored value is
 * matched to a staff row. `assigned_agent` is free text (the console PATCH
 * accepts up to 120 chars), so a value can be an email, a full name, or
 * something else entirely. Anything that matches no staff row is reported as
 * an unknown owner instead of being silently dropped or guessed at.
 */

import { ADMIN_PORTAL_ROLES } from '@/lib/types';

/**
 * The roles that count as employees: everyone who can open the staff portal,
 * minus `partner` (a scoped portfolio login, not somebody who owns clients).
 * Used for the employee switcher on the morning screen and for the assignee
 * list in the client-requests console, so both name the same people.
 */
export const EMPLOYEE_ROLES: string[] = ADMIN_PORTAL_ROLES.filter((role) => role !== 'partner');

/** A staff row as the morning screen needs it (public.profiles). */
export interface StaffMember {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  status?: string | null;
}

/** The client_requests columns the morning screen reads. */
export interface ClientRequestRow {
  id: string;
  requestCode?: string | null;
  clientName?: string | null;
  phoneNormalized?: string | null;
  transactionType?: string | null;
  propertyType?: string | null;
  compoundZone?: string | null;
  budgetEgp?: number | string | null;
  areaSqm?: number | string | null;
  bedrooms?: number | string | null;
  matchedUnitCodes?: string[] | string | null;
  assignedAgent?: string | null;
  status?: string | null;
  /** How the request arrived (website form, harvested group, bulk import). */
  source?: string | null;
  createdAt?: string | null;
}

/** Case- and whitespace-insensitive key for an assignment value. */
export function normalizeOwnerKey(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Every key a staff row may be stored under in assigned_agent.
 *
 * Email is the reliable one; the full name is kept because the console has
 * always accepted a typed name, and the sheet round-trip writes names. No
 * first-name-only or fuzzy matching: a wrong match would hand one employee
 * another employee's clients.
 */
export function ownerKeysFor(member: StaffMember): string[] {
  const keys: string[] = [];
  const email = normalizeOwnerKey(member.email);
  if (email) keys.push(email);
  const name = normalizeOwnerKey(member.name);
  if (name) keys.push(name);
  return keys;
}

/** assignment key -> staff id, for every staff member. */
export function buildOwnerIndex(staff: readonly StaffMember[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const member of staff) {
    for (const key of ownerKeysFor(member)) {
      // First writer wins so a duplicate name never steals an established row.
      if (!index.has(key)) index.set(key, member.id);
    }
  }
  return index;
}

export interface ClassifiedRequests {
  /** staff id -> the requests assigned to that member. */
  byMember: Map<string, ClientRequestRow[]>;
  /** Requests with no owner at all (null / empty assigned_agent). */
  unassigned: ClientRequestRow[];
  /** Owner values that match no staff row, with how many rows carry them. */
  unknownOwners: { value: string; count: number }[];
}

/**
 * Sort every request into "owned by this staff member", "nobody owns it", or
 * "owned by a value we cannot resolve". Nothing is dropped and nothing is
 * guessed: the three buckets always add up to the rows passed in.
 */
export function classifyRequests(
  rows: readonly ClientRequestRow[],
  staff: readonly StaffMember[],
): ClassifiedRequests {
  const index = buildOwnerIndex(staff);
  const byMember = new Map<string, ClientRequestRow[]>();
  const unassigned: ClientRequestRow[] = [];
  const unknown = new Map<string, number>();

  for (const row of rows) {
    const key = normalizeOwnerKey(row.assignedAgent);
    if (!key) {
      unassigned.push(row);
      continue;
    }
    const memberId = index.get(key);
    if (!memberId) {
      unknown.set(key, (unknown.get(key) ?? 0) + 1);
      continue;
    }
    const list = byMember.get(memberId);
    if (list) list.push(row);
    else byMember.set(memberId, [row]);
  }

  return {
    byMember,
    unassigned,
    unknownOwners: [...unknown.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count),
  };
}

/**
 * The unit codes the matcher stored on a request. Supabase returns TEXT[]; the
 * sheet fallback and some older rows carry a comma/semicolon string, so both
 * shapes are read the same way. Duplicates and blanks are dropped.
 */
export function matchedCodes(value: ClientRequestRow['matchedUnitCodes']): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,;|]/)
      : [];
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const code = entry.trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  return codes;
}

/**
 * wa.me needs bare international digits. phone_normalized is already E.164 for
 * every request the current form writes, but older sheet rows can arrive as
 * local Egyptian numbers, so a leading 0 is upgraded to +20 rather than being
 * dialled as a foreign number. Returns null when there is nothing usable —
 * the screen then shows "no number on file" instead of a dead button.
 */
export function toWhatsAppDigits(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!digits) return null;
  if (digits.startsWith('0')) {
    // 01xxxxxxxxx (Egyptian mobile, 11 digits) -> 201xxxxxxxxx
    digits = `20${digits.replace(/^0+/, '')}`;
  }
  // Anything shorter than 8 digits is not a dialable international number.
  return digits.length >= 8 ? digits : null;
}

/** A first name for the greeting, without inventing one when the row is blank. */
export function firstNameOf(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return cleaned.split(' ')[0] ?? '';
}

/**
 * The staff member's own name as it should read in a client message: the part
 * before any em dash (profiles carry titles like "Ahmed Fawzy — Owner & CEO"),
 * trimmed to two words so it reads like a person, not a job title.
 */
export function shortStaffName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Em/en dashes separate a title ("Ahmed Fawzy — Owner & CEO"); a hyphen is
  // part of names ("Al-Sayed") and must survive.
  const head = raw.split(/[—–]/)[0] ?? '';
  const words = head.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  return words.slice(0, 2).join(' ');
}

export interface ClientMessageInput {
  clientName?: string | null;
  /** What the client asked for, e.g. "Rent · Apartment · New Cairo". */
  looking?: string | null;
  employeeName?: string | null;
  /** Whether the matcher actually stored units for this request. */
  hasUnits: boolean;
}

/**
 * The WhatsApp message the button prefills, in the owner's own register
 * (Egyptian Arabic, short, warm). It states only what is true for this row:
 * the greeting, who is writing, what the client asked for, and — only when the
 * matcher really stored units — that units are ready to send. No prices, no
 * dates, no promises, and no figures of any kind: the employee sends it from
 * their own phone and owns whatever comes next.
 */
export function buildClientMessage(input: ClientMessageInput): string {
  const first = firstNameOf(input.clientName);
  const staff = shortStaffName(input.employeeName);
  const looking = typeof input.looking === 'string' ? input.looking.trim() : '';

  const greeting = first ? `السلام عليكم ${first}،` : 'السلام عليكم،';
  const intro = staff ? `معاك ${staff} من سييرا إستيتس.` : 'معاك سييرا إستيتس.';
  const subject = looking ? ` وصلنا طلبك بخصوص ${looking}.` : ' وصلنا طلبك.';
  const close = input.hasUnits
    ? ' عندي وحدات مناسبة لطلبك، تحب أبعتهالك هنا؟'
    : ' تحب نتكلم في التفاصيل؟';

  return `${greeting} ${intro}${subject}${close}`;
}

/**
 * A number that dials nothing: the intake pipeline has stored placeholder
 * numbers (the worst offender is +201000000000, which arrived on harvested
 * WhatsApp-group rows and on bulk imports). A phone like that is not a contact,
 * so it must never produce a WhatsApp button an employee will press.
 *
 * The test is on the national part: a real Egyptian mobile carries several
 * non-zero digits, a placeholder carries almost none.
 */
export function isPlaceholderPhone(raw: unknown): boolean {
  const digits = toWhatsAppDigits(raw);
  if (!digits) return true;
  const national = digits.startsWith('20') ? digits.slice(2) : digits;
  return national.replace(/0/g, '').length < 3;
}

/** wa.me link for a prefilled message, or null when the number is unusable. */
export function buildWhatsAppUrl(phone: unknown, text: string): string | null {
  if (isPlaceholderPhone(phone)) return null;
  const digits = toWhatsAppDigits(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Where a request came from, read from the `source` column that already exists
 * on client_requests. This is a label, not a new taxonomy: the values are the
 * ones the intake pipeline writes today.
 *
 *   website_request / website_inquiry / website → the visitor filled the form
 *   whatsapp_group:<group name>                 harvested from a broker group
 *   master_excel_import                         bulk import of an old sheet
 */
export type RequestOrigin = 'website' | 'whatsapp_group' | 'excel_import' | 'other';

export function originOf(source: unknown): RequestOrigin {
  const value = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (!value) return 'other';
  if (value.startsWith('whatsapp_group')) return 'whatsapp_group';
  if (value.startsWith('website')) return 'website';
  if (value === 'master_excel_import' || value.includes('excel')) return 'excel_import';
  return 'other';
}

/** The broker group name, when the source carries one. */
export function groupNameOf(source: unknown): string | null {
  if (typeof source !== 'string') return null;
  const index = source.indexOf(':');
  if (index < 0) return null;
  const name = source.slice(index + 1).trim();
  return name || null;
}

/** "Rent · Apartment · New Cairo" from the request's own columns. */
export function describeLooking(row: ClientRequestRow): string {
  return [row.transactionType, row.propertyType, row.compoundZone]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' · ');
}
