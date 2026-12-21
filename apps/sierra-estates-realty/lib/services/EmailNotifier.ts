/**
 * SIERRA ESTATES — CLIENT REQUEST EMAIL NOTIFIER
 *
 * The owner asked for an email on every new client request (a website
 * /request or /inquiries submit, or a staff-entered request). Telegram
 * already covers the sales lane; this is the email lane.
 *
 * Transports, in the order they are tried — the first configured one that
 * accepts the message wins, and the result says which one fired:
 *
 *   1. Cloudflare Email Service `send_email` binding (wrangler.jsonc `EMAIL`).
 *      Free, no API key: the binding is injected by the platform. A domain
 *      with only Email Routing configured can send to the account's VERIFIED
 *      destination addresses, and those sends do not count against the daily
 *      quota (developers.cloudflare.com/email-service/platform/limits).
 *   2. Resend REST API (RESEND_API_KEY) — free tier, needs a verified domain.
 *   3. Google Apps Script MailApp relay (SHEETS_WEBAPP_URL) — the same relay
 *      lib/services/email-alert-service.ts already uses for listing alerts.
 *
 * Honest side effects (AGENTS.md): a missing transport returns
 * `ok:false` with the reason, never a silent success.
 */

import 'server-only';
import { logger } from '@/lib/logger';

export interface ClientRequestEmailInput {
  requestCode: string;
  clientName: string;
  phone: string;
  email?: string | null;
  transactionType: string;
  propertyType?: string | null;
  compoundZone?: string | null;
  budgetEgp?: number | null;
  areaSqm?: number | null;
  bedrooms?: number | null;
  promoApplied?: string | null;
  notes?: string | null;
  matchedUnitCodes?: string[];
  source?: string | null;
}

export type EmailTransport = 'cloudflare_email' | 'resend' | 'apps_script';

export interface EmailSendResult {
  ok: boolean;
  transport?: EmailTransport;
  to?: string;
  messageId?: string;
  error?: string;
}

export interface BuiltEmail {
  subject: string;
  html: string;
  text: string;
}

const DEFAULT_FROM = 'Sierra Estates Alerts <alerts@sierra-estates.net>';
export const ADMIN_CLIENT_REQUESTS_URL = 'https://admin.sierra-estates.net/admin/client-requests';

/**
 * Who gets the alert. CLIENT_REQUEST_EMAIL_TO is required and is the only
 * source: there is deliberately no built-in address here, because this repo is
 * public and a personal inbox must never be the default in source.
 * Unset means the email lane stays off and says so; the request itself is
 * unaffected, since the row is saved before this runs.
 */
