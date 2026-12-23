import { listRecords } from '@sierra-estates/db';

/**
 * agents-office.ts — who is actually working for him.
 *
 * Owner direction 2026-12-23, 22:09: "i want also ... tasks we are follow up
 * with preffered to be in agents and bots office". He has ADHD and forgets what
 * he set running, so this file answers one question with evidence: for every
 * agent and every bot the console knows about, when did it last do anything,
 * and is it alive.
 *
 * WHERE THE FACTS COME FROM (no invented status, ever)
 *   · agents_registry  — the agent personas, their own status and last pulse.
 *   · system_status    — one document per bot, written by the bot itself
 *                        (status, lastPulse, lastError). A bot with no document
 *                        is unregistered, not "healthy".
 *   · bot_runs         — the execution ledger. This is the only source that can
 *                        say a run happened and what it produced; a bot whose
 *                        status says "active" but has no ledger row has been
 *                        claiming, not working. The console learned that lesson
 *                        on 2026-12-22, which is why the ledger is read here.
 *
 * A read that fails marks the ledger unavailable and says so; it never renders
 * as "never ran".
 */

export type Health = 'working' | 'idle' | 'stale' | 'dead' | 'retired';

export interface OfficeRow {
  id: string;
  name: string;
  kind: 'agent' | 'bot';
  /** What it is responsible for, in his words, both languages. */
  dutyEn: string;
  dutyAr: string;
  health: Health;
  /** Last time the thing itself said it was alive (its own pulse). */
  lastSeen: string | null;
  /** Last time the ledger recorded an execution. */
  lastRun: string | null;
  lastResult: 'ok' | 'failed' | null;
  runs: number | null;
  failures: number | null;
  /** Why it is in the state it is in, when the record says. */
  noteEn: string | null;
  noteAr: string | null;
}

