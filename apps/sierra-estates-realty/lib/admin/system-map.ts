/**
 * خريطة النظام — every admin page, what is edited there, and where that edit lands.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 172426602): "this admin page has
 * 1, 2, 3; when we edit 1, 2, 3 we edit this; when we edit that we edit that
 * part... a map of what connects to what, so nobody works in the wrong place."
 *
 * WRITTEN FROM THE CODE, NOT FROM INTENTION. Each entry below was checked
 * against the page component, the API route it calls, and the tables that route
 * reads or writes. Where the code and an older comment disagreed, the code won:
 * two pages that the nav comments call "empty forever" (applicants and the
 * listing waiting list) both have writers, and they are documented here as live.
 *
 * When you change a page's data flow, change its entry in the same commit. A map
 * that drifts is worse than no map, because people trust it.
 */

export type MapTargetKind = 'table' | 'service' | 'none';

export interface MapTarget {
  kind: MapTargetKind;
  /** Table name, route, or service name as it appears in code. */
  label: string;
  /** Arabic: what this page does to that target. */
  note: string;
}

export type MapWrite = 'read' | 'write' | 'mixed';

export interface MapEntry {
  href: string;
  /** Arabic page name, as staff call it. */
  ar: string;
  /** English page name, as it appears in the sidebar. */
  en: string;
  group: MapGroupId;
  /** Where the page is reachable from. 'url' means only by typing the address. */
  nav: Array<'console' | 'portal' | 'url'>;
  write: MapWrite;
  /** One sentence: what the page is for. */
  what: string;
  /** What a person can change on this page. Empty for read-only pages. */
  edits: string[];
  /** Where those changes land. */
  lands: MapTarget[];
  /** An honest caveat that belongs on the map itself. */
  warning?: string;
  /** Kept for a page that is a copy of another one, or is the old console. */
  status?: 'legacy' | 'duplicate';
}

export type MapGroupId = 'morning' | 'inventory' | 'sales' | 'whatsapp' | 'system';

export const MAP_GROUPS: Array<{ id: MapGroupId; ar: string; note: string }> = [
  { id: 'morning', ar: 'شاشة الصباح والقيادة', note: 'من هنا بيبدأ اليوم، ومن هنا بتتقرا الأرقام.' },
  { id: 'inventory', ar: 'المخزون والوحدات', note: 'كل حاجة بتتغير في الوحدات بتمر من هنا.' },
  { id: 'sales', ar: 'المبيعات والعملاء', note: 'العملاء والصفقات والتواصل.' },
  { id: 'whatsapp', ar: 'واتساب والملاك', note: 'الرسائل والردود والوحدات اللي جاية من الجروبات.' },
  { id: 'system', ar: 'النظام والتشغيل', note: 'حالة الخدمات والوظائف والصلاحيات.' },
];

