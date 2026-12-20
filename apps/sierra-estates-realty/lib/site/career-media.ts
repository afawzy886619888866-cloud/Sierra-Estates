/**
 * The two things the careers page shows only when they exist.
 *
 * Both default to null on purpose, and every consumer renders nothing at all
 * when its value is null: no empty player, no broken poster, no placeholder
 * box, no dead button. The page has to look finished without them.
 *
 * Where the values come from:
 *   CAREERS_VIDEO_URL        the approved recruitment cut, once it has been
 *                            uploaded somewhere the public site can stream it
 *                            from. The 14 Dec cut is not approved and its file
 *                            no longer exists, so this stays null until a new
 *                            cut is signed off.
 *   CAREERS_VIDEO_POSTER_URL an optional still from that cut. Ignored when
 *                            there is no video.
 *   CAREERS_WHATSAPP_GROUP_URL the invite link for the candidates' WhatsApp
 *                            group (the one that carries the training videos).
 *                            Ahmed has not sent it yet. Never substitute the
 *                            business number or a guessed invite link.
 *
 * Setting either one is a deploy-time action, not a code edit.
 */

function readUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export const CAREERS_VIDEO_URL: string | null = readUrl(process.env.NEXT_PUBLIC_CAREERS_VIDEO_URL);

export const CAREERS_VIDEO_POSTER_URL: string | null = readUrl(process.env.NEXT_PUBLIC_CAREERS_VIDEO_POSTER_URL);

export const CAREERS_WHATSAPP_GROUP_URL: string | null = readUrl(process.env.NEXT_PUBLIC_CAREERS_WHATSAPP_GROUP_URL);

/**
 * The candidates' WhatsApp group, shown on the careers page ONLY after an
 * application is submitted successfully (the success card in
 * components/client/CareerApplicationForm.tsx). Hardcoded because the link is
 * the owner's own invite and NEXT_PUBLIC_CAREERS_WHATSAPP_GROUP_URL above is
 * not wired into the build environment; that variable, when set, still drives
 * the page-level group bars on its own.
 */
export const CAREERS_APPLICANT_GROUP_URL =
  'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i?s=sh&p=a&iam=2';
