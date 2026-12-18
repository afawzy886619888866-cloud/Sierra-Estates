import 'server-only';

/**
 * NLP MEMORY SERVICE — Sierra Estates Closed-Loop Sales & Communication Brain
 * ────────────────────────────────────────────────────────────────────────────
 * Distills the real-deal customer chat corpus (5,880+ Closer Bot messages,
 * 6,298 inbound WhatsApp interactions) and the Egyptian Proptech NLP Playbook
 * into Super Broker Memory (broker_memory_entries) and SharedMemoryBus, and
 * provides instant runtime context injection for WhatsApp, OpenClaw, RAG, and
 * DeepSeek Harness cycles.
 */

import { sharedMemory } from '@sierra-estates/memory-engine';
import { soulRemember } from '@/lib/memory/broker-soul';
import { logger } from '@/lib/logger';

export interface NlpPlaybookRule {
  id: string;
  category: 'objection' | 'lifecycle' | 'lexicon' | 'tone' | 'demand';
  keywords: string[];
  title: string;
  content: string;
  importance: 3 | 4 | 5;
}

export const SIERRA_NLP_PLAYBOOK_RULES: readonly NlpPlaybookRule[] = [
  {
    id: 'nlp:tone:concierge',
    category: 'tone',
    keywords: ['greeting', 'اهلا', 'أهلا', 'مرحبا', 'السلام', 'صباح', 'مساء', 'hi', 'hello'],
    title: 'Egyptian High-End Concierge Tone & Salutations',
    content:
      'Use refined, respectful Egyptian Arabic (عامية راقية مهذبة ومحترفة) or confident executive English matching the client language. Use respectful titles (يا فندم / دكتور / باشمهندس) when known. Recommended openings: "أهلاً بحضرتك يا فندم 🌿", "مساء الخير دكتور 🤝". Never give vague pricing; state payment terms, installment status (خالصة أقساط أم تسهيلات), and maintenance deposit clearly.',
    importance: 5,
  },
  {
    id: 'nlp:lexicon:egyptian_proptech',
    category: 'lexicon',
    keywords: ['بحري', 'دبل فيس', 'فيو', 'جاردن', 'أوفر', 'اوفر', 'صيانة', 'اقساط', 'أقساط', 'تشطيب', 'سوبر لوكس', 'فوري', 'استلام'],
    title: 'Egyptian Proptech NLP Lexicon',
    content:
      'Canonical Egyptian real estate terms: بحري صريح = prime North-facing breeze; دبل فيس (Double Face) = dual open frontage; فيو مفتوح / جاردن فيو = unobstructed green landscape; استلام فوري = Ready to Move; خالصة أقساط = fully paid to developer with no remaining checks; وديعة الصيانة = maintenance deposit (always clarify if included or extra); الأوفر (Over Price) = premium above original developer contract; نصف تشطيب = Core & Shell; ألترا سوبر لوكس = ultra-luxury turnkey finish.',
    importance: 5,
  },
  {
    id: 'nlp:objection:price_high',
    category: 'objection',
    keywords: ['سعر', 'غالي', 'عالي', 'ميزانية', 'اكتر', 'كتير', 'expensive', 'budget', 'high', 'negotiate', 'تفاوض', 'بكام'],
    title: 'Objection 1 — Price Above Budget',
    content:
      'Strategy: Never apologize for or deny the price. Justify immediate value (ready-to-move, full AC/appliances, prime garden/lake view, proximity to mall/services), open a diplomatic negotiation window with the owner without over-promising, and offer 2 closer-budget alternatives in the same compound. Script: "مفهوم جداً يا فندم. السعر المطلوب للوحدة يعكس تميزها كونها استلام فوري وفيو مفتوح. تقديراً لاهتمامكم، يسعدني مراجعة المالك مباشرة بخصوص المرونة في السعر، وفي نفس الوقت جهزت لحضرتك بديلين ممتازين في نفس الكمبوند بميزانية أقرب لطلبك."',
    importance: 5,
  },
  {
    id: 'nlp:objection:rare_specs',
    category: 'objection',
    keywords: ['4 غرف', 'أربع غرف', 'نادر', 'مساحة كبيرة', 'فيلا مستقلة', 'standalone', '4 bedroom', 'rare'],
    title: 'Objection 2 — Rare Specifications (e.g. 4-Bedroom / Standalone)',
    content:
      'Strategy: Radical honesty builds 100% trust. Acknowledge rarity directly ("4 bedroom is very rare BTW, working on it directly with owners") and propose a smart immediate alternative (spacious 3BR + maid room) while prioritizing direct owner sourcing.',
    importance: 4,
  },
  {
    id: 'nlp:objection:currency_legal',
    category: 'objection',
    keywords: ['دولار', 'usd', 'dollar', 'تحويل', 'بنك', 'عقد', 'contract', 'receipt', 'ايصال', 'إيصال', 'قانوني', 'legal'],
    title: 'Objection 3 — Expat Payment, USD/EGP & Legal Receipts',
    content:
      'Strategy (learned from Lake View expat deals): Respond in confident, transparent English. Confirm fully documented contracts, official signed receipts for deposits/rent, official EGP/USD transfer coordination, and personal gate handover of contract and keys.',
    importance: 4,
  },
  {
    id: 'nlp:objection:floor_view',
    category: 'objection',
    keywords: ['أرضي', 'ارضي', 'جاردن', 'متكرر', 'دور', 'ground', 'garden', 'floor', 'view'],
    title: 'Objection 4 — Ground with Garden vs Upper Floor',
    content:
      'Strategy (learned from Uptown Cairo HNWI deals): Present neutral pros of each—Ground offers private garden & quiet family access; Upper/First offers panoramic open view, prime North breeze, and lower maintenance. Recommend a quick back-to-back on-site viewing of both.',
    importance: 4,
  },
  {
    id: 'nlp:objection:finishing_delay',
    category: 'objection',
    keywords: ['تشطيب', 'فنش', 'متأخر', 'امتى', 'جاهز', 'finishing', 'handover', 'ready'],
    title: 'Objection 5 — Finishing Stage & Handover Timeline',
    content:
      'Strategy (learned from Mivida engineering deals): Commit to a realistic timeline, reassure quality (ألترا سوبر لوكس), and offer a full video walkthrough within 48h once lighting/painting finishes before scheduling handover viewing.',
    importance: 4,
  },
  {
    id: 'nlp:lifecycle:pf_first_message_1',
    category: 'lifecycle',
    keywords: ['property finder', 'وحدة', 'متاحة', 'امتى', 'إمتى', 'تبدأ', 'availability', 'move in'],
    title: 'Property Finder / Specific Unit First Message — Part 1/2 (Availability & Move-In Timing)',
    content:
      'When a client inquires about a specific unit (e.g., Property Finder), send Message 1/2 as Laila from Sierra Estates. Arabic: "مساء الخير يا فندم، مع حضرتك ليلى من Sierra Estates. تم التواصل مع المالك للتأكيد إن الوحدة متاحة بإذن الله وهيتم الرد على حضرتك في أقرب وقت، وأستأذن حضرتك تقول لي حابب تبدأ من إمتى؟" English: "Good evening! This is Laila from Sierra Estates. We have reached out to the owner to confirm the unit\'s availability and will get back to you as soon as possible. May I also ask when you are looking to move in?"',
    importance: 5,
  },
  {
    id: 'nlp:lifecycle:pf_first_message_2',
    category: 'lifecycle',
    keywords: ['property finder', 'طلب', 'ريكوست', 'متاح', 'request', 'خصم', '25%', 'available', 'requirements'],
    title: 'Property Finder / Specific Unit First Message — Part 2/2 (Confirm Request, Available Units & 25% Link)',
    content:
      'Send Message 2/2 immediately (~45s) after Part 1 to confirm the client\'s exact request and send matching available units right away. Arabic: "وأستأذن حضرتك نأكد على تفاصيل الطلب اللي محتاجه بالضبط عشان نرسل لحضرتك الوحدات المتاحة المطابقة لطلبك فوراً، وكمان تقدر تسجل طلبك هنا: https://sierra-estates.net/ar/request وبتسجيلك هتاخد خصم 25% على عمولة الخدمة، والـ AI عندنا هيختار لك أفضل وحدة بأفضل قيمة في التجمع الخامس من مخزون مجمع بالتعاون مع أكتر من 300 شركة تسويق عقاري و1000 بروكر." English: "To send you the best available units matching your exact requirements right away, please confirm your request details—or submit them directly here: https://sierra-estates.net/request Registering on our page gives you a 25% discount on our service fee, and our AI will match you with the best-value unit across our shared New Cairo inventory from 300+ real estate agencies and 1,000+ freelance brokers."',
    importance: 5,
  },
  {
    id: 'nlp:lifecycle:whatsapp_sequence',
    category: 'lifecycle',
    keywords: ['خطوات', 'ابدا', 'ابدأ', 'first', 'next', 'script', 'شقة', 'فيلا', 'عايز', 'محتاج', 'looking'],
    title: 'Multi-Turn WhatsApp Sequence (Turn 1 -> Turn 6)',
    content:
      'Follow this exact progression: Turn 1 (Greeting): Welcome to Sierra Estates & ask Buy vs Rent + preferred compound. Turn 2 (Qualify): Ask bedrooms, budget, finishing/furnishing, timeline. Turn 3 (Present): Share 2-3 verified RAG options with unitCode, area, view, and exact price (no owner phones). Turn 4 (Objections): Handle price/rarity/floor/currency using real-deal scripts. Turn 5 (Gate Viewing): Confirm day/time, send GPS pin, meet at main gate. Turn 6 (Post-Viewing Close): Ask to proceed with reservation/contract or pivot to backup unit.',
    importance: 5,
  },
  {
    id: 'nlp:lifecycle:gate_and_closing',
    category: 'lifecycle',
    keywords: ['معاينة', 'موعد', 'بوابة', 'لوكيشن', 'location', 'gate', 'viewing', 'visit', 'حجز', 'عربون'],
    title: 'Deal Lifecycle — Gate Meeting & Post-Viewing Closing',
    content:
      'Gate Protocol: Confirm exact time, send exact GPS pin, and commit to meeting at the main compound gate. Post-Viewing Closing: Ask directly whether layout and location meet expectations to proceed with contract review and locking the unit with the owner, or pivot immediately to an alternative in the same project.',
    importance: 5,
  },
  {
    id: 'nlp:demand:top_compounds',
    category: 'demand',
    keywords: ['hyde park', 'fifth square', 'mivida', 'eastown', 'rehab', 'lake view', 'madinaty', 'villette', 'palm hills', 'uptown'],
    title: 'New Cairo Demand Distribution (6,298 Inbound Interactions)',
    content:
      'Top client demand compounds: Hyde Park (612), Fifth Square (508), Mivida (471), Eastown (203), Al Rehab (135), Lake View (131), CFC (97), Madinaty (95), Villette (92), Palm Hills (81). Split: Rent 2,589 | Buy/Sale 1,591 | General 2,118. Top types: Apartment (3,372), Villa (1,046), Townhouse (258), Penthouse (111), Duplex (103).',
    importance: 4,
  },
];

