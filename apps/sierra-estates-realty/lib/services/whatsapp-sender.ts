/**
 * Who sent a WhatsApp message — one answer, in one place.
 *
 * The failure this exists to prevent (2026-12-20): every broker listing kept
 * the GROUP id in `sender_info` (`…@g.us`) and no sender at all, so 55 of the
 * 56 units ingested in the week to 20 Dec had no `owner_phone` and 56 had no
 * `owner_name`, and the daily report could not name the source of a single
 * unit. The sender was in the webhook payload the whole time; nothing read it.
 *
 * Rules this module holds:
 *  - A group JID (`…@g.us`) is a conversation, never a person. It comes back as
 *    `groupJid` and is never accepted as a phone number.
 *  - A phone is normalised to E.164 at the door, so every later reader sees one
 *    spelling (`+201012345678`) and never a JID, a spaced number or a local
 *    `01…` form.
 *  - A name is only what the payload states. A JID never becomes a name, and
 *    nothing is invented when the payload carries no name.
 *
 * Supported payload shapes: WhatsApp Cloud API (`entry[0].changes[0].value`),
 * whatsapp-web.js (what the WhatsApp Station sends: `author`/`participant` plus
 * `notifyName`), and the flat `senderPhone` / `senderName` form the automations
 * and n8n bridges post.
 */

export interface WhatsAppSender {
    /** E.164, e.g. `+201012345678`. Null when the payload carries no sender number. */
    phone: string | null;
    /** Push name / profile name the payload states. Null when it states none. */
    name: string | null;
    /** The group the message was posted in (`…@g.us`), when it was a group. */
    groupJid: string | null;
    /** Provider message id — the durable handle on the raw message. */
    messageId: string | null;
}

/** `1234…@c.us` and `1234…@s.whatsapp.net` name a person; `…@g.us` names a group. */
const USER_JID = /^([0-9]+)@(c\.us|s\.whatsapp\.net)$/i;
const GROUP_JID = /@g\.us$/i;

const EGYPT_COUNTRY_CODE = '20';
/** Egyptian mobile prefixes, national form: 010, 011, 012, 015. */
const EGYPT_MOBILE = /^1[0125][0-9]{8}$/;

function isRecord(value: unknown): value is Record<string, any> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** The digits of a person JID, or null for a group JID / anything unparseable. */
function personJidDigits(value: string): string | null {
    const match = USER_JID.exec(value.trim());
    return match ? match[1] : null;
}

/**
 * Normalise any phone spelling the payload might carry to E.164.
 *
 * Accepts `01012345678`, `1012345678`, `201012345678`, `+20 101 234 5678`,
 * `00201012345678`, `201012345678@c.us`. Rejects group JIDs, empty values and
 * digit runs too short or too long to be a phone.
 */
export function normalizeWhatsAppPhone(raw: unknown): string | null {
    let value: string;
    if (typeof raw === 'number' && Number.isFinite(raw)) value = String(raw);
    else if (typeof raw === 'string') value = raw.trim();
    else return null;
    if (!value) return null;

    // A JID carries the number before the '@'. A group JID carries none.
    if (value.includes('@')) {
        const digits = personJidDigits(value);
        if (!digits) return null;
        value = digits;
    }

    const hadPlus = value.startsWith('+');
    const hadZeroZero = value.startsWith('00');
    let digits = value.replace(/[^0-9]/g, '');
    if (!digits) return null;
    if (hadZeroZero) digits = digits.replace(/^00/, '');

    // Egyptian local forms: 01012345678 (11 digits) and the bare 1012345678.
    if (!hadPlus && digits.startsWith('0') && digits.length === 11) {
        digits = EGYPT_COUNTRY_CODE + digits.slice(1);
    } else if (!hadPlus && EGYPT_MOBILE.test(digits)) {
        digits = EGYPT_COUNTRY_CODE + digits;
    }

    // E.164 allows 8–15 digits; anything outside that is not a phone.
    if (digits.length < 8 || digits.length > 15) return null;
    return `+${digits}`;
}

/** First non-empty string among `candidates`, cleaned, or null. */
function firstText(candidates: unknown[]): string | null {
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const text = candidate.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        // A JID or a bare number is not a name.
        if (text.includes('@')) continue;
        if (/^[+0-9][0-9\s\-()]*$/.test(text)) continue;
        return text.slice(0, 80);
    }
    return null;
}

/** The `value` object of a WhatsApp Cloud API delivery, when the payload is one. */
function cloudApiValue(body: Record<string, any>): Record<string, any> | null {
    const value = body.entry?.[0]?.changes?.[0]?.value;
    return isRecord(value) ? value : null;
}

/**
 * Read the sender out of whatever the webhook delivered.
 *
 * Never throws: a payload it cannot read yields all-null fields, and the caller
 * records that it does not know who sent the message instead of inventing one.
 */
export function extractWhatsAppSender(payload: unknown): WhatsAppSender {
    const body = isRecord(payload) ? payload : {};
    const cloud = cloudApiValue(body);
    const cloudMessage = isRecord(cloud?.messages?.[0]) ? cloud!.messages[0] : null;
    const cloudContact = isRecord(cloud?.contacts?.[0]) ? cloud!.contacts[0] : null;
    const data = isRecord(body.data) ? body.data : {};

    const phone = normalizeWhatsAppPhone(
        cloudMessage?.from ??
        body.senderPhone ??
        body.sender_phone ??
        body.fromPhone ??
        body.author ??
        body.participant ??
        body.sender ??
        body.from ??
        body.From ??
        data.senderPhone ??
        data.sender ??
        data.from ??
        cloudContact?.wa_id ??
        null,
    );

    const name = firstText([
        body.senderName,
        body.sender_name,
        body.profileName,
        body.name,
        cloudContact?.profile?.name,
        body.notifyName,
        body.pushname,
        isRecord(body._data) ? body._data.notifyName : null,
        isRecord(body._data) ? body._data.pushname : null,
        data.senderName,
        data.name,
    ]);

    const groupCandidate = [
        body.groupId,
        body.chatId,
        body.from,
        body.To,
        data.chatId,
        data.groupId,
        cloud?.metadata?.chat_id,
    ].find((value) => typeof value === 'string' && GROUP_JID.test(value));

    const rawMessageId = cloudMessage?.id ?? body.messageId ?? body.message_id ?? body.id;
    const messageId =
        typeof rawMessageId === 'string'
            ? rawMessageId
            : isRecord(rawMessageId) && typeof rawMessageId._serialized === 'string'
              ? rawMessageId._serialized
              : null;

    return {
        phone,
        name,
        groupJid: typeof groupCandidate === 'string' ? groupCandidate : null,
        messageId,
    };
}

/**
 * What `broker_listings.sender_info` carries: a person, spelled once.
 * Falls back to the group when the payload names no person — and says so
 * rather than pretending the group id is a sender.
 */
export function senderDisplay(sender: WhatsAppSender): string {
    if (sender.name && sender.phone) return `${sender.name} · ${sender.phone}`;
    if (sender.phone) return sender.phone;
    if (sender.name) return sender.name;
    if (sender.groupJid) return `unknown sender in ${sender.groupJid}`;
    return 'unknown sender';
}
