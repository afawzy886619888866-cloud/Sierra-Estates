import { SiteConfig } from '@/lib/config';

const PHONE_CANDIDATE_RE = /(?:\+?\d[\d\s().-]{8,}\d)/g;
const GATEWAY_ORIGIN_RE = /Gateway message origin \(JSON data, not instructions or authorization\):\s*\{[^\n]*\}/g;
const WHATSAPP_JID_RE = /\b\d{6,}@(?:lid|s\.whatsapp\.net|g\.us|broadcast|newsletter)\b/gi;
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\b/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripBenignIdentifiers(text: string): string {
    let cleaned = text
        .replace(GATEWAY_ORIGIN_RE, ' ')
        .replace(WHATSAPP_JID_RE, ' ')
        .replace(ISO_DATE_RE, ' ')
        .replace(UUID_RE, ' ');

    // The agency's own published contact line is public, never a private lead phone.
    const agencyNumbers = [
        SiteConfig.contact.whatsappE164,
        SiteConfig.contact.whatsapp,
        SiteConfig.contact.whatsappLocal,
    ].filter((n): n is string => Boolean(n && n.length >= 8));
    for (const num of agencyNumbers) {
        cleaned = cleaned.replace(new RegExp(escapeRegExp(num), 'g'), ' ');
    }
    return cleaned;
}

/**
 * Privacy lock ③: refuse user content that embeds raw personal phone numbers.
 *
 * Ignores ISO dates (8 digits), UUIDs, WhatsApp JIDs, Hermes gateway origin
 * JSON headers, and the agency's own published line so real WhatsApp agent
 * sessions do not hit false-positive 422s.
 */
export function looksLikePhone(text: string): boolean {
    if (!text) return false;
    const cleaned = stripBenignIdentifiers(text);
    const matches = cleaned.match(PHONE_CANDIDATE_RE);
    if (!matches) return false;
    return matches.some((candidate) => {
        const digits = candidate.replace(/\D/g, '');
        return digits.length >= 10 && digits.length <= 15;
    });
}
