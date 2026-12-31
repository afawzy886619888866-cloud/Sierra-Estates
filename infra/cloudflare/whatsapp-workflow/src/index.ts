/**
 * Sierra Estates — Serverless WhatsApp Outreach Workflow
 * Cloudflare Worker with Scheduled Cron Triggers
 *
 * Runs completely serverless on Cloudflare (no AWS EC2 instance required!).
 * Replaces EC2 se-workflow-runner cron.
 */

import { loadServiceAccount, readSheetTab } from './google-sheets';
import { reportCycleFailure, type AlertEnv, type CycleSummary } from './cycle-alert';

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SHEET_ID: string;
  SHEET_GID: string;
  ACTIVE_HOURS_START?: string;
  ACTIVE_HOURS_END?: string;
  TIMEZONE?: string;
  BATCH_SIZE?: string;
  DAILY_CAP?: string;
  WHATSAPP_API_URL?: string;
  WHATSAPP_API_TOKEN?: string;
  OPENWA_SESSION_ID?: string;
  /** Service-account JSON (raw or base64) with read access to the master sheet. */
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  /** Optional: when both are set, a failed cycle also alerts on Telegram. */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
}

interface OwnerCandidate {
  code: string;
  name: string;
  phone: string;
  location: string;
  propertyType: string;
  availability: string;
  lastContact: string;
}

const TEMPLATE = `السلام عليكم ورحمة الله وبركاته {_SALUTATION_}

مع حضرتك فريق Sierra Estates للتسويق العقاري بالتجمع الخامس.

بعتذر جداً لحضرتك على الإزعاج، كنا حابين نستفسر لو متاح عند حضرتك وحدة معروضة للإيجار أو البيع {_LOCATION_}؟ وحابين نتأكد من التفاصيل الحالية من حضرتك مباشرة إذا مناسب نتعاون في تسويقها لعملائنا.

لو الوحدة غير متاحة حالياً بنعتذر لحضرتك وشكراً جزيلاً لوقتك 🤝
(لعدم استقبال رسائل أخرى، أرسل كلمة "إلغاء")`;

function buildMessage(r: OwnerCandidate): string {
  let salutation = 'يا فندم،';
  if (r.name && r.name.trim() && !r.name.toLowerCase().includes('owner') && !r.name.includes('المالك')) {
    const cleanName = r.name.trim().replace(/^أ[\.\/]\s*/, '');
    salutation = `أ/ ${cleanName}،`;
  }

  const loc = r.location && r.location.trim() ? `في ${r.location.trim()}` : 'بالتجمع الخامس';

  return TEMPLATE
    .replace('{_SALUTATION_}', salutation)
    .replace('{_LOCATION_}', loc);
}

function normalizePhone(raw: string): string | null {
  if (!raw) return null;
  const western = raw.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
  let d = western.replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0020')) d = d.slice(4);
  else if (d.startsWith('20')) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (/^1[0125]\d{8}$/.test(d)) return '20' + d;
  return null;
}

function getCairoHour(tz = 'Africa/Cairo'): number {
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    return Number(hourStr) % 24;
  } catch {
    const d = new Date();
    return (d.getUTCHours() + 2) % 24; // Cairo standard offset approx
  }
}

