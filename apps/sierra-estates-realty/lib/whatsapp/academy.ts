import 'server-only';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import { normalizePhoneCanonical, isOptedOut } from './opt-out';

/**
 * Layla Bilingual Academy (ليلى — الأكاديمية ثنائية اللغة) — server library.
 * ────────────────────────────────────────────────────────────────────────────
 * A progressive, bilingual (EN/AR) WhatsApp education track for buyer leads:
 * 8 short lessons, one per Cairo day, delivered by the workflow-23 runner
 * THROUGH public.whatsapp_queue (purpose 'layla-academy') so the proven
 * workflow-10 dispatcher performs every send inside the Cairo 10-20 window
 * and re-checks the STRICT opt-out guard. This library never sends anything
 * directly; it exposes the curriculum (versioned seed + Supabase) and the
 * enrollment mutations the admin Academy view uses.
 *
 * Tables (migration 20261122_057):
 *   layla_academy_lessons      seeded from LAYLA_ACADEMY_SEED below
 *   layla_academy_enrollments  phone_normalized = canonical digits (opt_out format)
 *   layla_academy_lesson_sends audit of every enqueue
 */

export type LaylaAcademyLanguage = 'ar' | 'en';

export type LaylaAcademyEnrollmentStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'opted_out'
  | 'cancelled';

export interface LaylaAcademyLesson {
  lesson_no: number;
  slug: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  is_active?: boolean;
}