export interface OfficeData {
  generatedAt: string;
  agents: OfficeRow[];
  bots: OfficeRow[];
  ledger: { available: boolean; rows: number; lastRunAt: string | null };
  counts: { agents: number; bots: number; working: number; idle: number; stale: number; dead: number; retired: number };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * What each bot is for. This is editorial copy about a real row — it never
 * invents a bot that does not exist and never claims one is running. A bot that
 * is not in this map is shown by its id, because a name nobody wrote is better
 * than a name nobody can verify.
 */
const BOT_DUTY: Record<string, { en: string; ar: string }> = {
  'memory-engine-bot': {
    en: 'Splits the owner-contact book across the WhatsApp lines and keeps the outreach ledger from repeating itself.',
    ar: 'بيقسّم دفتر أرقام الملاك على خطوط واتساب، وبيمنع تكرار نفس الرسالة لنفس الرقم.',
  },
  'paced-outreach-bot': {
    en: 'Sends owner and broker outreach at a human pace so a line does not get flagged.',
    ar: 'بيبعت رسايل الملاك والبروكرز بسرعة طبيعية عشان الخط مايتقفلش.',
  },
  'scribe-guardian': {
    en: 'Watches the writing pipeline and reports when a document or a message fails.',
    ar: 'بيراقب خط الكتابة، وبيبلّغ لما مستند أو رسالة تفشل.',
  },
  'curator-guardian': {
    en: 'Watches the curation and media pipeline for units.',
    ar: 'بيراقب خط التنقية والصور بتاع الوحدات.',
  },
  'atlas-sync-guardian': {
    en: 'Watches the map and compound atlas sync.',
    ar: 'بيراقب مزامنة الخريطة وأطلس الكومباوندز.',
  },
  'antigravity-closer-guardian': {
    en: 'Watches the closer pipeline that turns a lead into a deal.',
    ar: 'بيراقب خط الإقفال اللي بيحوّل العميل لصفقة.',
  },
  'ops-watchdog': {
    en: 'The general watchdog: reports when the fleet stops reporting.',
    ar: 'الحارس العام: بيبلّغ لما الأسطول كله يبطل يبلّغ.',
  },
  'whatsapp-agent': {
    en: 'The old WhatsApp answering bot. Retired on the owner’s order on 22 Dec.',
    ar: 'بوت واتساب القديم للرد. اتقفل بأمر المالك في ٢٢ ديسمبر.',
  },
  'liela-bot': {
    en: 'The old Arabic sales persona on WhatsApp. Retired.',
    ar: 'شخصية البيع العربية القديمة على واتساب. متقفلة.',
  },
  'whatsapp-scraper': {
    en: 'Reads broker groups for new units. Retired as a bot; the scraper app still pulses.',
    ar: 'بيقرا جروبات البروكرز عشان يلاقي وحدات جديدة. اتقفل كبوت، بس تطبيق السكرابر لسه شغال.',
  },
  'n8n-orchestrator': {
    en: 'The old n8n flow runner. Retired.',
    ar: 'مشغّل n8n القديم. متقفل.',
  },
  'scribe-agent': { en: 'Wrote documents and listings copy. Retired.', ar: 'كان بيكتب المستندات ونصوص الوحدات. متقفل.' },
  'curator-agent': { en: 'Curated unit media and data. Retired.', ar: 'كان بينقّي صور وبيانات الوحدات. متقفل.' },
  'closer-agent': { en: 'Ran the deal-closing flow. Retired.', ar: 'كان بيدير خط إقفال الصفقات. متقفل.' },
  'matchmaker-agent': { en: 'Matched leads to units. Retired.', ar: 'كان بيطابق العملاء على الوحدات. متقفل.' },
  'property-finder-bot': { en: 'Pushed and pulled Property Finder listings. Retired.', ar: 'كان بيطلع وينزّل وحدات Property Finder. متقفل.' },
  'mass-blast-bot': { en: 'Bulk WhatsApp blasts. Retired.', ar: 'رسايل واتساب جماعية. متقفل.' },
  'whatsapp_node': {
    en: 'The WhatsApp line itself — it pulses every minute when the phone is connected.',
    ar: 'خط الواتساب نفسه — بيبعت نبضة كل دقيقة لما التليفون متصل.',
  },
};

/** What each agent persona is for, by its registry id. */
const AGENT_DUTY: Record<string, { en: string; ar: string }> = {
  'whatsapp-scraper': {
    en: 'Live broker-group lead ingestion.',
    ar: 'سحب الليدز من جروبات البروكرز لحظة بلحظة.',
  },
  'remote-mcp-gateway': {
    en: 'The door Claude and remote tools come in through.',
    ar: 'الباب اللي كلود والأدوات البعيدة بتدخل منه.',
  },
  'agent-site-frontend': { en: 'Works the public site.', ar: 'بيشتغل على الموقع العام.' },
  'agent-admin-console': { en: 'Works the admin console.', ar: 'بيشتغل على لوحة الأدمن.' },
  'agent-automation': { en: 'Works the automations.', ar: 'بيشتغل على الأتمتة.' },
  'agent-analytics': { en: 'Works the numbers.', ar: 'بيشتغل على الأرقام.' },
  'agent-data-core': { en: 'Works the data layer.', ar: 'بيشتغل على طبقة البيانات.' },
  'agent-listings-growth': { en: 'Works listing growth.', ar: 'بيشتغل على نمو الوحدات.' },
  'agent-whatsapp-channel': { en: 'Works the WhatsApp channel.', ar: 'بيشتغل على قناة واتساب.' },
};

function healthOf(status: string | null, lastSeen: string | null, now: number): Health {
  const s = (status ?? '').toLowerCase();
  if (s === 'retired' || s === 'disabled' || s === 'offline' || s === 'unregistered') return 'retired';
  if (!lastSeen) return 'dead';
  const at = Date.parse(lastSeen);
  if (!Number.isFinite(at)) return 'dead';
  const age = now - at;
  if (age <= DAY) return 'working';
  if (age <= 7 * DAY) return 'idle';
  if (age <= 30 * DAY) return 'stale';
  return 'dead';
}

interface RunSummary {
  total: number;
  failures: number;
  lastRunAt: string | null;
  lastStatus: string | null;
}

function summariseRuns(rows: Record<string, unknown>[]): Map<string, RunSummary> {
  const map = new Map<string, RunSummary>();
  for (const row of rows) {
    const name = String(row.botName ?? row.bot_name ?? '');
    if (!name) continue;
    const status = String(row.status ?? '');
    const at = String(row.lastRunAt ?? row.last_run_at ?? row.createdAt ?? row.created_at ?? '');
    const current = map.get(name) ?? { total: 0, failures: 0, lastRunAt: null, lastStatus: null };
    current.total += 1;
    if (status && status !== 'ok' && status !== 'success') current.failures += 1;
    if (at && (!current.lastRunAt || Date.parse(at) > Date.parse(current.lastRunAt))) {
      current.lastRunAt = at;
      current.lastStatus = status || null;
    }
    map.set(name, current);
  }
  return map;
}

export async function loadOffice(now: Date = new Date()): Promise<OfficeData> {
  const nowMs = now.getTime();

  let agentRows: Record<string, unknown>[] = [];
  let statusRows: Record<string, unknown>[] = [];
  let runRows: Record<string, unknown>[] = [];
  let ledgerAvailable = true;

  try {
    agentRows = (await listRecords('agents_registry', { limit: 200 })) as unknown as Record<string, unknown>[];
  } catch {
    agentRows = [];
  }

  try {
    statusRows = (await listRecords('system_status', { limit: 300 })) as unknown as Record<string, unknown>[];
  } catch {
    statusRows = [];
  }

  try {
    runRows = (await listRecords('bot_runs', {
      select: 'botName,status,taskType,lastRunAt,createdAt',
      limit: 200,
      orderBy: { column: 'createdAt', ascending: false },
    })) as unknown as Record<string, unknown>[];
  } catch {
    ledgerAvailable = false;
    runRows = [];
  }

  const runs = summariseRuns(runRows);
  const statusById = new Map(statusRows.map((row) => [String(row.id ?? ''), row]));

  const agents: OfficeRow[] = agentRows.map((row) => {
    const id = String(row.id ?? '');
    const duty = AGENT_DUTY[id];
    const lastSeen = row.lastPulse ? String(row.lastPulse) : row.updatedAt ? String(row.updatedAt) : null;
    const run = runs.get(id);
    return {
      id,
      name: String(row.name ?? id),
      kind: 'agent',
      dutyEn: duty?.en ?? String(row.desc ?? 'No description recorded.'),
      dutyAr: duty?.ar ?? String(row.desc ?? 'مفيش وصف مسجّل.'),
      health: healthOf(row.status ? String(row.status) : null, lastSeen, nowMs),
      lastSeen,
      lastRun: run?.lastRunAt ?? null,
      lastResult: run ? (run.failures > 0 && run.lastStatus !== 'ok' ? 'failed' : 'ok') : null,
      runs: run?.total ?? null,
      failures: run?.failures ?? null,
      noteEn: row.lastError ? String(row.lastError) : null,
      noteAr: row.lastError ? String(row.lastError) : null,
    };
  });

  const botIds = new Set<string>(Object.keys(BOT_DUTY));
  for (const row of statusRows) {
    const id = String(row.id ?? '');
    if (id) botIds.add(id);
  }

  const bots: OfficeRow[] = Array.from(botIds).map((id) => {
    const row = statusById.get(id);
    const duty = BOT_DUTY[id];
    const status = row ? String(row.status ?? 'unknown') : 'unregistered';
    const lastSeen = row?.lastPulse ? String(row.lastPulse) : null;
    const run = runs.get(id);
    return {
      id,
      name: id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
      kind: 'bot',
      dutyEn: duty?.en ?? 'No description recorded for this bot.',
      dutyAr: duty?.ar ?? 'مفيش وصف مسجّل للبوت ده.',
      health: healthOf(status, lastSeen, nowMs),
      lastSeen,
      lastRun: run?.lastRunAt ?? null,
      lastResult: run ? (run.failures > 0 && run.lastStatus !== 'ok' ? 'failed' : 'ok') : null,
      runs: run?.total ?? null,
      failures: run?.failures ?? null,
      noteEn: row?.lastError ? String(row.lastError) : null,
      noteAr: row?.lastError ? String(row.lastError) : null,
    };
  });

  const order: Health[] = ['dead', 'stale', 'idle', 'working', 'retired'];
  const sort = (a: OfficeRow, b: OfficeRow) =>
    order.indexOf(a.health) - order.indexOf(b.health) ||
    Date.parse(b.lastSeen ?? '1970-01-01') - Date.parse(a.lastSeen ?? '1970-01-01');

  agents.sort(sort);
  bots.sort(sort);

  const all = [...agents, ...bots];
  const count = (h: Health) => all.filter((row) => row.health === h).length;
  const lastRunAt = runRows
    .map((row) => String(row.lastRunAt ?? row.last_run_at ?? row.createdAt ?? row.created_at ?? ''))
    .filter(Boolean)
    .sort()
    .pop() ?? null;

  return {
    generatedAt: now.toISOString(),
    agents,
    bots,
    ledger: { available: ledgerAvailable, rows: runRows.length, lastRunAt: lastRunAt ?? null },
    counts: {
      agents: agents.length,
      bots: bots.length,
      working: count('working'),
      idle: count('idle'),
      stale: count('stale'),
      dead: count('dead'),
      retired: count('retired'),
    },
  };
}