export default {
  // ── Scheduled Cron Handler (Cloudflare Cron Triggers) ─────────────────
  //
  // The result is INSPECTED, not discarded (2026-12-31). This handler used to
  // fire the cycle into waitUntil and forget it, so when the sheet read started
  // failing every run returned {status:'error'} and nobody was told - outreach
  // stopped silently. A non-ok cycle now reports to the admin journal (and to
  // Telegram when it is configured) before the invocation ends.
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        let summary: CycleSummary;
        try {
          summary = await runOutreachCycle(env, { dryRun: false }) as unknown as CycleSummary;
        } catch (err: any) {
          summary = { status: 'error', error: `cycle threw: ${err?.message || String(err)}` };
        }
        if (summary.status !== 'ok' && summary.status !== 'skipped') {
          await reportCycleFailure(env as AlertEnv, summary);
        }
      })(),
    );
  },

  // ── HTTP API Handler (Manual Dispatch & Health Check) ─────────────────
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/health') {
      const cairoHour = getCairoHour(env.TIMEZONE);
      const start = Number(env.ACTIVE_HOURS_START || 10);
      const end = Number(env.ACTIVE_HOURS_END || 20);
      const isOpen = cairoHour >= start && cairoHour < end;

      const lastFailure = await lastRecordedFailure(env);

      return new Response(
        JSON.stringify({
          service: 'sierra-whatsapp-workflow-cloudflare',
          status: lastFailure ? 'degraded' : 'online',
          lastCycleFailure: lastFailure,
          runtime: 'Cloudflare Workers (Edge)',
          cairoHour,
          operatingWindow: `${start}:00 – ${end}:00`,
          isWithinActiveHours: isOpen,
          batchSize: Number(env.BATCH_SIZE || 25),
          dailyCap: Number(env.DAILY_CAP || 80),
        }, null, 2),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Proof endpoint: reads the master tab through the service account and
    // returns counts, the tab name and the header row - never owner data. It is
    // the check a deployment runs to show the Worker can read the sheet at all.
    if (url.pathname === '/sheet-check') {
      if (env.WHATSAPP_API_TOKEN && request.headers.get('X-API-Key') !== env.WHATSAPP_API_TOKEN) {
        return new Response('Unauthorized', { status: 401 });
      }
      const creds = loadServiceAccount(env.GOOGLE_SERVICE_ACCOUNT_JSON);
      if (!creds) {
        return new Response(
          JSON.stringify({
            status: 'error',
            error: 'GOOGLE_SERVICE_ACCOUNT_JSON is not set on this Worker; the sheet is private.',
          }, null, 2),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      try {
        const read = await readSheetTab({
          spreadsheetId: env.SHEET_ID || '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY',
          gid: env.SHEET_GID || '1734301610',
          creds,
        });
        return new Response(
          JSON.stringify({
            status: 'ok',
            tab: read.tab,
            rows: read.rows.length,
            header: (read.rows[0] || []).slice(0, 12),
            authenticatedAs: read.email,
          }, null, 2),
          { headers: { 'Content-Type': 'application/json' } },
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ status: 'error', error: err?.message || 'sheet read failed' }, null, 2),
          { status: 502, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    if (url.pathname === '/dispatch' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as any;
      const dryRun = Boolean(body?.dryRun);
      const limit = body?.limit ? Number(body.limit) : undefined;

      const summary = await runOutreachCycle(env, { dryRun, limitOverride: limit });
      return new Response(JSON.stringify(summary, null, 2), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('Not Found', { status: 404 });
  },
};

/**
 * The most recent recorded cycle failure, or null. Best effort and bounded: a
 * slow or unreachable database must not make /health itself fail, so a failed
 * read answers null and the endpoint stays online.
 */
async function lastRecordedFailure(env: Env): Promise<{ at: string; detail: string } | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/activities?type=eq.outreach_cycle_failed&select=created_at,description&order=created_at.desc&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
        signal: AbortSignal.timeout(2000),
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ created_at?: string; description?: string }>;
    const row = rows[0];
    if (!row) return null;
    return { at: String(row.created_at || ''), detail: String(row.description || '') };
  } catch {
    return null;
  }
}

async function runOutreachCycle(env: Env, opts: { dryRun?: boolean; limitOverride?: number } = {}) {
  const cairoHour = getCairoHour(env.TIMEZONE);
  const start = Number(env.ACTIVE_HOURS_START || 10);
  const end = Number(env.ACTIVE_HOURS_END || 20);

  if (!opts.dryRun && (cairoHour < start || cairoHour >= end)) {
    return {
      status: 'skipped',
      reason: `Outside active operating hours (${cairoHour}:00 Cairo; window is ${start}:00–${end}:00)`,
    };
  }

  const sheetId = env.SHEET_ID || '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY';
  const sheetGid = env.SHEET_GID || '1734301610';

  // The master sheet is private (2026-12-31). This used to fetch the anonymous
  // gviz CSV export, which now answers HTTP 401 - and reported that as a bare
  // "Sheet fetch failed (HTTP 401)", which says nothing about the cause or the
  // fix. A Worker cannot use GitHub's OIDC identity the way the Actions lanes
  // do, so the credentials it can hold are a service-account key in a secret.
  const creds = loadServiceAccount(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  if (!creds) {
    return {
      status: 'error',
      error:
        'sheet auth: GOOGLE_SERVICE_ACCOUNT_JSON is not set on this Worker. The master sheet is ' +
        'private, so there is no anonymous read to fall back on; set the secret to a service-account ' +
        'JSON with read access to the King Master tab. Do not re-share the sheet.',
    };
  }

  let rows: string[][];
  let sheetRead: { tab: string; email: string; rows: number };
  try {
    const read = await readSheetTab({ spreadsheetId: sheetId, gid: sheetGid, creds });
    rows = read.rows;
    sheetRead = { tab: read.tab, email: read.email, rows: rows.length };
  } catch (err: any) {
    return { status: 'error', error: `sheet read failed: ${err?.message || 'unknown error'}` };
  }

  if (!rows || rows.length <= 1) {
    return { status: 'error', error: `Sheet is empty or missing header (tab "${sheetRead.tab}", ${rows.length} row(s))` };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const col = (candidates: string[]) => headers.findIndex((h) => candidates.some((c) => h.includes(c)));

  const iCode = col(['code', 'كود']);
  const iName = col(['name', 'owner', 'الاسم', 'مالك']);
  const iMob = col(['mobile', 'phone', 'موبايل', 'هاتف']);
  const iLoc = col(['location', 'الكمبوند', 'الموقع']);
  const iType = col(['property tybe', 'property type', 'نوع']);
  const iAvail = col(['availablty', 'availability', 'الحالة']);
  const iLast = col(['تاريخ اخر تواصل', 'اخر تواصل', 'تاريخ اخر تحديث']);

  // Fetch already contacted phones from Supabase to prevent duplicates
  const contactedPhones = new Set<string>();
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const auditRes = await fetch(`${env.SUPABASE_URL}/rest/v1/owner_outreach_log?select=phone`, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      });
      if (auditRes.ok) {
        const auditList = await auditRes.json() as Array<{ phone: string }>;
        auditList.forEach((a) => {
          if (a.phone) contactedPhones.add(a.phone.replace(/\D/g, ''));
        });
      }
    } catch {
      // Degrade gracefully if Supabase audit table is not reachable
    }
  }

  const batchLimit = opts.limitOverride || Number(env.BATCH_SIZE || 25);
  const eligible: OwnerCandidate[] = [];

  for (let idx = 1; idx < rows.length; idx++) {
    const r = rows[idx];
    const rawMob = iMob >= 0 ? r[iMob] : '';
    const phone = normalizePhone(rawMob);
    if (!phone) continue;

    // Skip if already contacted in the sheet column
    const lastContactStr = iLast >= 0 ? (r[iLast] || '').trim() : '';
    if (lastContactStr.length >= 6) continue;

    // Skip if already in Supabase audit ledger
    if (contactedPhones.has(phone)) continue;

    // Check availability status
    const avail = (iAvail >= 0 ? r[iAvail] : '').trim().toLowerCase();
    if (avail && (avail.includes('sold') || avail.includes('rented') || avail.includes('تم'))) {
      continue;
    }

    eligible.push({
      code: iCode >= 0 ? r[iCode] : `SE-ONL-${idx}`,
      name: iName >= 0 ? r[iName] : 'المالك',
      phone,
      location: iLoc >= 0 ? r[iLoc] : 'القاهرة الجديدة',
      propertyType: iType >= 0 ? r[iType] : 'عقار',
      availability: avail || 'Available',
      lastContact: lastContactStr,
    });

    if (eligible.length >= batchLimit) break;
  }

  let gatewayUrl = env.WHATSAPP_API_URL || 'http://127.0.0.1:2785';
  while (gatewayUrl.endsWith('/')) {
    gatewayUrl = gatewayUrl.slice(0, -1);
  }
  const gatewayToken = env.WHATSAPP_API_TOKEN || '';
  const sessionId = env.OPENWA_SESSION_ID || 'session-default';

  for (const item of eligible) {
    const message = buildMessage(item);

    if (opts.dryRun) {
      results.push({ phone: item.phone, code: item.code, ok: true, status: 'simulated_dry_run' });
      continue;
    }

    try {
      const sendRes = await fetch(`${gatewayUrl}/api/sessions/${sessionId}/messages/send-text`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': gatewayToken,
        },
        body: JSON.stringify({
          chatId: `${item.phone}@c.us`,
          text: message,
        }),
      });

      if (sendRes.ok) {
        results.push({ phone: item.phone, code: item.code, ok: true, status: 'delivered' });

        // Record in Supabase audit log
        if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
          fetch(`${env.SUPABASE_URL}/rest/v1/owner_outreach_log`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            },
            body: JSON.stringify({
              phone: item.phone,
              listing_code: item.code,
              message_text: message,
              host_side: 'cloudflare-worker',
              sent_at: new Date().toISOString(),
            }),
          }).catch(() => {});
        }
      } else {
        const errText = await sendRes.text().catch(() => '');
        results.push({ phone: item.phone, code: item.code, ok: false, error: errText || `HTTP ${sendRes.status}` });
      }
    } catch (err: any) {
      results.push({ phone: item.phone, code: item.code, ok: false, error: err?.message || 'network_error' });
    }
  }

  return {
    status: 'completed',
    dryRun: Boolean(opts.dryRun),
    totalEligibleFound: eligible.length,
    sentCount: results.filter((r) => r.ok).length,
    failedCount: results.filter((r) => !r.ok).length,
    sampleResults: results.slice(0, 5),
  };
}