export interface LaylaAcademyEnrollment {
  id: string;
  phone_normalized: string;
  phone_e164: string | null;
  language: LaylaAcademyLanguage;
  status: LaylaAcademyEnrollmentStatus;
  current_lesson_no: number;
  next_send_at: string;
  last_inbound_at: string | null;
  completed_at: string | null;
  source: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export const LAYLA_ACADEMY_MAX_LESSON_CHARS = 1200;
export const LAYLA_ACADEMY_EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/u;

export const LAYLA_ACADEMY_SEED: LaylaAcademyLesson[] = [
  {
    lesson_no: 1,
    slug: 'welcome_how_it_works',
    title_en: 'Welcome — how the Academy works',
    title_ar: 'أهلاً بيك — إزاي الأكاديمية بتشتغل',
    body_en:
      'Welcome to the Sierra Estates Academy. Over the coming days Layla will send you 8 short lessons, one per day, explaining step by step how buying a home in New Cairo works: off-plan vs ready units, payment plans, finishing levels, service fees, delivery and handover, renting, ROI thinking, and the final paperwork. Each lesson is one short message you can read at your own pace. If any lesson opens a question in your mind, just reply here and Layla will answer, or set a call with a human advisor. If you prefer not to continue receiving these lessons, reply with the word stop and they end immediately.',
    body_ar:
      'أهلاً بحضرتك في أكاديمية سييرا إستيتس. خلال الأيام الجاية هتبعت ليلى لحضرتك ٨ دروس قصيرة، درس واحد كل يوم، نشرح فيها خطوة بخطوة إزاي تشتري وحدة في التجمع الخامس والقاهرة الجديدة: الفرق بين وحدات ما قبل الاستلام والوحدات الجاهزة، أنظمة السداد والتقسيط، مستويات التشطيب، رسوم الخدمات، التسليم والاستلام، الإيجار، التفكير في العائد، وخطوة التعاقد الأخيرة. كل درس رسالة واحدة قصيرة تقرأها في وقتك. ولو أي درس فتح في بالك سؤال، رد عادي هنا وليلى تجاوبك أو تحدد لك مكالمة مع مستشار بشري متخصص. ولو مش راغب في استكمال الدروس، أستأذنك تبعت كلمة إلغاء وهنوقف فوراً.',
  },
  {
    lesson_no: 2,
    slug: 'offplan_vs_ready',
    title_en: 'Off-plan vs ready units',
    title_ar: 'وحدات ما قبل الاستلام مقابل الوحدات الجاهزة',
    body_en:
      'Lesson 2 — Off-plan or ready? An off-plan unit (still under construction) usually offers a longer payment schedule spread across the construction years, and you get to lock your finishing choices early; the trade-off is waiting until delivery. A ready unit is delivered immediately or within months, and being able to walk the actual unit before committing removes most surprises; the trade-off is that payment is usually concentrated upfront. Neither option is universally better — it follows your timeline: if you need to move in this year, ready or near-delivery usually fits better; if your horizon is longer, off-plan opens a wider choice of compounds and unit types. Ask Layla for live examples of both categories in any compound you are considering.',
    body_ar:
      'الدرس ٢ — ما قبل الاستلام ولا جاهزة؟ وحدة ما قبل الاستلام (تحت الإنشاء) بتقدم غالباً جدول سداد أطول ممتد على سنوات الإنشاء، وبتقدر تحدد اختيارات التشطيب من بدري؛ ومقابل ده بتستنى لحد التسليم. الوحدة الجاهزة بتستلم فوراً أو خلال شهور، وقدرت تشوف الوحدة بنفسك قبل الالتزام بتحذف معظم المفاجآت؛ ومقابل ده السداد بيتركز في وقت أقصر. مفيش خيار أحسن بشكل مطلق — الاختيار بيمشي مع جدولك: لو محتاج تسكن السنة دي، الجاهزة أو قريبة التسليم عادةً أنسب؛ لو خطتك أطول، ما قبل الاستلام بيفتح لك اختيارات أوسع من الكمباوندات وأنواع الوحدات. اسأل ليلى عن أمثلة حقيقية من النوعين في أي كمباوند بتفكر فيه.',
  },
  {
    lesson_no: 3,
    slug: 'payment_plans',
    title_en: 'Payment plans — how developers structure them',
    title_ar: 'أنظمة السداد — إزاي المطوّرين بيبرمجوها',
    body_en:
      'Lesson 3 — Payment plans. In New Cairo, developers commonly structure the price as a booking/down payment followed by installments spread across the construction years — quarterly or seasonal installments are the common shapes. Three practical notes: first, the plan is set per developer and per project, so two compounds side by side can offer very different structures; second, advertised prices can be tied to a specific plan, so the plan and the price must be read together; third, early phases of a project usually carry the most flexible plans because the developer is financing construction through sales. Every compound updates its plans from time to time — ask Layla for the current plan of any specific compound and she will pull it for you.',
    body_ar:
      'الدرس ٣ — أنظمة السداد. في القاهرة الجديدة، المطوّرين بيبرمجوا السعر غالباً كدفعة حجز أو مقدم، وبعدها أقساط ممتدة على سنوات الإنشاء — سنوية أو ربع سنوية هي الصيغ الشائعة. وثلاث ملاحظات عملية: أولاً، النظام بيحدده المطوّر والمشروع نفسه، فكمباوندين جنب بعض ممكن يقدموا هياكل مختلفة تماماً؛ ثانياً، السعر المعلن أحياناً مرتبط بنظام سداد محدد، فلازم تقرأ السعر والنظام مع بعض؛ ثالثاً، المراحل الأولى من المشروع عادةً بيكون فيها النظام أكثر مرونة لأن المطوّر بيموّل الإنشاء من البيع. وكل كمباوند بيحدّث أنظمته من وقت لآخر — اسأل ليلى عن نظام السداد الحالي في أي كمباوند محدد وهييجيبلك آخر تحديث.',
  },
  {
    lesson_no: 4,
    slug: 'finishing_levels',
    title_en: 'Finishing levels — core & shell, semi, fully finished',
    title_ar: 'مستويات التشطيب — عالحجر، نتشطيب، تشطيب كامل',
    body_en:
      'Lesson 4 — Finishing levels. Core & shell means the unit is delivered as structure and walls: you handle everything from plumbing and electricity to paints and kitchens — maximum freedom, more time and supervision. Semi-finished adds the base layer (bathrooms, flooring base, internal doors) and you complete the decorative layer. Fully finished is turn-key: flooring, painting, bathrooms and kitchens are done, and furniture is the remaining step. Off-plan units in New Cairo are offered at different levels depending on the project, and resale units vary widely. The right level depends on your time and how much you want to supervise — ask Layla which finishing level each compound on your shortlist delivers.',
    body_ar:
      'الدرس ٤ — مستويات التشطيب. العالحجر (كور آند شيل) معناها إن الوحدة بتستلم كإنشاء وحوائط: من تجهيزات السباكة والكهرباء للدهانات والمطبخ كل ده عليك — حرية كاملة مقابل وقت وإشراف أكتر. النتشطيب بيضيف الطبقة الأساسية (حمامات، أرضيات، أبواب داخلية) وتكمل الطبقة التجميلية بنفسك. والتشطيب الكامل تسليم مفاتيح: أرضيات ودهانات وحمامات ومطابخ جاهزة، ويتبقى الأثاث فقط. وحدات ما قبل الاستلام في القاهرة الجديدة بتتقدم بمستويات مختلفة حسب المشروع، ووحدات إعادة البيع بتتفاوت بشكل كبير. المستوى الأنسب بيتحدد بوقتك وحجم الإشراف اللي تحب تتحمله — اسأل ليلى عن مستوى التشطيب في كل كمباوند من قائمتك.',
  },
  {
    lesson_no: 5,
    slug: 'service_fees',
    title_en: 'Compound service fees — what they actually cover',
    title_ar: 'رسوم خدمات الكمباوند — بتغطي إيه بالظبط',
    body_en:
      'Lesson 5 — Service fees. Living in a managed compound carries an ongoing service fee, and it is worth understanding what it buys before you commit: 24/7 security and gated access, landscaping and green areas upkeep, roads and lighting, swimming pools and clubhouse maintenance, waste management, and the professional management company that keeps all of it running. The fee is usually set per meter of your unit and varies from compound to compound with the level of facilities and management. A well-run compound protects the long-term value of your unit as much as the construction itself does. Ask Layla about the service fee structure of any specific compound and what it includes.',
    body_ar:
      'الدرس ٥ — رسوم الخدمات. السكن في كمباوند مُدار فيه رسوم خدمة مستمرة، ومهم تفهم هيشتري بيه إيه قبل الالتزام: أمن على مدار الساعة ودخول محكم، عناية بالمساحات الخضراء، طرق وإضاءة، صيانة المسابح والنادي، إدارة النفايات، وشركة إدارة محترفة بتخلي كل ده شغال. الرسمة بتتحدد عادةً لكل متر من وحدتك وبتختلف من كمباوند لكمباوند حسب مستوى المرافق والإدارة. والكمباوند المدار كويس بيحافظ على قيمة وحدتك على المدى الطويل بنفس قدر الإنشاء الجيد. اسأل ليلى عن هيكل رسوم الخدمات في أي كمباوند محدد وبتشمل إيه.',
  },
  {
    lesson_no: 6,
    slug: 'delivery_handover',
    title_en: 'Delivery & handover — dates, snagging, meters',
    title_ar: 'التسليم والاستلام — المواعيد والمعاينة والعدادات',
    body_en:
      'Lesson 6 — Delivery and handover. The delivery date in your contract is a commitment with a defined window, and serious developers communicate any schedule updates formally. Before receiving keys, walk the unit in a snagging visit: a checklist inspection of walls, floors, plumbing, electricity, windows and doors so defects are logged and fixed before handover, not after payment completion. Handover also includes practical transfers — electricity and water meters to your name, community registration, and collecting the warranty documents. If you have a unit on your shortlist, ask Layla to follow up its construction progress and delivery timeline so you can plan your move with realistic dates.',
    body_ar:
      'الدرس ٦ — التسليم والاستلام. ميعاد التسليم في العقد التزام محدد بمدة واضحة، والمطوّرين الجادين بيبلغوا أي تحديث في الجدول رسمياً. قبل استلام المفاتيح، اعمل زيارة معاينة وتدقيق (سناجينج): مراجعة ب checklist للحوائط والأرضيات والسباكة والكهرباء والشبابيك والأبواب عشان أي ملاحظة تتسجل وتصلح قبل الاستلام مش بعده. والاستلام بيشمل خطوات عملية كمان: نقل عدادات الكهرباء والمياه لاسمك، تسجيلك بسجل الوحدة في الكمباوند، واستلام مستندات الضمانات. ولو عندك وحدة في قائمة التفكير، اطلب من ليلى تتابع تقدم الإنشاء وجدول التسليم عشان تخطط سكنك بمواعيد واقعية.',
  },
  {
    lesson_no: 7,
    slug: 'roi_thinking',
    title_en: 'ROI thinking — what actually drives value',
    title_ar: 'التفكير في العائد — إيه اللي بيصنع القيمة فعلاً',
    body_en:
      'Lesson 7 — ROI thinking. Whether your unit is for living, renting, or both, the same factors drive its value: the compound brand and its amenities (a well-managed clubhouse and green core keep demand high), the location axis (proximity to the New Capital, airports and main roads), management quality, finishing level, and the payment structure you negotiated at purchase. A unit bought on a strong plan in a well-run compound tends to hold value through slow markets. On sierra-estates.net you will find an installment calculator and an ROI calculator to model scenarios for any unit you shortlist — and Layla can walk you through a rental view for specific compounds when you ask.',
    body_ar:
      'الدرس ٧ — التفكير في العائد. سواء وحدتك للسكن أو للايجار أو للاثنين مع بعض، نفس العوامل هي اللي بتصنع قيمتها: اسم الكمباوند ومرافقه (نادي مُدار كويس وقلب أخضر بيحافظ على الطلب)، محور الموقع (القرب من العاصمة الإدارية والمطارات والمحاور الرئيسية)، جودة الإدارة، مستوى التشطيب، ونظام السداد اللي اتفقت عليه وقت الشراء. الوحدة اللي بتتشترى بنظام سداد قوي في كمباوند مدار كويس بتميل للاحتفاظ بقيمتها في الأسواق البطيئة. وفي موقع sierra-estates.net هتلاقي حاسبة التقسيط وحاسبة العائد لتجرب سيناريوهات على أي وحدة بتختصرها — وليلى تقدر تشرح لك نظرة الإيجار لكمباوندات محددة لما تسأل.',
  },
  {
    lesson_no: 8,
    slug: 'due_diligence_reservation',
    title_en: 'Due diligence & reservation — the final checklist',
    title_ar: 'الفحص قبل التعاقد والحجز — القائمة الأخيرة',
    body_en:
      'Lesson 8 — Due diligence and reservation, the final step. Before signing: verify the developer track record (delivered projects, not just announced ones), compare the unit price against the developer current price list, read the contract for delivery date, delay penalties and the finishing specification annexes, and confirm the payment plan in writing. Reservation then follows a short path: unit hold, contract signing, and payment schedule activation — usually completed within days, not weeks. You never have to do this alone: reply to any lesson here and Layla will arrange a viewing or a call with a Sierra Estates advisor who walks the checklist with you, unit by unit. That is the whole Academy — good hunting, and welcome to New Cairo.',
    body_ar:
      'الدرس ٨ — الفحص قبل التعاقد والحجز، الخطوة الأخيرة. قبل التوقيع: راجع سجل المطوّر (المشاريع المسلّمة فعلاً، مش المعلنة فقط)، وقارن سعر الوحدة بآخر قائمة أسعار للمطوّر، واقرأ في العقد ميعاد التسليم وغرامات التأخير وملاحق مواصفات التشطيب، وثبّت نظام السداد كتابةً. وبعدها الحجز بيمشي في مسار قصير: تعليق الوحدة، التوقيع، وتفعيل جدول السداد — غالباً بأيام مش أسابيع. ومش محتاج تعمل ده لوحدك أبداً: رد على أي درس هنا وليلى تحدد لك معاينة أو مكالمة مع مستشار سييرا إستيتس يمشي معاك القائمة وحدة وحدة. دي كانت أكاديميتنا كاملة — وشكراً لوقتك، وأهلاً بحضرتك في القاهرة الجديدة.',
  },
];

function safeSupabase() {
  try {
    const isMock = Boolean(
      (getSupabaseAdmin as unknown as { _isMockFunction?: boolean })?._isMockFunction,
    );
    if (!isMock) {
      const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
      if (
        !url ||
        !key ||
        /^(test-service-role-key|test-anon-key|undefined|null)$/i.test(key) ||
        /example\.supabase\.co/i.test(url)
      ) {
        return null;
      }
    }
    if (typeof isSupabaseAdminConfigured === 'function' && !isSupabaseAdminConfigured()) {
      return null;
    }
    const sb = getSupabaseAdmin();
    if (!sb || typeof sb.from !== 'function') return null;
    return sb;
  } catch {
    return null;
  }
}

/** Curriculum: Supabase `layla_academy_lessons` first, versioned seed fallback. */
export async function loadAcademyCurriculum(): Promise<{
  lessons: LaylaAcademyLesson[];
  source: 'supabase' | 'seed';
}> {
  const sb = safeSupabase();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('layla_academy_lessons')
        .select('lesson_no, slug, title_en, title_ar, body_en, body_ar, is_active')
        .order('lesson_no', { ascending: true })
        .limit(50);
      if (!error && Array.isArray(data) && data.length > 0) {
        return { lessons: data as LaylaAcademyLesson[], source: 'supabase' };
      }
    } catch {
      // fall through to seed
    }
  }
  return { lessons: LAYLA_ACADEMY_SEED, source: 'seed' };
}