export function resolveClientRequestRecipient(): string {
  return process.env.CLIENT_REQUEST_EMAIL_TO?.trim() ?? '';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function egp(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return `${Number(value).toLocaleString('en-US')} EGP`;
}

interface EmailRow {
  label: string;
  value: string;
}

/** The rows printed in the email, in the order the owner reads them. */
export function clientRequestEmailRows(input: ClientRequestEmailInput): EmailRow[] {
  const rows: EmailRow[] = [
    { label: 'Request code', value: input.requestCode },
    { label: 'Client', value: input.clientName },
    { label: 'Phone', value: input.phone },
  ];
  if (input.email) rows.push({ label: 'Email', value: input.email });
  rows.push({ label: 'Mode', value: input.transactionType });
  if (input.propertyType) rows.push({ label: 'Property type', value: input.propertyType });
  if (input.compoundZone) rows.push({ label: 'Compound / zone', value: input.compoundZone });
  if (input.bedrooms != null && input.bedrooms > 0) {
    rows.push({ label: 'Bedrooms', value: String(input.bedrooms) });
  }
  if (input.areaSqm != null && input.areaSqm > 0) {
    rows.push({ label: 'Area', value: `${input.areaSqm} m²` });
  }
  const budget = egp(input.budgetEgp);
  if (budget) rows.push({ label: 'Budget', value: budget });
  if (input.promoApplied) rows.push({ label: 'Promo / campaign', value: input.promoApplied });
  if (input.source) rows.push({ label: 'Source', value: input.source });
  if (input.matchedUnitCodes && input.matchedUnitCodes.length > 0) {
    rows.push({ label: 'Matched units', value: input.matchedUnitCodes.join(', ') });
  }
  if (input.notes) rows.push({ label: 'Notes', value: input.notes.slice(0, 1000) });
  return rows;
}

/** Build the subject, HTML and plain-text bodies for one request. */
export function buildClientRequestEmail(input: ClientRequestEmailInput): BuiltEmail {
  const rows = clientRequestEmailRows(input);
  const subject = `New client request ${input.requestCode} — ${input.clientName} (${input.transactionType})`;

  const rowsHtml = rows
    .map(
      (row) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e6eaf0;color:#5b6b82;font-size:12px;white-space:nowrap;vertical-align:top;">${escapeHtml(row.label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e6eaf0;color:#0b1f3a;font-size:14px;font-weight:600;">${escapeHtml(row.value)}</td>
        </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e6eaf0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0b1f3a;padding:20px 24px;">
        <div style="color:#c8961a;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;">Sierra Estates</div>
        <div style="color:#ffffff;font-size:20px;font-weight:800;margin-top:6px;">New client request</div>
        <div style="color:#c8961a;font-size:14px;font-weight:700;margin-top:4px;">${escapeHtml(input.requestCode)}</div>
      </td>
    </tr>
    <tr><td style="padding:8px 12px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}
      </table>
    </td></tr>
    <tr><td style="padding:20px 24px 24px;">
      <a href="${ADMIN_CLIENT_REQUESTS_URL}" style="display:inline-block;background:#c8961a;color:#0b1f3a;text-decoration:none;font-weight:800;font-size:13px;padding:11px 20px;border-radius:8px;">Open in admin</a>
    </td></tr>
    <tr><td style="padding:14px 24px;background:#f4f6f9;color:#7b8798;font-size:11px;">
      Automated alert from sierra-estates.net · internal notification only
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    `NEW CLIENT REQUEST — ${input.requestCode}`,
    '',
    ...rows.map((row) => `${row.label}: ${row.value}`),
    '',
    `Open in admin: ${ADMIN_CLIENT_REQUESTS_URL}`,
  ].join('\n');

  return { subject, html, text };
}

interface EmailBinding {
  send(message: {
    to: string;
    from: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ messageId?: string }>;
}

/** The Workers `send_email` binding, or null outside the Worker. */
async function getEmailBinding(): Promise<EmailBinding | null> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    const ctx = await mod.getCloudflareContext({ async: true });
    const env = ctx?.env as unknown as { EMAIL?: EmailBinding } | undefined;
    return env?.EMAIL ?? null;
  } catch {
    return null;
  }
}

async function sendViaCloudflareEmail(
  to: string,
  built: BuiltEmail,
): Promise<EmailSendResult> {
  const binding = await getEmailBinding();
  if (!binding) {
    return { ok: false, transport: 'cloudflare_email', to, error: 'cloudflare_email_binding_missing' };
  }
  try {
    const result = await binding.send({
      to,
      from: process.env.EMAIL_FROM || DEFAULT_FROM,
      subject: built.subject,
      html: built.html,
      text: built.text,
    });
    return { ok: true, transport: 'cloudflare_email', to, messageId: result?.messageId };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      transport: 'cloudflare_email',
      to,
      error: `cloudflare_email_send_failed${code ? ` (${code})` : ''}: ${message}`,
    };
  }
}

