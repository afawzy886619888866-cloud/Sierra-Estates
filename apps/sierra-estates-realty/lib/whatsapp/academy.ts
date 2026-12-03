import { listRecords, insertRecord, updateRecord } from '@sierra-estates/db';

export type LaylaAcademyEnrollmentStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'opted_out'
  | 'cancelled';

export interface AcademyLesson {
  lesson_no: number;
  slug: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  is_active: boolean;
}

export interface AcademyEnrollmentRecord {
  id: string;
  phone_normalized: string;
  phone_e164: string | null;
  language: 'ar' | 'en';
  status: LaylaAcademyEnrollmentStatus;
  current_lesson_no: number;
  next_send_at: string;
  completed_at: string | null;
  source: string;
  notes: string | null;
}

const SEED_LESSONS: AcademyLesson[] = [
  {
    lesson_no: 1,
    slug: 'new-cairo-zones',
    title_en: 'New Cairo Micro-Markets Explained',
    title_ar: 'خريطة مناطق القاهرة الجديدة',
    body_en: 'Welcome to the Sierra Buyer Guide. Lesson 1 covers Golden Square, Fifth Settlement, and Mostakbal City price tiers.',
    body_ar: 'أهلا بك في دليل سييرا العقاري. الدرس الأول يوضح الفروق السعرية بين المربع الذهبي والتجمع الخامس والمستقبل.',
    is_active: true,
  },
  {
    lesson_no: 2,
    slug: 'direct-owner-vs-developer',
    title_en: 'Direct Owner Resale vs Developer Installments',
    title_ar: 'إعادة البيع من المالك مقابل أقساط المطور',
    body_en: 'Lesson 2 compares immediate ready-to-move resale discounts against 7-to-8 year primary payment plans.',
    body_ar: 'الدرس الثاني يقارن بين الاستلام الفوري من المالك مباشرة وخطط التقسيط طويلة الأجل مع المطورين.',
    is_active: true,
  },
  {
    lesson_no: 3,
    slug: 'rental-yield-benchmarks',
    title_en: 'Realistic Net Rental Yields in 2026',
    title_ar: 'حساب العائد الإيجاري الصافي في ٢٠٢٦',
    body_en: 'Lesson 3 breaks down furnished vs unfurnished net yields after maintenance deposits and management fees.',
    body_ar: 'الدرس الثالث يشرح صافي العائد الإيجاري للشقق المفروشة وغير المفروشة بعد خصم وديعة الصيانة.',
    is_active: true,
  },
  {
    lesson_no: 4,
    slug: 'legal-due-diligence',
    title_en: 'Title Deed & Developer Transfer Checklist',
    title_ar: 'التأكد القانوني وإجراءات التنازل بالكمبوند',
    body_en: 'Lesson 4 lists every clearance document needed at the developer office before paying a reservation deposit.',
    body_ar: 'الدرس الرابع يوضح جميع الأوراق ومخالصات الصيانة المطلوبة داخل مقر المطور قبل دفع عربون الشراء.',
    is_active: true,
  },
  {
    lesson_no: 5,
    slug: 'finishing-costs',
    title_en: 'Core & Shell vs Fully Finished Economics',
    title_ar: 'تكلفة التشطيب مقابل الوحدات الجاهزة',
    body_en: 'Lesson 5 shows current per-meter finishing budgets and timeline tradeoffs in East Cairo.',
    body_ar: 'الدرس الخامس يستعرض متوسط تكلفة المتر للتشطيب المتكامل مقارنة بشراء وحدة جاهزة للسكن.',
    is_active: true,
  },
  {
    lesson_no: 6,
    slug: 'viewing-inspection',
    title_en: 'What to Inspect During a Unit Viewing',
    title_ar: 'قائمة الفحص أثناء معاينة العقار',
    body_en: 'Lesson 6 covers orientation, sun exposure, plumbing pressure, and compound phase delivery status.',
    body_ar: 'الدرس السادس يغطي اتجاه الوحدة والتهوية والسباكة ومستوى تسليم المرحلة داخل الكمبوند.',
    is_active: true,
  },
  {
    lesson_no: 7,
    slug: 'negotiation-anchors',
    title_en: 'Smart Offer & Counter-Offer Strategy',
    title_ar: 'استراتيجية التفاوض على السعر النهائي',
    body_en: 'Lesson 7 uses comparable closed sales per square meter to anchor realistic offers.',
    body_ar: 'الدرس السابع يستخدم متوسط سعر المتر للصفقات المنفذة فعليا لتقديم عرض شراء عادل ومقنع.',
    is_active: true,
  },
  {
    lesson_no: 8,
    slug: 'closing-and-handover',
    title_en: 'Escrow, Signature & Key Handover',
    title_ar: 'إتمام التعاقد واستلام المفاتيح',
    body_en: 'Lesson 8 walks through contract signing, bank transfer verification, and utility meter transfer.',
    body_ar: 'الدرس الثامن يشرح خطوات التوقيع والتحويل البنكي ونقل عدادات المرافق عند الاستلام.',
    is_active: true,
  },
];

const SEED_ENROLLMENTS: AcademyEnrollmentRecord[] = [
  {
    id: 'enr-001',
    phone_normalized: '201012345678',
    phone_e164: '+201012345678',
    language: 'ar',
    status: 'active',
    current_lesson_no: 3,
    next_send_at: new Date(Date.now() + 86400000).toISOString(),
    completed_at: null,
    source: 'website',
    notes: 'Interested in Mivida 3BR',
  },
  {
    id: 'enr-002',
    phone_normalized: '201122334455',
    phone_e164: '+201122334455',
    language: 'en',
    status: 'completed',
    current_lesson_no: 8,
    next_send_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    source: 'admin',
    notes: 'Expat investor',
  },
];

export async function loadAcademyCurriculum() {
  return { lessons: SEED_LESSONS, source: 'seed' as const };
}

export async function listAcademyEnrollments(): Promise<AcademyEnrollmentRecord[]> {
  const rows = await listRecords<AcademyEnrollmentRecord>('layla_academy_enrollments');
  if (rows.length === 0) return SEED_ENROLLMENTS;
  return rows;
}

export async function enrollAcademyContact(input: {
  phone: string;
  language?: 'ar' | 'en';
  notes?: string;
  source?: string;
}): Promise<{ ok: boolean; error?: string; id?: string }> {
  const normalized = input.phone.replace(/[^0-9]/g, '');
  if (!normalized || normalized.length < 8) {
    return { ok: false, error: 'Valid phone number is required' };
  }
  const optOuts = await listRecords<Record<string, unknown>>('opt_out');
  if (optOuts.some((r) => String(r.phone_normalized ?? '') === normalized)) {
    return { ok: false, error: 'Number is on the strict opt-out registry' };
  }
  const created = await insertRecord('layla_academy_enrollments', {
    phone_normalized: normalized,
    phone_e164: `+${normalized}`,
    language: input.language ?? 'ar',
    status: 'active',
    current_lesson_no: 1,
    next_send_at: new Date(Date.now() + 3600000).toISOString(),
    completed_at: null,
    source: input.source ?? 'admin',
    notes: input.notes ?? null,
  });
  return { ok: true, id: String(created.id ?? '') };
}

export async function setAcademyEnrollmentStatus(
  id: string,
  status: LaylaAcademyEnrollmentStatus,
): Promise<{ ok: boolean; error?: string }> {
  await updateRecord('layla_academy_enrollments', id, { status });
  return { ok: true };
}