/** Active enrollments + recent history for the admin Academy view. */
export async function listAcademyEnrollments(limit = 200): Promise<LaylaAcademyEnrollment[]> {
  const sb = safeSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb
      .from('layla_academy_enrollments')
      .select(
        'id, phone_normalized, phone_e164, language, status, current_lesson_no, next_send_at, last_inbound_at, completed_at, source, notes, created_at, updated_at',
      )
      .order('updated_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];
    return data as LaylaAcademyEnrollment[];
  } catch {
    return [];
  }
}

export interface AcademyEnrollResult {
  ok: boolean;
  error?: string;
  enrollment?: LaylaAcademyEnrollment;
}

/**
 * Enroll one contact (canonical phone). HARD gate: a contact in the strict
 * opt-out registry is refused with 409 semantics — the Academy never contacts
 * anyone on the do-not-contact list, even by admin request.
 */
export async function enrollAcademyContact(input: {
  phone: string;
  language?: LaylaAcademyLanguage;
  phone_e164?: string | null;
  source?: string;
  notes?: string;
}): Promise<AcademyEnrollResult> {
  const normalized = normalizePhoneCanonical(input.phone);
  if (!normalized) {
    return { ok: false, error: 'A valid phone number is required' };
  }
  const language: LaylaAcademyLanguage = input.language === 'en' ? 'en' : 'ar';

  const optedOut = await isOptedOut(normalized).catch(() => false);
  if (optedOut) {
    return { ok: false, error: 'This number is on the strict opt-out registry and cannot be enrolled' };
  }

  const sb = safeSupabase();
  if (!sb) return { ok: false, error: 'Supabase not configured' };

  const payload = {
    phone_normalized: normalized,
    phone_e164: input.phone_e164 || `+${normalized}`,
    language,
    status: 'active' as const,
    current_lesson_no: 0,
    next_send_at: new Date().toISOString(),
    source: input.source || 'admin',
    ...(input.notes ? { notes: String(input.notes).slice(0, 300) } : {}),
  };

  const { data, error } = await sb
    .from('layla_academy_enrollments')
    .upsert(payload, { onConflict: 'phone_normalized' })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };

  return { ok: true, enrollment: (data ?? undefined) as LaylaAcademyEnrollment | undefined };
}

/** Pause / resume / cancel an enrollment. Resume is due immediately. */
export async function setAcademyEnrollmentStatus(
  id: string,
  status: 'paused' | 'active' | 'cancelled',
): Promise<{ ok: boolean; error?: string }> {
  const sb = safeSupabase();
  if (!sb) return { ok: false, error: 'Supabase not configured' };
  const patch: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (status === 'active') {
    patch.next_send_at = new Date().toISOString(); // resume → due on the next runner pass
  }
  const { error } = await sb.from('layla_academy_enrollments').update(patch).eq('id', id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
