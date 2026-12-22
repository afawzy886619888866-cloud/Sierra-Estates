import { NextRequest, NextResponse } from 'next/server';
import { countRecords, getSupabaseAdmin, insertRecord, listRecords, upsertRecord } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { verifySharedSecret } from '@/lib/server/webhook-auth';
import {
  logWebhookReceived,
  finalizeWebhookLog,
  type WebhookFinalStatus,
} from '@/lib/server/webhook-log';

/**
 * TELEGRAM WEBHOOK (Phase 6 rework)
 *
 * 1. AUTHENTICATED: X-Telegram-Bot-Api-Secret-Token shared secret, fail-closed
 *    in production when unset.
 * 2. IDEMPOTENT: every update_id is ledgered in telegram_processed_updates;
 *    Telegram retries and webhook replays are skipped instead of re-executing
 *    commands and intakes.
 * 3. DURABLE MEDIA INTAKE: photos (incl. media groups with captions) are
 *    downloaded via the real getFile API and flow through the SAME canonical
 *    OwnerListingIntakeService as WhatsApp owner messages — the database stays
 *    the single source of truth.
 * 4. HONEST: no mock/demo data. Without database credentials the bot says so.
 */

/**
 * Ledgered entry point (public.webhook_logs — migration 037). Records the
 * inbound Telegram update, delegates to the real handler and finalizes the
 * ledger row with the processing outcome (duplicates surface as 'duplicate',
 * secret rejections as 'rejected'). Best-effort: logging can never alter the
 * handler's response contract (see lib/server/webhook-log.ts).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const startedAt = performance.now();
  const logId = await logWebhookReceived(req, { source: 'telegram' });

  let res: NextResponse;
  try {
    res = await handleTelegramWebhook(req);
  } catch (err) {
    logger.error('[telegram] unhandled webhook error', err);
    res = NextResponse.json({ ok: false, error: 'internal' }, { status: 500 });
  }

  let finalStatus: WebhookFinalStatus;
  if (res.status >= 500) {
    finalStatus = 'error';
  } else if (res.status >= 400) {
    finalStatus = 'rejected';
  } else {
    finalStatus = 'processed';
    try {
      const peek = res.clone();
      const body = (await peek.json()) as { deduplicated?: boolean } | null;
      if (body?.deduplicated === true) finalStatus = 'duplicate';
    } catch {
      // Non-JSON or empty body — keep 'processed'.
    }
  }
  await finalizeWebhookLog(logId, finalStatus, startedAt);
  return res;
}

async function handleTelegramWebhook(req: NextRequest) {
  // Telegram sends X-Telegram-Bot-Api-Secret-Token when the webhook was registered
  // with a secret_token (setWebhook). Register the webhook with a secret and set
  // TELEGRAM_WEBHOOK_SECRET — in production an unset secret fails closed (503).
  const denied = verifySharedSecret(req, {
    header: 'x-telegram-bot-api-secret-token',
    secret: process.env.TELEGRAM_WEBHOOK_SECRET,
    name: 'TELEGRAM_WEBHOOK_SECRET',
  });
  if (denied) return denied;

  try {
    const body = await req.json();
    const { message } = body;

    // ── Phase 2 audit trail: persist raw inbound Telegram payload before parsing ──
    const updateId: number | null =
      typeof body.update_id === 'number' ? body.update_id : null;
    try {
      await insertRecord('inbound_telegram_audit_log', {
        update_id: updateId,
        chat_id: message?.chat?.id != null ? String(message.chat.id) : null,
        chat_type: message?.chat?.type ?? null,
        sender_id: message?.from?.id != null ? String(message.from.id) : null,
        message_text: String(message?.text ?? message?.caption ?? '').slice(0, 4000) || null,
        payload: body,
      });
    } catch (auditErr: any) {
      logger.warn(`[telegram] inbound audit log insert failed: ${auditErr?.message}`);
    }

    // ── PHASE 6: update_id idempotency ledger ──
    // Telegram redelivers updates on non-200/timeouts and operators replay
    // webhooks; without the ledger every retry re-executed the command.
    if (updateId != null) {
      try {
        await insertRecord('telegram_processed_updates', {
          updateId,
          kind: message?.text ? 'command' : message?.photo ? 'photo' : 'other',
        });
      } catch (err: any) {
        if (/duplicate key|unique constraint/i.test(String(err?.message ?? err))) {
          return NextResponse.json({ ok: true, deduplicated: true });
        }
        // Ledger failure: log and continue — command-level side effects below
        // are individually guarded by the DB writes they perform.
        logger.warn(`[telegram] update ledger write failed: ${err?.message}`);
      }
    }

    if (!message) return NextResponse.json({ ok: true });

    const chatId = message.chat.id;
    const text = (message.text ?? message.caption ?? '').toLowerCase();

    const token = process.env.TELEGRAM_BOT_TOKEN;

    const sendMessage = async (msg: string) => {
      try {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: msg,
            parse_mode: 'HTML'
          }),
        });
      } catch (err) {
        logger.error("Failed to send Telegram message:", err);
      }
    };

    // ── PHASE 6: real photo/media intake (albums + captions) ──
    // A photo message (with or without caption) is downloaded via getFile and
    // routed through the canonical intake service: durable intake record,
    // merging, REVIEW_REQUIRED staging, Supabase Storage. No mock, no skip.
    if (Array.isArray(message.photo) && message.photo.length > 0) {
      const caption = message.caption ?? '';
      const media = await downloadTelegramPhotos(message.photo, token);
      try {
        const { OwnerListingIntakeService } = await import('@/lib/services/OwnerListingIntakeService');
        const outcome = await OwnerListingIntakeService.processOwnerMessage({
          source: 'telegram',
          sender: String(message.from?.id ?? chatId),
          groupId: `telegram:${chatId}`,
          messageId: updateId != null ? `tg-${updateId}` : undefined,
          text: caption || '[photo]',
          media: media.length > 0 ? media : undefined,
        });
        const code = outcome.intakeCode ?? '(pending)';
        switch (outcome.action) {
          case 'duplicate_event':
          case 'duplicate_listing':
            break; // silent — replays and duplicates create nothing new
          case 'not_a_listing':
            await sendMessage(`📷 Photo received. Attach it to a unit listing message (compound, price, area, type) so it can be linked to an intake record.`);
            break;
          case 'needs_information':
          case 'needs_code':
            await sendMessage(`📥 Photo stored against intake <code>${code}</code>. Still missing: ${(outcome.missingFields ?? []).join(', ')}. Send the remaining details as a reply — they merge into the same record.`);
            break;
          case 'unit_recorded':
          case 'merged':
            await sendMessage(`✅ Unit recorded from Telegram (intake <code>${code}</code>) — <b>REVIEW_REQUIRED</b>, private until staff verification. Property Finder: not created until the publish gate passes.`);
            break;
          default:
            await sendMessage(`⚠️ Intake recorded with an error — staff review required (intake <code>${code}</code>).`);
        }
      } catch (err: any) {
        logger.warn(`[telegram] photo intake failed: ${err?.message}`);
        await sendMessage(`⚠️ Photo intake error: ${err?.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    if (!message.text) return NextResponse.json({ ok: true });

    // Mock mode = no usable database credentials. getSupabaseAdmin() throws
    // when the service-role key is missing (it never falls back to the anon
    // key). PHASE 6: mock mode now answers HONESTLY — the fabricated
    // demo data (Marassi penthouses, Burj Khalifa villas, invented leads)
    // is gone.
    let isMockMode = false;
    try {
      getSupabaseAdmin();
    } catch {
      isMockMode = true;
    }

    // ── Staff role chat self-registration (migration 044) ────────────────
    // /staffsetup <role> — a staff operator binds THIS chat to their ROLE
    //   (ceo | team_leader | sales_advisor). Gate: the sender's Telegram
    //   USER id must be listed in TELEGRAM_STAFF_USER_IDS (comma-separated).
    //   When that gate is unset the command explains itself instead of
    //   accepting registrations from anyone (fail-closed, § never fabricate
    //   authority). The 3-way viewing dispatch + inquiries sales lane then
    //   resolve this chat automatically — no env edit, no redeploy.
    // /staffstatus — shows which roles are registered (same gate).
    if (text.startsWith('/staffsetup') || text.startsWith('/staffstatus')) {
      const staffIds = (process.env.TELEGRAM_STAFF_USER_IDS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const senderId = message.from?.id;
      if (staffIds.length === 0) {
        await sendMessage(
          `🔒 <b>/staffsetup is locked.</b>\n\n` +
          `Set <code>TELEGRAM_STAFF_USER_IDS</code> (comma-separated Telegram user ids) to authorize staff operators, then run:\n` +
          `<code>/staffsetup ceo|team_leader|sales_advisor</code>`
        );
        return NextResponse.json({ ok: true });
      }
      if (!senderId || !staffIds.includes(String(senderId))) {
        await sendMessage(`⛔ Not authorized. Ask an administrator to add your Telegram user id to <code>TELEGRAM_STAFF_USER_IDS</code>.`);
        return NextResponse.json({ ok: true });
      }

      const { ROLE_KEYS, DISPATCH_ROLES, resolveRoleChats, sendRoleTestMessage } =
        await import('@/lib/server/telegram-role-chats');

      if (text.startsWith('/staffstatus')) {
        try {
          const resolved = await resolveRoleChats();
          const lines = resolved.map((r) => {
            const label = DISPATCH_ROLES.find((d) => d.role === r.role)?.label ?? r.role;
            const from = r.source === 'env' ? 'env override' : r.source === 'database' ? 'registered' : 'NOT configured';
            return `• <b>${label}</b>: ${from}`;
          });
          await sendMessage(`<b>3-way dispatch lanes</b>\n${lines.join('\n')}`);
        } catch (err: any) {
          await sendMessage(`⚠️ Could not read role registrations: ${err?.message}`);
        }
        return NextResponse.json({ ok: true });
      }

      const requested = text.replace('/staffsetup', '').trim().toLowerCase();
      if (!(ROLE_KEYS as readonly string[]).includes(requested)) {
        await sendMessage(
          `Usage: <code>/staffsetup ceo|team_leader|sales_advisor</code>\n` +
          `(got ${requested ? `<code>${requested}</code>` : 'nothing'})`
        );
        return NextResponse.json({ ok: true });
      }
      const label = DISPATCH_ROLES.find((d) => d.role === requested)?.label ?? requested;
      try {
        await upsertRecord('telegram_role_chats', {
          role: requested,
          chatId: String(chatId),
          displayName: message.from?.username ?? message.from?.first_name ?? null,
          registeredBy: senderId,
          verified: true, // the registration echo below IS the verification send
        }, 'role');
        const test = await sendRoleTestMessage(String(chatId), label);
        await sendMessage(
          test.ok
            ? `✅ <b>${label}</b> dispatch lane registered to this chat. Viewing dispatches and lead alerts for your role now arrive here.`
            : `⚠️ Registered <b>${label}</b>, but the confirmation send failed: ${test.error ?? 'unknown error'} — verify the bot can message this chat.`
        );
      } catch (err: any) {
        await sendMessage(`⚠️ Registration failed: ${err?.message}`);
      }
      return NextResponse.json({ ok: true });
    }

    if (text === '/start') {
      await sendMessage(`
<b>Welcome to the Sierra Estates Bot</b>

Your Chat ID is: <code>${chatId}</code>
Staff can self-register their dispatch lane with <code>/staffsetup ceo|team_leader|sales_advisor</code>.

Commands:
/stats - View executive performance
/leads - View latest 5 leads
/listings - View market inventory
/diag - System diagnostics
/openclaw &lt;question&gt; - Talk to OpenClaw (API Factory + Soul + NLP)
/improve - Run RAG, Harness &amp; NLP self-improvement check
/conflicts - Show active API Factory, RAG, or workflow conflicts
Send a unit listing text or photos with a caption to open an owner intake.
      `);
    } else if (text.startsWith('/openclaw')) {
      const promptText = text.replace(/^\/openclaw\s*/i, '').trim();
      if (!promptText) {
        await sendMessage('🤖 <b>OpenClaw Ready</b>\nSend <code>/openclaw &lt;your question or task&gt;</code> to chat with OpenClaw (backed by API Factory + Super Broker Soul + NLP Playbook).');
        return NextResponse.json({ ok: true });
      }
      try {
        const [{ routeChatCompletion }, { soulContext }, { getNlpPlaybookContext }] = await Promise.all([
          import('@/lib/llm/agent-router'),
          import('@/lib/memory/broker-soul'),
          import('@/lib/services/NlpMemoryService'),
        ]);
        const [soulBlock, nlpBlock] = await Promise.all([
          soulContext(promptText, { limit: 5 }).catch(() => ''),
          Promise.resolve(getNlpPlaybookContext(promptText, 3)),
        ]);
        const sysPrompt = [
          'You are OpenClaw, the autonomous real estate executive operator for Sierra Estates (New Cairo / East Cairo). Reply concisely and helpfully in the user language (Arabic or English).',
          soulBlock,
          nlpBlock,
        ].filter(Boolean).join('\n\n');
        const res = await routeChatCompletion({
          agent: 'openclaw-telegram',
          task: 'telegram-chat',
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: promptText },
          ],
          temperature: 0.6,
          maxTokens: 500,
        });
        const reply = res.ok && res.content ? res.content : `⚠️ OpenClaw API Factory unavailable: ${res.error || 'no active provider'}`;
        const { escapeTelegramHtml } = await import('@/lib/telegram');
        await sendMessage(`🤖 <b>OpenClaw</b> (${escapeTelegramHtml(res.provider || 'router')})\n\n${escapeTelegramHtml(reply.slice(0, 3500))}`);
      } catch (err: any) {
        await sendMessage(`❌ OpenClaw error: ${err?.message}`);
      }
    } else if (text === '/improve' || text === '/conflicts') {
      try {
        const [{ getApiFactoryQuotaSummary }, { runRagRetrievalHarness }, { seedNlpCorpusToMemory }, { escapeTelegramHtml }] = await Promise.all([
          import('@/lib/llm/agent-router'),
          import('@/lib/server/rag-harness'),
          import('@/lib/services/NlpMemoryService'),
          import('@/lib/telegram'),
        ]);
        const [apiFactory, rag, nlp] = await Promise.all([
          getApiFactoryQuotaSummary().catch(() => null),
          runRagRetrievalHarness(undefined, { includeFreeLlmAudit: true }).catch(() => null),
          seedNlpCorpusToMemory().catch(() => ({ ok: false, seededCount: 0, rulesTotal: 0 })),
        ]);
        const steps: string[] = [];
        if ((apiFactory?.activeReadyCount ?? 0) === 0) {
          steps.push('1. FIX API Factory: 0 active providers ready — configure keys in Admin -> LLM Router.');
        }
        if ((apiFactory?.coolingDownSlugs?.length ?? 0) > 0) {
          steps.push(`2. CONFLICT Rate-Limit: Cooling down [${apiFactory!.coolingDownSlugs.join(', ')}].`);
        }
        if (rag && !rag.configured) {
          steps.push(`3. FIX RAG: ${rag.blocker || 'Missing Supabase/embedding credentials.'}`);
        } else if (rag && rag.accuracy < 0.8) {
          steps.push(`3. IMPROVE RAG (${(rag.accuracy * 100).toFixed(0)}%): Run pnpm rag:harvest and re-embed listings.`);
        }
        if (steps.length === 0) {
          steps.push('✅ No active conflicts — API Factory, RAG, and NLP Memory are healthy.');
        }
        await sendMessage(
          `🔍 <b>Sierra Improvement &amp; Conflict Report</b>\n` +
          `• API Factory: ${apiFactory?.activeReadyCount ?? 0} ready\n` +
          `• RAG Accuracy: ${rag?.configured ? `${(rag.accuracy * 100).toFixed(0)}%` : 'Unconfigured'}\n` +
          `• NLP Playbook: ${nlp.seededCount}/${nlp.rulesTotal} synced\n\n` +
          `<b>Steps:</b>\n${steps.map((s) => escapeTelegramHtml(s)).join('\n')}`
        );
      } catch (err: any) {
        await sendMessage(`❌ Diagnostic error: ${err?.message}`);
      }
    } else if (text === '/diag') {
      await sendMessage(`
<b>🛠 SYSTEM DIAGNOSTICS</b>
<b>Database Ready:</b> ${isMockMode ? '❌' : '✅'}
<b>Bot Token:</b> ${token ? '✅' : '❌'}
<b>Update Idempotency Ledger:</b> telegram_processed_updates
<b>Intake Path:</b> OwnerListingIntakeService (durable, REVIEW_REQUIRED staging)
<b>Timestamp:</b> ${new Date().toISOString()}
      `);
    } else if (text === '/stats') {
      if (isMockMode) {
        await sendMessage('📊 Database is not initialized — no stats are available. Configure Supabase credentials; no demo numbers are shown.');
        return NextResponse.json({ ok: true });
      }
      try {
        // Same shape as before: inventory is counted over at most 100 rows,
        // leads over the whole table.
        const inventory = await listRecords('listings', { select: 'id', limit: 100 });
        const activeCount = inventory.length;

        const leadCount = await countRecords('leads');

        await sendMessage(`
<b>📊 Sierra Estates - Portfolio Stats</b>
<b>Inventory (first 100 rows):</b> ${activeCount} units
<b>Total Leads:</b> ${leadCount} profiles
<b>Operational Status:</b> ${leadCount > 0 || activeCount > 0 ? 'LIVE' : 'NO DATA'}
        `);
      } catch (err: any) {
        await sendMessage(`❌ <b>Database Error:</b> ${err.message}`);
      }
    } else if (text === '/leads') {
      if (isMockMode) {
        await sendMessage('👤 Database is not initialized — no leads are available. No demo leads are shown.');
        return NextResponse.json({ ok: true });
      }
      try {
        const leads = await listRecords<Record<string, any>>('leads', {
          orderBy: { column: 'createdAt', ascending: false },
          limit: 5,
        });

        if (leads.length === 0) {
          await sendMessage("<b>PIPELINE STATUS</b>\n\nNo recent leads found.");
          return NextResponse.json({ ok: true });
        }

        let leadText = "<b>Latest 5 Leads:</b>\n\n";
        for (const d of leads) {
            // createdAt is an ISO string in Postgres, a Timestamp in Firestore.
            const created = d.createdAt ? new Date(d.createdAt) : null;
            const dateStr = created && !Number.isNaN(created.getTime())
              ? created.toLocaleDateString()
              : 'N/A';
            leadText += `👤 ${d.fullName || d.name || 'Unknown'} (${d.phone || 'No Phone'})\n📅 ${dateStr}\n---\n`;
        }
        await sendMessage(leadText);
      } catch (err: any) {
        await sendMessage(`❌ <b>Database Error:</b> ${err.message}`);
      }
    } else if (text === '/listings') {
      if (isMockMode) {
        await sendMessage('🏢 Database is not initialized — no listings are available. No demo listings are shown.');
        return NextResponse.json({ ok: true });
      }
      try {
        const listings = await listRecords<Record<string, any>>('listings', {
          orderBy: { column: 'createdAt', ascending: false },
          limit: 5,
        });

        if (listings.length === 0) {
          await sendMessage("<b>INVENTORY STATUS</b>\n\nNo listings found.");
          return NextResponse.json({ ok: true });
        }

        let listingText = "<b>Latest 5 Listings:</b>\n\n";
        for (const d of listings) {
            listingText += `🏢 ${d.title || 'Untitled'} - EGP ${d.price || 0}\n📍 ${d.locationArea || d.location || 'Unknown'}\n---\n`;
        }
        await sendMessage(listingText);
      } catch (err: any) {
        await sendMessage(`❌ <b>Database Error:</b> ${err.message}`);
      }
    } else if (text.startsWith('/ag') || text.includes('antigravity')) {
        const queryText = text.replace('/ag', '').trim();

        await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, action: 'typing' }),
        });

        const { processAgentCommand } = await import('@/lib/services/antigravity-agent');
        const response = await processAgentCommand(chatId, queryText || "Hello! I am Antigravity. How can I assist your operations today?");
        await sendMessage(response.message);
    } else if (text.length > 40) {
      // Non-command text of listing shape → the same durable intake path.
      try {
        const { OwnerListingIntakeService } = await import('@/lib/services/OwnerListingIntakeService');
        const outcome = await OwnerListingIntakeService.processOwnerMessage({
          source: 'telegram',
          sender: String(message.from?.id ?? chatId),
          groupId: `telegram:${chatId}`,
          messageId: updateId != null ? `tg-${updateId}` : undefined,
          text: message.text,
        });
        if (outcome.action === 'needs_information' || outcome.action === 'needs_code') {
          await sendMessage(`📥 Intake <code>${outcome.intakeCode}</code> opened — reply with: ${(outcome.missingFields ?? []).join(', ')}. Replies merge into the same record.`);
        } else if (outcome.action === 'unit_recorded') {
          await sendMessage(`✅ Unit recorded (intake <code>${outcome.intakeCode}</code>) — <b>REVIEW_REQUIRED</b>, private until staff verification.`);
        }
        // not_a_listing / duplicate_* → forward unassigned short/general inquiries to UNASSIGNED_DISPATCH_FALLBACK
        if (outcome.action === 'not_a_listing') {
          const { getUnassignedDispatchFallback } = await import('@/lib/server/telegram-role-chats');
          const fallbackChatId = getUnassignedDispatchFallback(true);
          if (fallbackChatId && token && String(fallbackChatId) !== String(chatId)) {
            await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: fallbackChatId,
                text: `📩 <b>Unassigned Inbound Telegram Inquiry</b>\nFrom chat <code>${chatId}</code>:\n${String(message.text ?? message.caption ?? '').slice(0, 1200)}`,
                parse_mode: 'HTML',
              }),
            }).catch(() => {});
          }
        }
      } catch (err: any) {
        logger.warn(`[telegram] text intake failed: ${err?.message}`);
      }
    } else if (text.trim().length > 0 && !text.trim().startsWith('/')) {
      const { getUnassignedDispatchFallback } = await import('@/lib/server/telegram-role-chats');
      const fallbackChatId = getUnassignedDispatchFallback(true);
      if (fallbackChatId && token) {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: fallbackChatId,
            text: `📩 <b>Unassigned Inbound Telegram Message</b>\nFrom chat <code>${chatId}</code>:\n${String(message.text ?? message.caption ?? '').slice(0, 1200)}`,
            parse_mode: 'HTML',
          }),
        }).catch(() => {});
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    logger.error("Telegram webhook error:", error);
    // 2026-12-20: Telegram needs a 200 or it retries, but a 200 is not a claim
    // that the update was handled. ok:false says what happened; the status stays
    // 200 so the retry storm does not start.
    return NextResponse.json({ ok: false, error: error.message }, { status: 200 });
  }
}

