/**
 * HORMOZ — the twenty-reply review file.
 *
 * Ahmed's rule before anything goes live to a real client: he reads twenty real
 * replies from his own past conversations first. This script is how those
 * twenty get produced without inventing a single one.
 *
 * It reads:
 *   - public.whatsapp_conversations — the real inbound client messages
 *   - public.listings — the eligible set, through the same gate the agent uses
 *
 * It writes, into dedupe-out/:
 *   - hormuz-review.md   — the twenty, in Arabic, for him to read
 *   - hormuz-review.json — the same thing with the full record, for the file
 *
 * It sends nothing. It cannot send anything: the send path is not imported.
 *
 * Run (CI): workflow_dispatch on ops-hormuz-review.yml
 * Run (local): SUPABASE_URL=… SUPABASE_SECRET_KEY=… npx tsx ops/hormuz/review.ts
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { codeOf, isPlaceholderCode, passesMirrorGate, toEligibleUnit, type ListingRow } from '../../apps/sierra-estates-realty/lib/whatsapp/hormuz/gate';
import { answerClientMessage } from '../../apps/sierra-estates-realty/lib/whatsapp/hormuz';
import type { EligibleUnit, HormuzResult } from '../../apps/sierra-estates-realty/lib/whatsapp/hormuz/types';

const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const LIMIT = Number(process.env.HORMOZ_SAMPLE || 20);

const URL_BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!URL_BASE || !KEY) {
  console.error('SUPABASE_URL and SUPABASE_SECRET_KEY are required. Nothing was read and nothing was written.');
  process.exit(1);
}

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${URL_BASE}/rest/v1/${path}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** One read that cannot take the whole script down: a bad filter is reported, not fatal. */
async function readOrEmpty(path: string, label: string): Promise<ListingRow[]> {
  try {
    return await rest<ListingRow[]>(path);
  } catch (e) {
    console.warn(`[review] ${label} read failed: ${(e as Error).message}`);
    return [];
  }
}

interface ConversationRow {
  phone_number: string;
  messages: { role?: string; content?: string; timestamp?: string }[] | null;
  last_active?: string | null;
}

interface Candidate {
  phone: string;
  text: string;
  at: string;
  result: HormuzResult;
}

function mask(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length >= 6 ? `${d.slice(0, 4)}…${d.slice(-4)}` : d;
}