export const SYSTEM_MAP: MapEntry[] = [
  // ── شاشة الصباح والقيادة ────────────────────────────────────────────────
  {
    href: '/admin/today',
    ar: 'شاشة الصباح',
    en: 'Morning screen',
    group: 'morning',
    nav: ['console'],
    write: 'read',
    what: 'أول شاشة بعد الدخول: العملاء اللي عليك، والوحدات اللي الماتشينج طلعها لكل عميل، وزرار واتساب لكل واحد.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.client_requests', note: 'بتقرا توزيع العملاء على الموظفين.' },
      { kind: 'table', label: 'public.listings', note: 'بتقرا الوحدات اللي اتطابقت مع كل عميل.' },
      { kind: 'table', label: 'public.profiles', note: 'بتقرا أسماء الموظفين.' },
    ],
    warning: 'قراءة بس. مفيش أي تعديل بيتحفظ من الشاشة دي.',
  },
  {
    href: '/admin',
    ar: 'نظرة عامة',
    en: 'Overview',
    group: 'morning',
    nav: ['console', 'portal'],
    write: 'read',
    what: 'الشاشة الرئيسية للأرقام: آخر النشاط، وسجلات الويبهوك، وزرار لكل شاشة تانية.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.activities', note: 'بتقرا آخر النشاط.' },
      { kind: 'table', label: 'public.webhook_logs', note: 'بتقرا سجلات الويبهوك آخر ٢٤ ساعة.' },
    ],
    warning: 'الشاشة نفسها بتقرا بس. الأزرار اللي فيها بتنقلك لشاشة تانية، والتعديل بيحصل هناك.',
  },
  {
    href: '/admin/dashboard',
    ar: 'لوحة المتابعة',
    en: 'Dashboard',
    group: 'morning',
    nav: ['console', 'portal'],
    write: 'read',
    what: 'المهام الأول، وبعدها الطلبات والعملاء والمعاينات والمخزون. كل رقم عدّاد من الداتابيز مش تقدير.',
    edits: [],
    lands: [
      { kind: 'table', label: 'عدّادات من جداول المهام والطلبات والعملاء والمعاينات والمخزون', note: 'بتقرا أعداد بس، ومفيش كتابة.' },
    ],
    warning: 'محتاجة صلاحية dashboard:read. الموظف من غيرها بيتحوّل على المهام.',
  },
  {
    href: '/admin/tasks',
    ar: 'المهام',
    en: 'Tasks',
    group: 'morning',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'مهام الفريق بمواعيدها. تضيف مهمة، تسجّلها من رسالة، وتقفلها لما تخلص.',
    edits: [
      'إضافة مهمة أو تعديلها أو إغلاقها.',
      'تسجيل مهمة من نص رسالة (الاقتراح بيتحوّل لمهمة لما حد يأكّده).',
    ],
    lands: [
      { kind: 'table', label: 'public.followups', note: 'كل مهمة هي صف هنا. نفس الجدول اللي المتابعات الآلية بتتكتب فيه، عشان الشاشة والآلي ما يختلفوش.' },
      { kind: 'service', label: 'إشعار المكلّف', note: 'المكلّف بيوصله إشعار على قناته.' },
    ],
  },
  {
    href: '/admin/queue',
    ar: 'طابور الشغل',
    en: 'Work Queue',
    group: 'morning',
    nav: ['console'],
    write: 'read',
    what: 'طابور واحد البوتات بتسحب منه: اللي بيتشتغل دلوقتي، اللي خلص، واللي مستني — والسبب مكتوب على كل حاجة واقفة.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.work_queue', note: 'بتقرا بس. السحب والإقفال بيمشوا من /api/queue بالسر، مش من الشاشة.' },
      { kind: 'table', label: 'public.work_queue_board', note: 'عدّادات الخمس لينز من فيو واحد.' },
    ],
    warning: 'الحجز مش من هنا: البوت هو اللي بيسحب ويقفل، والشاشة بتوريك النتيجة.',
  },
  {
    href: '/admin/pc',
    ar: 'كونسول الجهاز',
    en: 'PC Console',
    group: 'morning',
    nav: ['console'],
    write: 'write',
    what: 'كونسول أوامر على جهاز المالك: الأمر بيتحط في الطابور، والجهاز بيسحبه وينفذه ويرجّع كود الخروج والمخرجات. مفيش بورت مفتوح على الجهاز ومفيش حد بيخش من برّه.',
    edits: ['تشغيل أمر من القائمة المسموحة', 'إيقاف/تشغيل الرانر (المفتاح)'],
    lands: [
      { kind: 'table', label: 'public.work_queue', note: 'كل أمر صف واحد بـ command (مفتاح من القائمة) وrequested_by. النتيجة بترجع على نفس الصف: exit_code, stdout, stderr.' },
      { kind: 'table', label: 'public.pc_runner_state', note: 'صف واحد: المفتاح (enabled) وآخر اتصال من الجهاز (last_seen_at).' },
      { kind: 'table', label: 'public.activity_journal', note: 'سطر لكل أمر ولكل تغيير في المفتاح.' },
    ],
    warning: 'الأمر مش بيتنفذ على السيرفر. لو الجهاز مقفول أو الرانر موقوف، الأمر بيقعد في الطابور ومش بيتنفذ.',
  },
  {
    href: '/admin/reports/commission',
    ar: 'تقرير العمولات',
    en: 'Commission report',
    group: 'morning',
    nav: ['console', 'portal'],
    write: 'read',
    what: 'تجميع الصفقات والعمولات من خط الصفقات.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.deals', note: 'بتقرا الصفقات مع العميل والوحدة.' },
    ],
    warning: 'قراءة بس. ومفيش عمود عملة في public.deals، فالتقرير مش بيطبع عملة.',
  },

  // ── المخزون والوحدات ───────────────────────────────────────────────────
  {
    href: '/admin/properties',
    ar: 'المخزون والحداثة',
    en: 'Properties inventory',
    group: 'inventory',
    nav: ['console'],
    write: 'write',
    what: 'إدارة الوحدات: متحقق منها، قديمة، أو اتباعت. ودرجة الحداثة وكود الوحدة.',
    edits: [
      'تغيير حالة الوحدة (verified / stale / sold).',
      'تعديل كود الوحدة se_code.',
      'تحديث الحداثة لكل الوحدات مرة واحدة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'الحالة ودرجة الحداثة والكود بيتكتبوا على صف الوحدة.' },
      { kind: 'service', label: 'rpc refresh_all_listing_freshness', note: 'تحديث الحداثة الجماعي.' },
    ],
  },
  {
    href: '/admin/inventory_command',
    ar: 'منظومة المخزون الموحد',
    en: 'Unified Inventory OS',
    group: 'inventory',
    nav: ['console', 'portal'],
    write: 'mixed',
    what: 'كل الوحدات في مكان واحد: إيجار وبيع، ملاك وبروكر، مع مديري الحسابات والاستوديو ومزامنة الإكسل والخريطة.',
    edits: [
      'تغيير حالة وحدة أو بياناتها من الجدول.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'بيانات الوحدة وحالتها.' },
      { kind: 'table', label: 'public.status_history', note: 'كل تغيير حالة بيتسجل هنا بتاريخه.' },
    ],
  },
  {
    href: '/admin/units_studio',
    ar: 'استوديو الوحدات',
    en: 'Units studio',
    group: 'inventory',
    nav: ['portal'],
    write: 'read',
    what: 'الوحدات المتاحة مقسومة حسب مصدرها. الأرقام اللي بتشوفها هنا هي نفس أرقام الموقع.',
    edits: [],
    lands: [
      { kind: 'service', label: '/api/inventory (النسخة المنشورة)', note: 'الوضع الافتراضي: بيقرا نفس المجموعة اللي الموقع بيخدمها.' },
      { kind: 'table', label: 'public.listings', note: 'وضع raw: بيقرا الجدول الخام، ومكتوب على الشاشة إنه مجموعة تانية.' },
    ],
    warning: 'قراءة بس، ومفيش تعديل من هنا.',
  },
  {
    href: '/admin/units_grid',
    ar: 'شبكة العمل',
    en: 'Working grid',
    group: 'inventory',
    nav: ['portal'],
    write: 'write',
    what: 'سطح شبه الشيت جوه الأدمن. أي تعديل بيتسجل، وبيظهر وقت حصوله.',
    edits: [
      'تعديل خلية في صف وحدة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'القيمة الجديدة بتتكتب على الوحدة عن طريق rpc apply_listing_edit.' },
      { kind: 'table', label: 'public.listing_change_log', note: 'كل تعديل بيتسجل هنا: مين عدّل، إيه، وإمتى.' },
    ],
    warning: 'محتاجة صلاحية inventory:write.',
  },
  {
    href: '/admin/pf-approval',
    ar: 'اعتماد Property Finder',
    en: 'PF approval',
    group: 'inventory',
    nav: ['url'],
    write: 'write',
    what: 'مراجعة الوحدات قبل نشرها على Property Finder: الصور، البيانات، والتكرار.',
    edits: [
      'الموافقة على وحدة أو رفضها.',
      'طلب صور ناقصة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'حالة النشر على PF بتتغير على صف الوحدة.' },
      { kind: 'service', label: 'rpc_listing_duplicate_probe', note: 'فحص التكرار قبل الاعتماد.' },
    ],
    warning: 'مش في القايمة الجانبية. بتوصلها بالرابط أو من شاشة تانية.',
  },
  {
    href: '/admin/easy_listing',
    ar: 'استوديو الإدخال السهل',
    en: 'Easy listing studio',
    group: 'inventory',
    nav: ['url'],
    write: 'write',
    what: 'فورم إضافة وحدة، بنفس الفورم اللي على الموقع بس من جوه الأدمن.',
    edits: [
      'إضافة وحدة جديدة من نص أو من صورة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'الوحدة الجديدة بتتكتب عن طريق /api/listings/intake.' },
    ],
    status: 'duplicate',
    warning: 'نفس الشاشة بالظبط موجودة على /admin/owner-intakes. الاتنين بيفتحوا نفس الفورم.',
  },
  {
    href: '/admin/owner-intakes',
    ar: 'مدخلات الملاك',
    en: 'Owner intakes',
    group: 'inventory',
    nav: ['url'],
    write: 'write',
    what: 'نفس فورم الإدخال السهل، معمول لمدخلات الملاك والبروكر.',
    edits: [
      'إضافة وحدة جديدة من نص أو من صورة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'الوحدة الجديدة بتتكتب عن طريق /api/listings/intake.' },
    ],
    status: 'duplicate',
    warning: 'نسخة من /admin/easy_listing. لو هتصلح الفورم، صلّحه في مكان واحد.',
  },

  // ── المبيعات والعملاء ──────────────────────────────────────────────────
  {
    href: '/admin/leads',
    ar: 'العملاء المحتملون',
    en: 'Leads',
    group: 'sales',
    nav: ['console', 'portal'],
    write: 'mixed',
    what: 'دفتر العملاء مع درجة كل عميل، وتشغيل الماتشينج، وإرسال توصيات واتساب.',
    edits: [
      'إضافة عميل أو تعديله أو حذفه.',
      'تشغيل الماتشينج لعملاء معيّنين.',
      'إرسال توصية واتساب لعميل.',
    ],
    lands: [
      { kind: 'table', label: 'public.leads', note: 'بيانات العميل ودرجته.' },
      { kind: 'service', label: 'محرك الماتشينج', note: 'مطابقة العميل بالوحدات المناسبة.' },
      { kind: 'table', label: 'public.whatsapp_queue', note: 'التوصية بتتحط في طابور الواتساب قبل ما تخرج.' },
    ],
  },
  {
    href: '/admin/pf-leads',
    ar: 'ليدز Property Finder',
    en: 'PF leads',
    group: 'sales',
    nav: ['console', 'portal'],
    write: 'mixed',
    what: 'دفتر ليدز Property Finder: مين اتواصلنا معاه ومين لأ، والتوزيع على الفريق، وزرار واتساب لكل واحد.',
    edits: [
      'توزيع ليدز على الموظفين.',
      'تسجيل إن حد اتواصل مع ليد.',
      'إرسال رسالة واتساب.',
    ],
    lands: [
      { kind: 'table', label: 'public.leads', note: 'التوزيع بيتكتب على الليد.' },
      { kind: 'table', label: 'public.whatsapp_queue', note: 'أي رسالة بتتحط في الطابور قبل الإرسال.' },
      { kind: 'table', label: 'views من migration 074', note: 'الشاشة بتقرا من الفيوهات اللي بتجمع الليد مع حالة التواصل.' },
    ],
    warning: 'لو الداتابيز ما فيهاش أعمدة التواصل، الشاشة بتقول "مش متسجل" وبتعرض أرقام فاضية. مش بتخترع رقم.',
  },
  {
    href: '/admin/pipeline',
    ar: 'خط الصفقات',
    en: 'CRM pipeline',
    group: 'sales',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'بورد الصفقات بعشر مراحل. تسحب الكارت من مرحلة لمرحلة.',
    edits: [
      'نقل صفقة بين المراحل.',
      'فتح العميل أو الوحدة من على الكارت.',
    ],
    lands: [
      { kind: 'table', label: 'public.deals', note: 'مرحلة الصفقة وبياناتها.' },
      { kind: 'table', label: 'public.leads', note: 'بيتقرا عشان الكارت يبان باسم العميل.' },
      { kind: 'table', label: 'public.listings', note: 'بيتقرا عشان الكارت يبان باسم الوحدة.' },
    ],
    warning: 'كل حركة على البورد بتتسجل في الأوديت من ناحية الداتابيز.',
  },
  {
    href: '/admin/client-requests',
    ar: 'طلبات العملاء',
    en: 'Client requests',
    group: 'sales',
    nav: ['url'],
    write: 'read',
    what: 'كل طلب جاي من فورم /request، مع إحصائيات القمع.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.client_requests', note: 'بتقرا الطلبات. الشيت مذكور كاحتياطي لو الجدول مش متاح.' },
    ],
    warning: 'قراءة بس من الشاشة. الـAPI فيه تحديث لحالة الطلب، بس الشاشة مش بتستخدمه.',
  },
  {
    href: '/admin/applicants',
    ar: 'التوظيف',
    en: 'Recruitment',
    group: 'sales',
    nav: ['url'],
    write: 'write',
    what: 'المتقدمين على الوظائف، وحالة كل طلب، وروابط الـCV.',
    edits: [
      'تغيير حالة طلب التقديم.',
    ],
    lands: [
      { kind: 'table', label: 'public.career_applications', note: 'الطلبات بتوصل من فورم صفحة /career عن طريق /api/careers/apply، والحالة بتتغير من هنا.' },
    ],
    warning: 'مش في القايمة الجانبية. بتوصلها بالرابط.',
  },
  {
    href: '/admin/hunter',
    ar: 'صائد الملاك',
    en: 'Owner hunter',
    group: 'sales',
    nav: ['url'],
    write: 'read',
    what: 'حالة صائد الملاك: آخر التشغيلات، والماتشات، والوحدات اللي لقاها.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.automation_runs', note: 'آخر تشغيلات الأتمتة.' },
      { kind: 'table', label: 'public.client_matches', note: 'الماتشات اللي طلعت.' },
      { kind: 'table', label: 'public.listings', note: 'الوحدات اللي اتقرا منها.' },
    ],
    warning: 'قراءة بس، ومش في القايمة الجانبية.',
  },
  {
    href: '/admin/intelligence',
    ar: 'ذكاء الوكلاء',
    en: 'Agent intelligence',
    group: 'sales',
    nav: ['portal'],
    write: 'read',
    what: 'شاشة الوكلاء: مين شغال، وإيه آخر نتيجة طلعت.',
    edits: [],
    lands: [
      { kind: 'service', label: '/api/agents/intelligence', note: 'بتقرا حالة الوكلاء ونتايجهم.' },
    ],
    warning: 'قراءة بس.',
  },

  // ── واتساب والملاك ─────────────────────────────────────────────────────
  {
    href: '/admin/whatsapp',
    ar: 'محطة واتساب',
    en: 'WhatsApp station',
    group: 'whatsapp',
    nav: ['console'],
    write: 'write',
    what: 'حالة الخطوط والـQR، وصندوق الصادر، ومسح المحادثات.',
    edits: [
      'إرسال رسالة لرقم.',
      'تحديد موعد إرسال.',
      'مسح محادثة أو شات.',
    ],
    lands: [
      { kind: 'table', label: 'public.whatsapp_queue', note: 'كل رسالة بتتحط في الطابور قبل ما تخرج من البوابة.' },
      { kind: 'table', label: 'public.opt_out', note: 'الأرقام اللي طلبت وقف التواصل بتتخطى.' },
    ],
    warning: 'الإرسال نفسه بيخرج من بوابة على جهاز التشغيل، مش من السيرفر.',
  },
  {
    href: '/admin/whatsapp/broker-batch',
    ar: 'إرسال جماعي للبروكر',
    en: 'Broker batch send',
    group: 'whatsapp',
    nav: ['url'],
    write: 'write',
    what: 'إرسال دفعة رسائل لبروكر معيّنين.',
    edits: [
      'تجهيز دفعة وإرسالها.',
    ],
    lands: [
      { kind: 'table', label: 'public.whatsapp_queue', note: 'كل رسالة في الدفعة بتتحط في الطابور.' },
      { kind: 'table', label: 'public.opt_out', note: 'المستثنين بيتخطوا.' },
    ],
    warning: 'مش في القايمة الجانبية. بتوصلها بالرابط.',
  },
  {
    href: '/admin/whatsapp_outreach',
    ar: 'حملات واتساب',
    en: 'WhatsApp outreach',
    group: 'whatsapp',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'شاشة الحملات: مين في الطابور، وإيه اللي اتبعت.',
    edits: [
      'جدولة حملة أو إلغاؤها.',
    ],
    lands: [
      { kind: 'table', label: 'public.whatsapp_queue', note: 'الرسائل وحالتها.' },
      { kind: 'table', label: 'public.opt_out', note: 'الأرقام المستثناة.' },
    ],
  },
  {
    href: '/admin/whatsapp_station',
    ar: 'محطة الواتساب (الكونسول)',
    en: 'WhatsApp station (console)',
    group: 'whatsapp',
    nav: ['portal'],
    write: 'mixed',
    what: 'جروبات البروكر، وعدّادات قائمة الانتظار، وحالة الـRAG، وطلب مسح جديد.',
    edits: [
      'طلب مسح جديد للجروبات.',
      'تسجيل جروب بروكر أو إيقافه.',
    ],
    lands: [
      { kind: 'table', label: 'public.admin_run_requests', note: 'طلب المسح بيتسجل هنا، والرانر هو اللي بياخده وينفّذه.' },
      { kind: 'table', label: 'public.listing_waiting_list', note: 'نتايج المسح بتوصل هنا.' },
      { kind: 'table', label: 'public.whatsapp_station_groups', note: 'جروبات البروكر المسجّلة.' },
    ],
  },
  {
    href: '/admin/listing_waiting_list',
    ar: 'قائمة انتظار الوحدات',
    en: 'Listing waiting list',
    group: 'whatsapp',
    nav: ['portal'],
    write: 'write',
    what: 'الوحدات اللي اتسحبت من جروبات الواتساب ومستنية موافقة قبل ما تدخل المخزون.',
    edits: [
      'الموافقة على وحدة: بتتحوّل لصف في المخزون.',
      'رفض الوحدة.',
      'طلب "زي الفلان": مطابقة الوحدة بوحدات موجودة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listing_waiting_list', note: 'حالة العنصر بتتغير من هنا.' },
      { kind: 'table', label: 'public.listings', note: 'الموافقة بتنشئ صف وحدة جديد.' },
      { kind: 'service', label: 'rpc match_listings_gemini', note: 'مطابقة بالمعنى للوحدة.' },
    ],
  },
  {
    href: '/admin/owners_outreach',
    ar: 'ردود الملاك والبروكرز',
    en: 'Owner & broker replies',
    group: 'whatsapp',
    nav: ['console'],
    write: 'read',
    what: 'مين ردّ علينا من الملاك والبروكرز ومين لسه: صف لكل رقم، فيه نوع الطرف، والكمبوندات اللي اتشاف فيها، وعدد الوحدات، وآخر تواصل، واللي رجع منه.',
    edits: [],
    lands: [
      { kind: 'table', label: 'public.owner_outreach_status', note: 'بتقرا الجدول كله (حوالي ١٤٥٣ صف) وتعدّ في المتصفح، عشان العدّادات تغطّي الجدول كله مش الصفحة اللي على الشاشة.' },
    ],
    warning: 'قراءة بس: الراوت عنده GET ومفيش POST ولا PATCH، والشاشة مش بتبعت رسالة لحد. الجدول نفسه بيتكتب من برّه الشاشة (راوت باك-فيل لمرة واحدة وشيت التصنيف). لو الجدول مش موجود، الصفحة بتقول إن الداتا ناقصة بدل ما تطبع صفر.',
  },
  {
    href: '/admin/owner_feedback',
    ar: 'ملاحظات الملاك',
    en: 'Owner feedback',
    group: 'whatsapp',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'ردود الملاك على وحداتهم: متاحة، اتباعت، أو السعر اتغير.',
    edits: [
      'تسجيل رد المالك على الوحدة.',
    ],
    lands: [
      { kind: 'table', label: 'public.listings', note: 'الرد بيتكتب على صف الوحدة.' },
    ],
  },

  // ── النظام والتشغيل ────────────────────────────────────────────────────
  {
    href: '/admin/bots',
    ar: 'الوكلاء والتشغيل',
    en: 'AI agents workflow',
    group: 'system',
    nav: ['console'],
    write: 'write',
    what: 'نبضات النظام، وسجل الويبهوك، ومستكشف السكراب، وتشغيل يدوي للوكلاء.',
    edits: [
      'تشغيل وكيل بيدك (Scribe / Curator / Closer / Matchmaker).',
    ],
    lands: [
      { kind: 'table', label: 'public.system_status', note: 'نبضات كل وكيل.' },
      { kind: 'table', label: 'public.webhook_logs', note: 'سجل الرسائل الواردة.' },
      { kind: 'table', label: 'public.raw_feed', note: 'السكراب الخام.' },
      { kind: 'table', label: 'public.listings', note: 'نتيجة تشغيل الوكيل بتمس الوحدات.' },
    ],
  },
  {
    href: '/admin/apps',
    ar: 'التطبيقات',
    en: 'Applications',
    group: 'system',
    nav: ['console'],
    write: 'mixed',
    what: 'حالة التطبيقات اللي بتشغّل النظام: بوابة الواتساب، والرانر، والخدمات السحابية.',
    edits: [
      'تشغيل أو إيقاف تطبيق.',
      'قراءة الـQR.',
    ],
    lands: [
      { kind: 'service', label: 'الرانر على جهاز التشغيل', note: 'الأوامر بتوصل له عبر /api/admin/workflow-ops.' },
      { kind: 'table', label: 'public.whatsapp_queue', note: 'صندوق الصادر.' },
    ],
  },
  {
    href: '/admin/workflow_ops',
    ar: 'تشغيل سير العمل',
    en: 'Workflow operations',
    group: 'system',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'حالة الووركفلوز وتشغيلها دلوقتي.',
    edits: [
      'تشغيل ووركفلوي.',
      'طلب تشغيل لما الرانر مش متاح على الشبكة.',
    ],
    lands: [
      { kind: 'table', label: 'public.admin_run_requests', note: 'طلب التشغيل بيتسجل هنا، والرانر بيلقطه وينفّذه.' },
      { kind: 'service', label: 'الرانر (بورت 2786)', note: 'التشغيل المباشر لما يكون متاح.' },
    ],
  },
  {
    href: '/admin/console',
    ar: 'الكونسول القديم',
    en: 'Intelligence OS console',
    group: 'system',
    nav: ['console'],
    write: 'mixed',
    what: 'بوابة Intelligence OS القديمة بتاباتها: ووركفلوز، معاينات، عقود، وذاكرة.',
    edits: [
      'كل تاب بيكتب في مكانه؛ الشاشة دي مش بتكتب بنفسها.',
    ],
    lands: [
      { kind: 'service', label: 'حسب التاب المفتوح', note: 'كل تاب بيستخدم الـAPI بتاعه.' },
    ],
    status: 'legacy',
    warning: 'شاشة قديمة. الشاشات الجديدة بتعمل نفس الشغل بأسماء أوضح.',
  },
  {
    href: '/admin/access_approvals',
    ar: 'طلبات الوصول',
    en: 'Access approvals',
    group: 'system',
    nav: ['console', 'portal'],
    write: 'write',
    what: 'طلبات دخول جديدة للموظفين، وتحديد دور كل واحد.',
    edits: [
      'الموافقة على طلب وتحديد الدور.',
    ],
    lands: [
      { kind: 'table', label: 'public.access_requests', note: 'الطلبات وحالتها.' },
      { kind: 'table', label: 'public.profiles', note: 'الحساب ودوره بعد الموافقة.' },
    ],
  },
  {
    href: '/admin/settings',
    ar: 'حالة النظام',
    en: 'Platform settings',
    group: 'system',
    nav: ['console', 'portal'],
    write: 'read',
    what: 'حالة الخدمات: سوبابيز، الواتساب، وغيرها، من /api/health.',
    edits: [],
    lands: [
      { kind: 'service', label: '/api/health', note: 'بتقرا حالة الخدمات.' },
    ],
    warning: 'قراءة بس. مفيش إعدادات بتتحفظ من الشاشة دي.',
  },
  {
    href: '/admin/login',
    ar: 'دخول الموظفين',
    en: 'Staff login',
    group: 'system',
    nav: ['url'],
    write: 'write',
    what: 'تسجيل دخول الموظفين. الدخول بيعمل كوكي جلسة موقّع.',
    edits: [
      'تسجيل الدخول والخروج.',
    ],
    lands: [
      { kind: 'service', label: 'كوكي sierra_sess', note: 'جلسة موقّعة، مدتها ٣٠ يوم وبتتجدد لوحدها.' },
    ],
  },
  {
    href: '/admin/system-map',
    ar: 'خريطة النظام',
    en: 'System map',
    group: 'system',
    nav: ['console', 'portal'],
    write: 'read',
    what: 'الصفحة اللي انت عليها: كل صفحة، وبتعدل فيها إيه، والتعديل بيروح فين.',
    edits: [],
    lands: [
      { kind: 'none', label: 'مفيش بيانات', note: 'الخريطة مكتوبة في الكود نفسه: lib/admin/system-map.ts.' },
    ],
    warning: 'مفيش أي قراءة أو كتابة في الداتابيز من الصفحة دي.',
  },
];

/** Every distinct target, and which pages touch it. Built from the entries above. */
export function connections(): Array<{ label: string; kind: MapTargetKind; pages: MapEntry[] }> {
  const byLabel = new Map<string, { kind: MapTargetKind; pages: MapEntry[] }>();
  for (const entry of SYSTEM_MAP) {
    for (const target of entry.lands) {
      if (target.kind === 'none') continue;
      const current = byLabel.get(target.label);
      if (current) {
        if (!current.pages.includes(entry)) current.pages.push(entry);
      } else {
        byLabel.set(target.label, { kind: target.kind, pages: [entry] });
      }
    }
  }
  return Array.from(byLabel.entries())
    .map(([label, v]) => ({ label, kind: v.kind, pages: v.pages }))
    .sort((a, b) => b.pages.length - a.pages.length || a.label.localeCompare(b.label));
}
