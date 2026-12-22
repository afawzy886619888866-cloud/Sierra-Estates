/**
 * The things the careers page shows only when they exist.
 *
 * Every consumer renders nothing at all when its value is empty: no empty
 * player, no broken poster, no placeholder box, no dead button.
 *
 * The values are no longer read from the environment directly — they live in
 * `SiteConfig` (lib/config.ts) so the owner can be handed one constant to set
 * the moment the recruitment film is ready:
 *
 *   SiteConfig.careersVideoUrl            the film
 *   SiteConfig.careersVideoPosterUrl      its poster frame (optional)
 *   SiteConfig.careersWhatsappGroupUrl    the candidates' group invite
 *
 * Each one still defaults to its old NEXT_PUBLIC_* env var, so a value already
 * set in the build environment keeps working and nothing breaks on deploy.
 */

import { SiteConfig } from '@/lib/config';

function readUrl(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export const CAREERS_VIDEO_URL: string | null = readUrl(SiteConfig.careersVideoUrl);

export const CAREERS_VIDEO_POSTER_URL: string | null = readUrl(SiteConfig.careersVideoPosterUrl);

export const CAREERS_WHATSAPP_GROUP_URL: string | null = readUrl(SiteConfig.careersWhatsappGroupUrl);

/**
 * The candidates' WhatsApp group, shown on the careers page ONLY after an
 * application is submitted successfully (the success card in
 * components/client/CareerApplicationForm.tsx). Hardcoded because the link is
 * the owner's own invite and NEXT_PUBLIC_CAREERS_WHATSAPP_GROUP_URL is not
 * wired into the build environment; SiteConfig.careersWhatsappGroupUrl, when
 * set, still drives the page-level group bars on its own.
 */
export const CAREERS_APPLICANT_GROUP_URL =
  'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i?s=sh&p=a&iam=2';

/**
 * The hiring WhatsApp line, in wa.me form, taken from SiteConfig so the number
 * is changed in one place. No literal here: RULES.md R2 keeps the business line
 * in the config and out of the code.
 */
export const CAREERS_WHATSAPP_NUMBER: string = (SiteConfig.contact.whatsapp ?? '').replace(/[^0-9]/g, '');