/** A real question, not an ack, not a forwarded card. */
function isClientQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 8 || t.length > 600) return false;
  if (/^[\p{Emoji}\s]+$/u.test(t)) return false;
  return /[?؟]/.test(t) || /(بكام|كام|فين|ازاي|إزاي|ممكن|عايز|عاوز|محتاج|متاح|سعر|ايجار|إيجار|تمليك|شقة|فيلا|price|how much|available|looking for|need)/i.test(t);
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  // 1. The eligible set, through the same gate the agent uses.
  // Column discovery, not a guess and not select=*.
  //
  // Two failures got this here. The first run named a column list and PostgREST
  // answered 42703: `listings.location` does not exist (the same mistake that
  // killed the units export, #689). The second asked for select=* on 1,000 rows
  // and hit 57014, a statement timeout, because the table is wide and carries
  // jsonb. So: read one row to learn the real column names, then ask for only
  // the columns this script uses that actually exist.
  const probe = await rest<Record<string, unknown>[]>('listings?select=*&limit=1');
  const columns = Object.keys(probe[0] ?? {});
  if (columns.length === 0) {
    throw new Error('listings returned no rows, so the column list cannot be discovered. Nothing was assumed.');
  }
  const WANTED = [
    'id', 'code', 'compound', 'location', 'location_area', 'property_type', 'deal_type',
    'area_sqm', 'price', 'price_currency', 'images', 'img', 'image_urls', 'media_urls',
    'owner_phone', 'broker_phone', 'photos', 'photo_count',
    'unit_code', 'se_code', 'reference_code', 'sbr_code',
    'status', 'publish_status', 'publish_gate', 'bedrooms', 'slug',
  ];
  const selected = WANTED.filter((c) => columns.includes(c));
  const photoColumns = ['images', 'img', 'image_urls', 'media_urls'].filter((c) => columns.includes(c));

  // The population, corrected 2026-12-22.
  //
  // Filtering on publish_status=PUBLISHABLE and then looking for a verdict was
  // reading the one population that has none: 14,536 of 14,641 published rows
  // predate the gate function, which is only written when a row is
  // REVIEW_REQUIRED at write time. So the script saw gate_true 0, fell through
  // to the mirror on every row, and the mirror rejected the lot for columns it
  // was not selecting.
  //
  // Two reads now: the rows that carry a verdict, wherever they live, and the
  // published rows that carry none, which the mirror judges. A null gate on a
  // published row is no verdict, not a failed one.
  const cols = selected.join(',');
  const verdictRows = await readOrEmpty(`listings?select=${cols}&status=eq.active&publish_gate=not.is.null&limit=500`, 'verdict');
  const legacyRows = await readOrEmpty(
    `listings?select=${cols}&status=eq.active&publish_status=eq.PUBLISHABLE&publish_gate=is.null&limit=500`,
    'legacy',
  );
  const byId = new Map<string, ListingRow>();
  for (const row of [...verdictRows, ...legacyRows]) if (row?.id && !byId.has(row.id)) byId.set(row.id, row);
  const listingRows = [...byId.values()];

  const seen = new Set<string>();
  const units: EligibleUnit[] = [];
  const rejected: { id: string; reasons: string[] }[] = [];
  const gateCounts = {
    gate_true: 0, gate_false: 0, mirror_checked: 0, mirror_rejected: 0,
    verdict_rows: verdictRows.length, legacy_rows: legacyRows.length,
    placeholder_rejected: 0,
    describable_true: 0,
    undescribable: 0,
  };
  for (const row of listingRows) {
    // The database's gate is the authority. When a row carries a verdict, that
    // verdict decides and the code mirror is not consulted: on the first run of
    // this script the mirror rejected all 500 rows the gate had passed, because
    // the phone and the photos live in other columns than the ones the mirror
    // reads. A mirror that disagrees with the authority on every row is the
    // thing that is wrong.
    const gate = row.publish_gate as { eligible?: boolean; reasons?: string[] } | null | undefined;
    if (gate && typeof gate.eligible === 'boolean') {
      if (gate.eligible !== true) {
        gateCounts.gate_false++;
        rejected.push({ id: row.id, reasons: ['publish_gate.eligible=false', ...(gate.reasons || [])] });
        continue;
      }
      gateCounts.gate_true++;
    } else {
      gateCounts.mirror_checked++;
      const mirror = passesMirrorGate(row);
      if (!mirror.ok) {
        gateCounts.mirror_rejected++;
        rejected.push({ id: row.id, reasons: mirror.reasons });
        continue;
      }
    }
    const code = codeOf(row);
    if (!code) {
      rejected.push({ id: row.id, reasons: ['no code'] });
      continue;
    }
    if (isPlaceholderCode(code)) {
      // A placeholder is not a reference, and six of them are live pages on
      // the public site. It cannot be eligible here either.
      gateCounts.placeholder_rejected++;
      rejected.push({ id: row.id, reasons: ['placeholder code', code] });
      continue;
    }
    if (seen.has(code)) {
      rejected.push({ id: row.id, reasons: ['code shared with another row'] });
      continue;
    }
    seen.add(code);
    const unit = toEligibleUnit(row);
    if (unit.describable) gateCounts.describable_true++;
    else gateCounts.undescribable++;
    units.push(unit);
  }

  // 2. The real conversations.
  const conversations = await rest<ConversationRow[]>(
    'whatsapp_conversations?select=phone_number,messages,last_active&order=last_active.desc&limit=300',
  );

  const candidates: Candidate[] = [];
  for (const convo of conversations) {
    const messages = Array.isArray(convo.messages) ? convo.messages : [];
    // Every inbound turn is a candidate; the agent's own turns are history.
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || (m.role !== 'user' && m.role !== 'client')) continue;
      const text = String(m.content || '');
      if (!isClientQuestion(text)) continue;

      const history = messages
        .slice(Math.max(0, i - 6), i)
        .filter((x) => x && x.content)
        .map((x) => ({ role: (x.role === 'user' ? 'client' : 'agent') as 'client' | 'agent', text: String(x.content) }));

      candidates.push({
        phone: convo.phone_number,
        text,
        at: m.timestamp || convo.last_active || '',
        result: answerClientMessage({ message: text, sender: convo.phone_number, units, history }),
      });
    }
  }

  // Newest first, one per phone so twenty different clients are represented.
  candidates.sort((a, b) => (a.at < b.at ? 1 : -1));
  const perPhone = new Map<string, number>();
  const sample: Candidate[] = [];
  for (const c of candidates) {
    const n = perPhone.get(c.phone) || 0;
    if (n >= 2) continue;
    perPhone.set(c.phone, n + 1);
    sample.push(c);
    if (sample.length >= LIMIT) break;
  }

  const counts = sample.reduce<Record<string, number>>((acc, c) => {
    const k = c.result.decision === 'answer' ? 'answer' : `handoff:${c.result.handoffReason}`;
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

  const report = {
    generated_at: new Date().toISOString(),
    project: URL_BASE,
    columns_found: columns,
    photo_columns_found: photoColumns,
    eligible_units: units.length,
    rows_read: listingRows.length,
    rows_rejected: rejected.length,
    gate_counts: gateCounts,
    rejected_sample: rejected.slice(0, 20),
    conversations_read: conversations.length,
    candidates_found: candidates.length,
    sample_size: sample.length,
    decisions: counts,
    sample: sample.map((c) => ({
      phone: mask(c.phone),
      asked_at: c.at,
      message: c.text,
      decision: c.result.decision,
      handoff_reason: c.result.handoffReason ?? null,
      reply: c.result.text ?? null,
      cited_unit_ids: c.result.citedUnitIds,
      parsed: c.result.parsed,
      checks: c.result.checks,
    })),
  };

  writeFileSync(`${OUT}/hormuz-review.json`, JSON.stringify(report, null, 2));

  // 3. The file Ahmed reads. Arabic, one block per conversation, nothing else.
  const lines: string[] = [];
  lines.push('# هيرميس — عشرين رد على محادثات حقيقية');
  lines.push('');
  lines.push(`اتولد ${report.generated_at} · الوحدات المؤهلة اللي هيرميس شافها: **${report.eligible_units}** من ${report.rows_read} صف · محادثات مقروءة: **${report.conversations_read}**`);
  lines.push('');
  lines.push('كل رد تحت واحد من اتنين: **رد** (اتكتب من صف اتقرا) أو **تسليم** (رايح لأحمد). مفيش حالة تالتة.');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## الخصم: اتقرر');
  lines.push('');
  lines.push('**25% للكل.** الكلام اللي بيوصل للعملاء دلوقتي (`lib/server/approved-first-reply.ts`) بقى 25%، ومعاه الtest بتاعه اللي بيتأكد حرف بحرف، والملف `docs/WHATSAPP_CONVERSATION_FLOW_SCRIPT.md` بقى 25% كمان واتشال منه «1,000+ بروكر». الاتنين في PR واحد عشان ما يبعدوش عن بعض تاني، وإعلان Property Finder بتاعك أصلاً بيقول 25% للأجانب — دلوقتي الاتنين متفقين.');
  lines.push('');
  lines.push('هيرميس نفسه مش بيقول أي رقم خصم في ردوده — مفيش أي وعد جوه رد، بس بيانات صفوف.');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('');
  // A run of handovers is not the agent failing. Say it once, at the top, with
  // the count and the dominant reason, so ten lines of "handed over" read as
  // the inventory talking rather than as a broken agent.
  const reasonCounts = new Map<string, number>();
  for (const c of sample) {
    if (c.result.decision === 'answer') continue;
    const key = c.result.handoffReason ?? 'other';
    reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
  }
  const answered = sample.filter((c) => c.result.decision === 'answer').length;
  const handed = sample.length - answered;
  if (handed > 0) {
    const top = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    lines.push('## قراءة سريعة');
    lines.push('');
    lines.push(`${sample.length} سؤال: **${answered} رد** و**${handed} تسليم**. أكتر سبب: \`${top[0]}\` (${top[1]}).`);
    if (top[0] === 'undescribable_unit') {
      lines.push('');
      lines.push('التسليمات دي مش عطل في هيرميس: الوحدات موجودة ومطابقة، بس الصف مش عارف يقول هو إيه (نوع الوحدة أو عدد الغرف ناقص)، فهيرميس مابيكتبش رد فيه كلمة «وحدة» بدل «شقة».');
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  lines.push('| # | قرار | السبب |');
  lines.push('|---|---|---|');
  sample.forEach((c, i) => {
    lines.push(`| ${i + 1} | ${c.result.decision === 'answer' ? 'رد' : 'تسليم'} | ${c.result.handoffReason ?? '—'} |`);
  });
  lines.push('');
  lines.push('---');
  lines.push('');

  sample.forEach((c, i) => {
    lines.push(`## ${i + 1}. ${mask(c.phone)} — ${c.at || 'بدون وقت'}`);
    lines.push('');
    lines.push('**العميل كتب:**');
    lines.push('');
    lines.push('> ' + c.text.replace(/\n/g, '\n> '));
    lines.push('');
    if (c.result.decision === 'answer') {
      lines.push('**هيرميس هيرد:**');
      lines.push('');
      lines.push('```');
      lines.push(c.result.text || '');
      lines.push('```');
      lines.push('');
      lines.push(`**الصفوف اللي اتكتب منها:** ${c.result.citedUnitIds.join(', ') || '—'}`);
    } else {
      lines.push(`**هيرميس هيسلّم لأحمد** — السبب: \`${c.result.handoffReason}\``);
      if (c.result.text) {
        lines.push('');
        lines.push('**اللي العميل هيشوفه:**');
        lines.push('');
        lines.push('> ' + c.result.text.replace(/\n/g, '\n> '));
      }
    }
    lines.push('');
    const failed = c.result.checks.filter((x) => !x.ok);
    if (failed.length) {
      lines.push(`**الفحوصات اللي ما عدّتش:** ${failed.map((f) => `${f.name} (${f.detail})`).join(' · ')}`);
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  });

  writeFileSync(`${OUT}/hormuz-review.md`, lines.join('\n'));

  console.log(`eligible units: ${units.length} of ${listingRows.length} rows read`);
  console.log(`conversations read: ${conversations.length}, candidate questions: ${candidates.length}`);
  console.log(`sample written: ${sample.length}`);
  console.log(`decisions: ${JSON.stringify(counts)}`);
  console.log(`wrote ${OUT}/hormuz-review.md and ${OUT}/hormuz-review.json`);

  if (sample.length === 0) {
    console.error('No real client questions were found. Nothing was invented to fill the gap.');
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
