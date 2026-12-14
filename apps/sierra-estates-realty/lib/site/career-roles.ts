/**
 * The roles advertised on /careers and /ar/careers.
 *
 * Source: the unified operations reference (المرجع التشغيلي الموحد — ديسمبر ٢٠٢٦,
 * section 2 "الأوصاف الوظيفية") plus the onboarding checklist in the company
 * papers pack (حزمة أوراق الشركة, 10 Dec 2026, section 12). Daily targets and
 * working windows are copied from those documents, not invented. Commission and
 * salary figures are deliberately absent: the papers pack marks that policy as
 * unapproved (three conflicting versions), so pay is explained structurally and
 * the numbers are given in the written offer.
 *
 * `title` is the English string submitted with the application (kept in English
 * so the Supabase row, the Careers_Applicants sheet and the Telegram alert all
 * stay consistent across languages).
 */

export type CareerWorkMode = 'Online' | 'In-Office' | 'Hybrid';

export interface CareerRole {
  id: string;
  title: string;
  titleAr: string;
  track: 'sales' | 'field' | 'ops' | 'marketing';
  trackAr: string;
  workMode: CareerWorkMode;
  hoursAr: string;
  hoursEn: string;
  summaryAr: string;
  summaryEn: string;
  dayAr: string[];
  dayEn: string[];
  fitAr: string;
  fitEn: string;
}

export const CAREER_ROLES: CareerRole[] = [
  {
    id: 'telesales-consultant',
    title: 'Real Estate Sales Consultant (Telesales)',
    titleAr: 'مستشار مبيعات عقارية — تيلي سيلز',
    track: 'sales',
    trackAr: 'المبيعات والاستشارة',
    workMode: 'Hybrid',
    hoursAr: 'ساعات مرنة · أنت بتحدد من ٤ لـ ١٢ ساعة في اليوم، والشغل المتوقع بيتظبط على قد ساعاتك',
    hoursEn: 'Flexible hours · you choose four to twelve hours a day, and the expected workload scales with your hours',
    summaryAr:
      'بتستقبل طلبات العملاء اللي دخلت الموقع والمنصات، تفهم طلب كل واحد، وترشّح له أفضل ٥ وحدات من مخزون حقيقي — مش من إعلانات.',
    summaryEn:
      'You take incoming client requests, understand what each one actually needs, and answer with the five closest real units from our own inventory.',
    dayAr: [
      '٣٠–٥٠ عميل محتمل في اليوم، كل واحد بطلبه وميزانيته.',
      'أفضل ٥ وحدات مناسبة لكل عميل، من المخزون المتاح.',
      '٣ معاينات ميدانية مؤكدة يومياً، وتسليم الجاهز لفريق الإغلاق.',
    ],
    dayEn: [
      '30–50 prospects a day, each with a recorded request and budget.',
      'The five best-matching units per client, from live inventory.',
      'Three confirmed viewings a day, handed to the closing team.',
    ],
    fitAr: 'حد بيسمع أكتر ما بيتكلم، وبيعرف يسأل السؤال الصح في أول دقيقة.',
    fitEn: 'Someone who listens more than they talk, and asks the right question in the first minute.',
  },
  {
    id: 'viewing-closer',
    title: 'Viewing & Closing Specialist',
    titleAr: 'مختص معاينات وإغلاق',
    track: 'field',
    trackAr: 'المعاينات والإغلاق',
    workMode: 'In-Office',
    hoursAr: 'من المكتب · ساعات مرنة على مواعيد المعاينات',
    hoursEn: 'In-office · hours follow the viewing schedule',
    summaryAr:
      'بتنزل الميدان: تشرح الوحدة والكمبوند، تتفاوض على السعر والشروط، وتقفل الصفقة لحد التوقيع والتحصيل.',
    summaryEn:
      'You work the field: explain the unit and the compound, negotiate the price and terms, and close through to signature and collection.',
    dayAr: [
      '٥ معاينات ميدانية فعّالة في اليوم.',
      'مكالمة متابعة بعد ساعة من كل معاينة — القاعدة الذهبية.',
      'تفاوض نهائي، توقيع العقود، وتحصيل العمولة.',
    ],
    dayEn: [
      'Five real viewings a day.',
      'A follow-up call one hour after every viewing.',
      'Final negotiation, contract signing, commission collection.',
    ],
    fitAr: 'حد حازم بيحب الميدان، وبيقفل تحت ضغط من غير ما يخسر العلاقة.',
    fitEn: 'Someone decisive who likes the field and can close under pressure without burning the relationship.',
  },
  {
    id: 'sales-admin-sourcing',
    title: 'Sales Admin & Sourcing Specialist',
    titleAr: 'سيلز أدمن واستحواذ وحدات',
    track: 'ops',
    trackAr: 'العمليات والاستحواذ',
    workMode: 'Hybrid',
    hoursAr: 'ساعات مرنة · أنت بتحدد من ٤ لـ ١٢ ساعة في اليوم، والشغل المتوقع بيتظبط على قد ساعاتك',
    hoursEn: 'Flexible hours · you choose four to twelve hours a day, and the expected workload scales with your hours',
    summaryAr:
      'بتجيب الوحدات من الملاك، تدخّلها النظام، تدّيها كود، وتتأكد إن بياناتها كاملة قبل ما تتنشر.',
    summaryEn:
      'You bring units in from owners, enter them into the system, code them, and make sure the data is complete before anything is published.',
    dayAr: [
      '٦–٨ وحدات جديدة من المنصات وجروبات الملاك.',
      '٥٠ مكالمة مالك و١٠٠ رسالة واتساب من خط الشركة.',
      'تكويد ٣ وحدات كاملة البيانات + ٣ عملاء محتملين في اليوم.',
    ],
    dayEn: [
      'Six to eight new units a day from listings and owner groups.',
      'Fifty owner calls and a hundred WhatsApp messages on the company line.',
      'Three fully-coded units and three new prospects a day.',
    ],
    fitAr: 'حد منظم ودقيق، بيحب البيانات، وبيموت في الترتيب والنظام.',
    fitEn: 'Someone organised and exact, who actually enjoys data hygiene and order.',
  },
  {
    id: 'marketing-content',
    title: 'Marketing & Content Specialist',
    titleAr: 'تسويق ومحتوى',
    track: 'marketing',
    trackAr: 'التسويق والمحتوى',
    workMode: 'Hybrid',
    hoursAr: 'مرن حسب إطلاق الحملات',
    hoursEn: 'Flexible around campaign launches',
    summaryAr:
      'بتشتغل على الحملات والمحتوى اللي بيجيب الليدز، وبتحلل الأرقام عشان تعرف أي إعلان بيجيب عميل فعلاً.',
    summaryEn:
      'You run the campaigns and content that bring the leads in, and read the numbers to see which ad actually produces a client.',
    dayAr: [
      '٣–٥ حملات على فيسبوك وإنستجرام وبروبرتي فيندر.',
      'تحليل أداء الحملات وتطوير المحتوى البصري.',
      '١٠٠+ عميل محتمل مؤهل شهرياً لفريق المبيعات.',
    ],
    dayEn: [
      'Three to five campaigns across Facebook, Instagram and Property Finder.',
      'Campaign performance analysis and sharper visual content.',
      '100+ qualified leads a month for the sales floor.',
    ],
    fitAr: 'حد عنده حس بصري وعين على الأرقام في نفس الوقت.',
    fitEn: 'Someone with a visual eye and a head for numbers at the same time.',
  },
];