async function sendViaResend(to: string, built: BuiltEmail): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { ok: false, transport: 'resend', to, error: 'resend_not_configured (RESEND_API_KEY missing)' };
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || DEFAULT_FROM,
        to,
        subject: built.subject,
        html: built.html,
        text: built.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        transport: 'resend',
        to,
        error: `resend_http_${response.status}: ${detail.slice(0, 300)}`,
      };
    }
    const payload = (await response.json().catch(() => ({}))) as { id?: string };
    return { ok: true, transport: 'resend', to, messageId: payload.id };
  } catch (err) {
    return {
      ok: false,
      transport: 'resend',
      to,
      error: `resend_send_failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function sendViaAppsScript(to: string, built: BuiltEmail): Promise<EmailSendResult> {
  const scriptUrl = process.env.SHEETS_WEBAPP_URL || process.env.APPS_SCRIPT_URL || '';
  if (!scriptUrl) {
    return { ok: false, transport: 'apps_script', to, error: 'apps_script_not_configured' };
  }
  try {
    const response = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        secret: process.env.SIERRA_SECRET_KEY || process.env.SHEETS_WEBAPP_SECRET || '',
        mode: 'send_email_notification',
        recipient: to,
        subject: built.subject,
        htmlBody: built.html,
      }),
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { ok: false, transport: 'apps_script', to, error: `apps_script_http_${response.status}` };
    }
    return { ok: true, transport: 'apps_script', to };
  } catch (err) {
    return {
      ok: false,
      transport: 'apps_script',
      to,
      error: `apps_script_send_failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Who gets a careers alert.
 *
 * The HR lane has its own address first; failing that the owner's inbox, which
 * is the same address the client-request alerts already go to. Deliberately no
 * built-in default: this repo is public, and a personal inbox must never be the
 * fallback in source. Unset everywhere means the email lane stays off and says
 * so — the application itself is unaffected, because it is saved first.
 */
export function resolveCareersAlertRecipient(): string {
  return (
    process.env.HR_NOTIFICATION_EMAIL ||
    process.env.HR_EMAIL ||
    process.env.CLIENT_REQUEST_EMAIL_TO ||
    process.env.OWNER_EMAIL ||
    ''
  ).trim();
}

export interface CareersAlertInput {
  appCode: string;
  fullName: string;
  phone: string;
  email?: string | null;
  role: string;
  workMode?: string | null;
  experienceYears?: number | null;
  brokerage?: string | null;
  cvUrl?: string | null;
  notes?: string | null;
}

export function buildCareersAlertEmail(input: CareersAlertInput): BuiltEmail {
  const rows: EmailRow[] = [
    { label: 'Application', value: input.appCode },
    { label: 'Name', value: input.fullName },
    { label: 'Phone', value: input.phone },
    { label: 'Email', value: input.email || '—' },
    { label: 'Role', value: input.role },
    { label: 'Work mode', value: input.workMode || '—' },
    { label: 'Experience', value: input.experienceYears != null ? `${input.experienceYears} yrs` : '—' },
    { label: 'Previous brokerage', value: input.brokerage || '—' },
    { label: 'CV', value: input.cvUrl || '—' },
    { label: 'Pitch', value: (input.notes || '—').slice(0, 1000) },
  ];

  const subject = `New candidate application — ${input.role} — ${input.fullName}`;

  const rowsHtml = rows
    .map(
      (row) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e6eaf0;color:#5b6b82;font-size:12px;white-space:nowrap;vertical-align:top;">${escapeHtml(row.label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e6eaf0;color:#0b1f3a;font-size:14px;font-weight:600;">${escapeHtml(row.value)}</td>
        </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e6eaf0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0b1f3a;padding:20px 24px;">
        <div style="color:#c8961a;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;">Sierra Estates</div>
        <div style="color:#ffffff;font-size:20px;font-weight:800;margin-top:6px;">New candidate application</div>
        <div style="color:#c8961a;font-size:14px;font-weight:700;margin-top:4px;">${escapeHtml(input.appCode)}</div>
      </td>
    </tr>
    <tr><td style="padding:8px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table></td></tr>
    <tr>
      <td style="padding:16px 24px;border-top:1px solid #e6eaf0;">
        <a href="${ADMIN_CLIENT_REQUESTS_URL}" style="color:#0b1f3a;font-size:13px;font-weight:700;">Open the admin console</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `New candidate application — ${input.appCode}`,
    '',
    ...rows.map((row) => `${row.label}: ${row.value}`),
    '',
    `Admin: ${ADMIN_CLIENT_REQUESTS_URL}`,
  ].join('\n');

  return { subject, html, text };
}

/**
 * Email a careers alert.
 *
 * Same three transports as the request alert, in the same order, and the same
 * contract: every failure is kept so the caller can record exactly why nothing
 * went out. This exists because the Telegram HR lane is the only channel the
 * careers route used, and when no HR chat id is configured that lane returns an
 * error the candidate never sees.
 */
export async function sendCareersAlertEmail(input: CareersAlertInput): Promise<EmailSendResult> {
  const to = resolveCareersAlertRecipient();
  if (!to) {
    logger.warn(`[EMAIL_NOTIFIER] no careers alert recipient configured, so ${input.appCode} was not emailed`);
    return { ok: false, to: '', error: 'careers_alert_recipient_not_configured' };
  }
  const built = buildCareersAlertEmail(input);
  const failures: string[] = [];

  const cloudflare = await sendViaCloudflareEmail(to, built);
  if (cloudflare.ok) {
    logger.info(`[EMAIL_NOTIFIER] careers ${input.appCode} emailed to ${to} via Cloudflare binding`);
    return cloudflare;
  }
  failures.push(cloudflare.error ?? 'cloudflare_email_failed');

  const resend = await sendViaResend(to, built);
  if (resend.ok) {
    logger.info(`[EMAIL_NOTIFIER] careers ${input.appCode} emailed to ${to} via Resend`);
    return resend;
  }
  failures.push(resend.error ?? 'resend_failed');

  const appsScript = await sendViaAppsScript(to, built);
  if (appsScript.ok) {
    logger.info(`[EMAIL_NOTIFIER] careers ${input.appCode} emailed to ${to} via Apps Script relay`);
    return appsScript;
  }
  failures.push(appsScript.error ?? 'apps_script_failed');

  logger.warn(`[EMAIL_NOTIFIER] no transport delivered careers ${input.appCode}: ${failures.join(' | ')}`);
  return { ok: false, to, error: failures.join(' | ') };
}

/**
 * Email the new-request alert. Tries the Cloudflare binding first (free, no
 * key), then Resend, then the Apps Script relay; every attempt's failure is
 * kept so the caller can report exactly why nothing went out.
 */
export async function sendClientRequestEmail(
  input: ClientRequestEmailInput,
): Promise<EmailSendResult> {
  const to = resolveClientRequestRecipient();
  if (!to) {
    logger.warn(
      `[EMAIL_NOTIFIER] CLIENT_REQUEST_EMAIL_TO is not set, so request ${input.requestCode} was not emailed`,
    );
    return { ok: false, to: '', error: 'client_request_email_to_not_configured' };
  }
  const built = buildClientRequestEmail(input);
  const failures: string[] = [];

  const cloudflare = await sendViaCloudflareEmail(to, built);
  if (cloudflare.ok) {
    logger.info(`[EMAIL_NOTIFIER] request ${input.requestCode} emailed to ${to} via Cloudflare binding`);
    return cloudflare;
  }
  failures.push(cloudflare.error ?? 'cloudflare_email_failed');

  const resend = await sendViaResend(to, built);
  if (resend.ok) {
    logger.info(`[EMAIL_NOTIFIER] request ${input.requestCode} emailed to ${to} via Resend`);
    return resend;
  }
  failures.push(resend.error ?? 'resend_failed');

  const appsScript = await sendViaAppsScript(to, built);
  if (appsScript.ok) {
    logger.info(`[EMAIL_NOTIFIER] request ${input.requestCode} emailed to ${to} via Apps Script relay`);
    return appsScript;
  }
  failures.push(appsScript.error ?? 'apps_script_failed');

  logger.warn(`[EMAIL_NOTIFIER] no transport delivered request ${input.requestCode}: ${failures.join(' | ')}`);
  return { ok: false, to, error: failures.join(' | ') };
}
