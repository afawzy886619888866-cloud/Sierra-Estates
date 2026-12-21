/**
 * Reference codes derived from the data they name (2026-12-20).
 *
 * The failure this replaces: four places minted a reference from
 * `Math.random()`, so the same visitor, the same request and the same unit got
 * a different code on every render — a pass card that changed while the person
 * was reading it, and a "technical id" that named nothing twice.
 *
 * A code here is a function of the facts it identifies: the same input always
 * produces the same code, on any machine, in any render. No clock, no
 * randomness. It is a *label*, not a security token: uniqueness across
 * different inputs comes from the database's own unique constraints
 * (`listings.reference_code`, `client_requests.request_code`), which remain the
 * final guard.
 *
 * Pure and dependency-free, so a client component and a server service can
 * both use it.
 */
import { normalizeEgyptianPhone, toAsciiDigits } from './utils/phone';

/** FNV-1a, 32-bit. Small, fast, and stable across platforms. */
function fnv1a(input: string, seed: number): number {
    let hash = seed >>> 0;
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
}

/** Two independent 32-bit passes, base36, upper case: 10 characters of code. */
function digest(key: string): string {
    const first = fnv1a(key, 0x811c9dc5).toString(36).toUpperCase().padStart(7, '0');
    const second = fnv1a(key, 0x9e3779b9).toString(36).toUpperCase().padStart(7, '0');
    return `${first}${second}`;
}

function normalizePart(part: string | number | null | undefined): string {
    if (part === null || part === undefined) return '';
    return String(part).trim();
}

/**
 * A short code derived from `parts`. Order matters: `['a','b']` and `['b','a']`
 * are different codes. Missing parts are empty, never a placeholder.
 */
export function contentCode(parts: Array<string | number | null | undefined>, length = 6): string {
    const key = parts.map(normalizePart).join('|');
    const body = digest(key);
    return length >= body.length ? body : body.slice(0, length);
}

/**
 * One canonical spelling per number.
 *
 * The failure this replaces: two spellings of the same mobile (`01012345678`
 * and `+20 101 234 5678`) produced two different pass codes, so one guest
 * holding one number could mint two passes. Egyptian numbers go through the
 * same normalizer every intake surface uses (`+20XXXXXXXXXX`); anything else
 * falls back to its digits, which is still independent of spacing and dashes.
 */
function canonicalPhone(raw: string): string {
    return normalizeEgyptianPhone(raw) ?? toAsciiDigits(normalizePart(raw)).replace(/[^0-9]/g, '');
}

export interface PassCodeInput {
    campaign: string;
    /** The visitor's own number, in any spelling — it is part of their identity. */
    phone: string;
    compounds?: string[];
    mode?: string;
    beds?: string;
    /** The budget band's key, not its label. */
    band?: string;
    /** The unit the visitor was looking at, when the form sits on a listing. */
    unitRef?: string;
}

/**
 * The VIP pass a visitor is shown after submitting the filter form.
 *
 * Derived from that visitor's own submission, so a re-render shows the same
 * card and a second identical submission gets the same pass. `SE-VIP25-` is the
 * campaign's shape and stays as it was.
 */
export function passCode(input: PassCodeInput): string {
    return `SE-VIP25-${contentCode(
        [
            input.campaign,
            canonicalPhone(input.phone),
            (input.compounds ?? []).map((compound) => compound.trim().toLowerCase()).sort().join(','),
            input.mode,
            input.beds,
            input.band,
            input.unitRef,
        ],
        6,
    )}`;
}

/**
 * `REQ-YYYYMMDD-XXXX` for a request row.
 *
 * The date is the UTC day, matching the format the database trigger mints
 * (migration 046), and the suffix comes from who asked and what they asked for.
 */
export function requestCode(at: Date, parts: Array<string | number | null | undefined>): string {
    const day = at.toISOString().slice(0, 10).replace(/-/g, '');
    return `REQ-${day}-${contentCode(['req', day, ...parts], 4)}`;
}