/** Download real Telegram photos (largest size per photo) via getFile. */
async function downloadTelegramPhotos(
  photo: Array<{ file_id: string; file_unique_id?: string; width?: number; height?: number }>,
  token: string | undefined,
): Promise<{ data: string; mimeType: string }[]> {
  if (!token) return [];
  const out: { data: string; mimeType: string }[] = [];
  // Telegram sends photo as size variants of ONE photo; media groups arrive
  // as separate messages sharing a media_group_id. Take the largest variant.
  const largest = photo.reduce((a, b) => ((b.width ?? 0) >= (a.width ?? 0) ? b : a), photo[0]);
  try {
    const fileRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${largest.file_id}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const file = (await fileRes.json().catch(() => ({}))) as { ok?: boolean; result?: { file_path?: string } };
    const filePath = file.result?.file_path;
    if (!file.ok || !filePath) {
      logger.warn(`[telegram] getFile failed for ${largest.file_id}`);
      return out;
    }
    const dataRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!dataRes.ok) {
      logger.warn(`[telegram] photo download failed (${dataRes.status})`);
      return out;
    }
    const buf = Buffer.from(await dataRes.arrayBuffer());
    out.push({ data: buf.toString('base64'), mimeType: dataRes.headers.get('content-type') || 'image/jpeg' });
  } catch (err: any) {
    logger.warn(`[telegram] photo download error: ${err?.message}`);
  }
  return out;
}