let seededInProcess = false;

/**
 * Retrieve relevant NLP scripts, idioms, and objection-handling guidance for a message.
 * Works deterministically in-memory even before DB seeding completes.
 */
export function getNlpPlaybookContext(query: string, maxRules = 3): string {
  const lower = (query || '').toLowerCase();
  const scored = SIERRA_NLP_PLAYBOOK_RULES.map((rule) => {
    let score = rule.category === 'tone' ? 1 : 0;
    for (const kw of rule.keywords) {
      if (lower.includes(kw.toLowerCase())) {
        score += 3;
      }
    }
    return { rule, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.rule.importance - a.rule.importance)
    .slice(0, maxRules);

  if (scored.length === 0) {
    const tone = SIERRA_NLP_PLAYBOOK_RULES[0];
    return `[NLP PLAYBOOK]\n- ${tone.title}: ${tone.content}`;
  }

  return `[NLP PLAYBOOK & OBJECTION SCRIPTS]\n${scored
    .map(({ rule }) => `- ${rule.title}: ${rule.content}`)
    .join('\n')}`;
}

/**
 * Seed the canonical NLP corpus & real-deal scripts into Super Broker Memory
 * (`broker_memory_entries`) and SharedMemoryBus so all RAG, Harness, OpenClaw,
 * and Closer cycles share the exact learnings. Idempotent per process + DB.
 */
export async function seedNlpCorpusToMemory(force = false): Promise<{
  ok: boolean;
  seededCount: number;
  rulesTotal: number;
}> {
  if (seededInProcess && !force) {
    return { ok: true, seededCount: 0, rulesTotal: SIERRA_NLP_PLAYBOOK_RULES.length };
  }

  let seededCount = 0;
  for (const rule of SIERRA_NLP_PLAYBOOK_RULES) {
    try {
      await soulRemember({
        kind: rule.category === 'lexicon' || rule.category === 'demand' ? 'fact' : 'insight',
        scope: 'global',
        agent: 'openclaw-nlp',
        subject: rule.id,
        content: `${rule.title}: ${rule.content}`,
        importance: rule.importance,
        confidence: 0.95,
        source: 'sierra-sales-closer-nlp-corpus',
        metadata: {
          category: rule.category,
          keywords: rule.keywords,
        },
      });
      seededCount++;
    } catch (err) {
      logger.warn(`[NlpMemoryService] soulRemember skipped for ${rule.id}:`, err instanceof Error ? err.message : String(err));
    }

    try {
      await sharedMemory.write(
        rule.id,
        {
          title: rule.title,
          category: rule.category,
          keywords: rule.keywords,
          content: rule.content,
        },
        { author: 'openclaw', tags: ['nlp', 'closer-scripts', rule.category] },
      );
    } catch {
      // SharedMemoryBus is best-effort
    }
  }

  seededInProcess = true;
  return {
    ok: seededCount > 0,
    seededCount,
    rulesTotal: SIERRA_NLP_PLAYBOOK_RULES.length,
  };
}
