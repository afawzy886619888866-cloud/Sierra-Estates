/**
 * SIERRA ESTATES — GLOBAL CONFIGURATION
 * Centralized source of truth for contact info, social links, and site metadata.
 * Part of the "Cleanup & Unify" initiative.
 */

/**
 * The business WhatsApp line, in wa.me form.
 *
 * Declared once, here, because RULES.md R2 allows a phone literal only as the
 * business's own declared line — and a screen or a helper that needs the number
 * takes it from SiteConfig instead of carrying a copy. This is a config
 * default, not a fallback for a missing record.
 */
const BUSINESS_WHATSAPP = "201133892192";

/**
 * The same line in the three other shapes the site needs, all derived from the
 * one constant above so a change of number is still a one-line edit:
 *
 *   local    the Egyptian local form a person dials        01133892192
 *   e164     the international form a tel: link carries    +201133892192
 *   display  the spaced form printed on a page             +20 113 389 2192
 */
const BUSINESS_WHATSAPP_LOCAL = `0${BUSINESS_WHATSAPP.slice(2)}`;
const BUSINESS_WHATSAPP_E164 = `+${BUSINESS_WHATSAPP}`;
const BUSINESS_WHATSAPP_DISPLAY = `+${BUSINESS_WHATSAPP.slice(0, 2)} ${BUSINESS_WHATSAPP_LOCAL.slice(1, 4)} ${BUSINESS_WHATSAPP_LOCAL.slice(4, 7)} ${BUSINESS_WHATSAPP_LOCAL.slice(7)}`;

/**
 * The site's own address, in one place.
 *
 * Added 2026-12-31 because nothing carried it: two services each defaulted to the
 * same literal, and an outbound message that needs a /u/<code> link had no single
 * value to read. `NEXT_PUBLIC_SITE_URL` wins when it is set; the default is the
 * production address, not a placeholder. Read it as `SiteConfig.siteUrl`.
 */
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');

export const SiteConfig = {
  siteUrl: SITE_URL,
  branding: {
    // PHASE 1: the active display brand is exactly "Sierra Estates" (was the
    // blended "Sierra Blu Realty / Sierra Estates"). The legally registered  // brand-ok: describes the rename itself
    // entity name stays truthful and separate below — do not alter it
    // without authoritative evidence.
    name: "Sierra Estates",
    legalName: "Sierra Blu Realty & Sierra Estates Real Estate Investment",  // brand-ok: the legally registered entity name; changing it needs authoritative evidence
    tagline: "BEST DECISIONS, AI-DRIVEN.",
    foundedIn: "2026",
    palette: {
      navy: "#0B192C",
      gold: "#C49A45",
      ivory: "#F7F8F9",
      sierraBlue: "#00AEFF",
      light: {
        canvas: "#F7F8F9",
        surface: "#FFFFFF",
        primary: "#004274",
        accent: "#00AEFF",
        gold: "#C49A45",
      },
      dark: {
        canvas: "#0B192C",
        surface: "#13243A",
        primary: "#1E4E79",
        accent: "#38BDF8",
        gold: "#D4AF5A",
      },
    },
    social: {
      facebook: "https://www.facebook.com/profile.php?id=61566075699031",
      whatsappChannel: "https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41",
      whatsappGroup: "https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i",
    },
    fonts: {
      headings: "Playfair Display, serif",
      arabic: "Cairo, sans-serif",
      metrics: "Inter, sans-serif",
    },
  },
  leadership: [
    {
      name: "Ahmed Fawzy",
      role: "Chief Executive Officer & Sales Manager",
      rbac: "Super Admin",
      duties: "Executive Leadership, Foreign Buyer Sales & Deal Closing",
    },
    {
      name: "Farida",
      role: "Sales Team Leader & HR Manager",
      rbac: "Operational Admin",
      duties: "Operations Management, Team Leadership & Direct Closing",
    },
  ],
  executive: {
    name: process.env.EXEC_NAME ?? "",
    role: process.env.EXEC_ROLE ?? "Chief Executive Officer & Sales Manager",
    phone: process.env.EXEC_PHONE ?? "",
    email: process.env.EXEC_EMAIL ?? "",
    telegramBot: process.env.EXEC_TELEGRAM_BOT_URL ?? "",
  },
  contact: {
    whatsapp: process.env.CONTACT_WHATSAPP || BUSINESS_WHATSAPP,
    whatsappLocal: BUSINESS_WHATSAPP_LOCAL,
    whatsappE164: BUSINESS_WHATSAPP_E164,
    whatsappDisplay: BUSINESS_WHATSAPP_DISPLAY,
    mainOffice: process.env.CONTACT_MAIN_OFFICE ?? "Cairo, Egypt",
  },
  links: {
    portal: "/",
    landing: "/landing",
  },

  /**
   * CAREERS (/careers and /ar/careers).
   *
   * Every value the page needs to be swapped without a code edit lives here.
   * The env vars stay as the defaults so a value already set in production
   * keeps working exactly as it did.
   *
   *   careersVideoUrl            the recruitment film, once it is streamed from
   *                              a public URL. Empty renders a labelled
   *                              placeholder instead of a dead player.
   *   careersVideoPosterUrl      the poster frame for that film (optional).
   *   careersWhatsappGroupUrl    the candidates' WhatsApp group invite.
   *   careersCumulativeUnits3y   units reached, tracked and analysed across the
   *                              market in the last three years, whatever their
   *                              availability today. Printed as 30,000+.
   */
  // 2026-12-22: the film is in the repo, so the page has it with no environment
  // change. The env var still wins if one is ever set.
  careersVideoUrl: process.env.NEXT_PUBLIC_CAREERS_VIDEO_URL ?? "/video/sierra-recruitment-ar.mp4",
  careersVideoPosterUrl:
    process.env.NEXT_PUBLIC_CAREERS_VIDEO_POSTER_URL ?? "/video/sierra-recruitment-poster.jpg",
  careersWhatsappGroupUrl: process.env.NEXT_PUBLIC_CAREERS_WHATSAPP_GROUP_URL ?? "",
  // TODO: confirm exact 3-year cumulative total
  careersCumulativeUnits3y: 30000,
};

/**
 * OS V4.0 Intelligence Thresholds
 * Used by Matching and Ranking engines.
 */
export const SierraEstatesOS = {
  version: "4.0.0",
  thresholds: {
    matchingScore: 0.75,       // Minimum score to suggest a match
    highIntensityLead: 0.85,  // Threshold for hot leads
    priceDeviation: 0.15,     // Alert if price differs by >15% from project avg
  },
  stages: [
    "acquisition", "parsing", "branding", "distribution", 
    "intelligence", "matching", "sales", "viewing", 
    "closing", "feedback"
  ],
  enabledEngines: {
    geminiNLP: true,
    matchingNeuralNet: true,
    marketingAutomation: true,
    orchestrationLedger: true
  }
};

/**
 * Feature Flags — Gated Rollouts
 */
export const FEATURE_FLAGS = {
  /**
   * Down-payment reservation flow (04 §B3).
   * GATED: Default false. Requires legal review completion
   * per docs/RESERVATION_FLOW_LEGAL_CHECKLIST.md before turning on.
   */
  ENABLE_UNIT_RESERVATIONS: process.env.ENABLE_UNIT_RESERVATIONS === 'true',
};


/**
 * A wa.me link for the business line, with an optional prefilled message.
 *
 * Screens build the link here instead of carrying the number, so the digits
 * live in exactly one place (R2) and a change of number reaches every link.
 */
export function whatsappLink(text?: string): string {
  const digits = SiteConfig.contact.whatsapp.replace(/\D/g, "");
  return text ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/${digits}`;
}
