'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';

export type SiteLang = 'en' | 'ar';
export type SiteTheme = 'dark' | 'light';

const DICT: Record<SiteLang, Record<string, string>> = {
  en: {
    crumbHome: 'Home',
    navProps: 'Properties',
    navCpds: 'Compounds',
    navTools: 'AI Tools',
    navCareers: 'Careers',
    navContact: 'Contact',
    tabBuy: 'Buy',
    tabRent: 'Rent',
    tabNew: 'New Launches',
    search: 'Search Units',
    mapTit: 'Interactive Masterplan & Compound Explorer',
    mapSub: 'Click any New Cairo compound to inspect verified inventory, direct owner units, and live pricing benchmarks.',
    allCpds: 'Explore All Compounds',
    eyeList: 'CURATED PORTFOLIO',
    featTit: 'Featured New Cairo Units',
    featSub: 'Handpicked verified listings across Fifth Settlement, Golden Square, and Madinaty.',
    viewAll: 'View Full Catalog',
    whySub: 'AI discovery paired with RERA-licensed local advisory across New Cairo.',
    netTit: 'Sierra Intelligence Network',
    netBody: 'Real-time deduplication, unit coding, and compound benchmarking across New Cairo.',
    netS1L: 'Compound Coverage',
    netS2L: 'Price Benchmarks',
    netS3L: 'Verified Advisory',
    w1t: 'Listing Net Radar',
    w1s: 'Live multi-compound unit discovery and instant availability confirmation.',
    w2t: 'AVM Price Benchmarks',
    w2s: 'Comparable price-per-sqm valuation calibrated for New Cairo compounds.',
    w3t: 'Direct Owner Access',
    w3s: 'Verified owner listings with transparent commission and concierge booking.',
    w4t: 'Bilingual Advisory',
    w4s: 'Seamless Arabic and English guidance from shortlist to handover.',
    eyeCpd: 'PREMIER COMMUNITIES',
    cpdTit: 'Signature Compounds',
    cpdSub: 'Explore New Cairo’s most sought-after gated communities and growth corridors.',
    stat1: 'Published Inventory Records',
    stat2: 'Benchmarked Compounds',
    stat3: 'Human-Verified Advisory',
    stat4: 'New Cairo Specialist Focus',
    eyeTesti: 'CLIENT EXPERIENCES',
    testiTit: 'Trusted by Cairo Buyers & Investors',
    testiSub: 'Direct feedback from families and expat investors who closed with Sierra Estates.',
    t1n: 'Karim El-Masry',
    t1q: 'Sierra matched us to a direct-owner villa in Mivida within 48 hours—no wasted viewings.',
    t1r: 'Villa Buyer · Mivida',
    t2n: 'Nadia Mansour',
    t2q: 'Their price-per-meter breakdown gave us total clarity before making an offer in Eastown.',
    t2r: 'Investor · Eastown SODIC',
    t3n: 'Tarek Abdelrahman',
    t3q: 'Seamless bilingual support from virtual tour all the way to contract signing.',
    t3r: 'Corporate Tenant · Mountain View iCity',
    perfTit: 'Your Perfect Choice, Precision-Matched',
    perfSub: 'Tell us what matters most and our AI + senior advisors assemble your shortlist.',
    pc1t: 'Share Criteria',
    pc1s: 'Select compound, unit type, bedrooms, and budget.',
    pc2t: 'AI Shortlist',
    pc2s: 'Matched instantly against verified New Cairo inventory.',
    pc3t: 'Private Viewing',
    pc3s: 'Schedule an on-site or 4K virtual walkthrough.',
    inqTit: 'Request a Curated Shortlist',
    inqSub: 'Receive matched units and pricing comps within 24 hours.',
    inqBuy: 'Buy',
    inqRent: 'Rent',
    inqSell: 'Sell / List',
    inqName: 'Full Name',
    inqPhone: 'WhatsApp / Phone',
    inqEmail: 'Email (Optional)',
    inqZone: 'Preferred Zone',
    z1: 'Golden Square',
    z2: '5th Settlement',
    z3: 'Madinaty / Shorouk',
    z4: 'New Capital / Ring Road',
    inqType2: 'Unit Type',
    lVilla: 'Villa',
    lApt: 'Apartment',
    lTwin: 'Twin House',
    lPent: 'Penthouse',
    inqBudget: 'Target Budget (EGP)',
    inqSend: 'Submit Request',
    aiEye: 'SIERRA INTELLIGENCE OS',
    aiSub: 'Six connected real estate engines powered by live New Cairo market data.',
    aiRadarT: 'Listing Net Radar',
    aiRadarS: 'Select up to 40 units across the map and confirm instant availability.',
    ai1t: 'Intelligence Engine',
    ai1s: 'Unified market metrics, compound scores, and live valuation hub.',
    ai2t: 'Smart Match',
    ai2s: 'Weighted ranking across budget, beds, type, and zone.',
    ai3t: 'ROI Calculator',
    ai3s: 'Model EGP rental yield, annual costs, and capital appreciation.',
    ai4t: 'AVM Pricing',
    ai4s: 'Instant comparable valuation by compound, area, and finishing.',
    ai5t: 'Dream Home Advisor',
    ai5s: 'Shortlist the top three units tailored to your top priority.',
    ai6t: 'Compounds & Map',
    ai6s: 'Interactive 4K masterplan & compound performance benchmarks.',
    ai7t: '3D Virtual Tour',
    ai7s: 'Explore flagship New Cairo residences room-by-room in 4K.',
    aiLive: 'LIVE',
    ctaTit: 'Ready to Move Smarter in New Cairo?',
    ctaSub: 'List your property or request a tailored shortlist with 25% off Sierra service fees.',
    ctaBtn1: 'List Your Property',
    partEye: 'FEATURED DEVELOPER COMMUNITIES',
    cairoProjectEyebrow: 'FEATURED COMMERCIAL & MEDICAL HUB',
    cairoProjectTitle: 'Cairo Plaza — El-Mataria',
    cairoProjectBody: 'Turnkey administrative offices, clinics, and retail spaces directly facing El-Mataria Metro Station.',
    cairoProjectLink: 'View Official Announcement',
    cpdsTit: 'New Cairo Compounds & Masterplan',
    cpdsSub: 'Interactive compound intelligence, live inventory counts, and direct owner listings.',
  },
  ar: {
    crumbHome: 'الرئيسية',
    navProps: 'العقارات',
    navCpds: 'الكمبوندات',
    navTools: 'أدوات الذكاء',
    navCareers: 'الوظائف',
    navContact: 'تواصل معنا',
    tabBuy: 'شراء',
    tabRent: 'إيجار',
    tabNew: 'طروحات جديدة',
    search: 'ابحث عن وحدتك',
    mapTit: 'الخريطة التفاعلية ومستكشف الكمبوندات',
    mapSub: 'اضغط على أي كمبوند في القاهرة الجديدة لاستعراض الوحدات المتاحة وعروض المالك المباشر.',
    allCpds: 'تصفح كل الكمبوندات',
    eyeList: 'مختارات حصرية',
    featTit: 'وحدات مميزة في القاهرة الجديدة',
    featSub: 'قوائم موثقة ومختارة بعناية في التجمع الخامس والجولدن سكوير ومدينتي.',
    viewAll: 'عرض كل الكتالوج',
    whySub: 'اكتشاف بالذكاء الاصطناعي مع استشارة عقارية متخصصة في القاهرة الجديدة.',
    netTit: 'شبكة ذكاء سييرا العقارية',
    netBody: 'تنقية فورية للتكرار، ترميز موحد للوحدات، ومؤشرات أسعار دقيقة لكل كمبوند.',
    netS1L: 'تغطية الكمبوندات',
    netS2L: 'مؤشرات الأسعار',
    netS3L: 'استشارة موثقة',
    w1t: 'رادار اصطياد الوحدات',
    w1s: 'اكتشاف مباشر للوحدات وتأكيد فوري للتوافر عبر واتساب.',
    w2t: 'تقييم الأسعار الآلي AVM',
    w2s: 'تسعير دقيق لسعر المتر مقارنةً بأحدث صفقات الكمبوند.',
    w3t: 'وصول مباشر للمالك',
    w3s: 'وحدات ملاك موثقة بشفافية كاملة وخصومات حصرية.',
    w4t: 'استشارة ثنائية اللغة',
    w4s: 'دعم متكامل بالعربية والإنجليزية من الترشيح حتى التسليم.',
    eyeCpd: 'أرقى المجتمعات السكنية',
    cpdTit: 'كمبوندات القاهرة الجديدة المميزة',
    cpdSub: 'استكشف أقوى الكمبوندات ومعدلات النمو والعائد الإيجاري.',
    stat1: 'سجل وحدات منشور',
    stat2: 'كمبوند تحت التحليل',
    stat3: 'مراجعة بشرية موثقة',
    stat4: 'تخصص القاهرة الجديدة',
    eyeTesti: 'تجارب العملاء',
    testiTit: 'ثقة المشترين والمستثمرين في القاهرة',
    testiSub: 'آراء حقيقية من عائلات ومستثمرين أتمّوا صفقاتهم مع سييرا إستيتس.',
    t1n: 'كريم المصري',
    t1q: 'سييرا رشحت لنا فيلا من المالك مباشرة في ميفيدا خلال ٤٨ ساعة بدون معاينات مكررة.',
    t1r: 'مشتري فيلا · ميفيدا',
    t2n: 'نادية منصور',
    t2q: 'تحليل سعر المتر أعطانا وضوحاً كاملاً قبل تقديم عرض الشراء في إيستاون.',
    t2r: 'مستثمرة · إيستاون سوديك',
    t3n: 'طارق عبد الرحمن',
    t3q: 'دعم سلس وموثوق من الجولة الافتراضية حتى توقيع العقد.',
    t3r: 'مستأجر · ماونتن فيو أي سيتي',
    perfTit: 'اختيارك المثالي بدقة متناهية',
    perfSub: 'شاركنا مواصفاتك ليقوم فريقنا والذكاء الاصطناعي بتجهيز أفضل الترشيحات.',
    pc1t: 'حدد متطلباتك',
    pc1s: 'اختر الكمبوند، نوع الوحدة، عدد الغرف، والميزانية.',
    pc2t: 'ترشيح ذكي فوري',
    pc2s: 'مطابقة تلقائية مع الوحدات المتاحة في القاهرة الجديدة.',
    pc3t: 'معاينة خاصة',
    pc3s: 'احجز معاينة ميدانية أو جولة افتراضية 4K.',
    inqTit: 'اطلب ترشيح وحدات مخصص',
    inqSub: 'استلم قائمة مطابقة ومقارنة أسعار خلال ٢٤ ساعة.',
    inqBuy: 'شراء',
    inqRent: 'إيجار',
    inqSell: 'بيع / عرض وحدة',
    inqName: 'الاسم الكامل',
    inqPhone: 'رقم الهاتف / واتساب',
    inqEmail: 'البريد الإلكتروني (اختياري)',
    inqZone: 'المنطقة المفضلة',
    z1: 'الجولدن سكوير',
    z2: 'التجمع الخامس',
    z3: 'مدينتي / الشروق',
    z4: 'العاصمة / الدائري',
    inqType2: 'نوع الوحدة',
    lVilla: 'فيلا',
    lApt: 'شقة',
    lTwin: 'توين هاوس',
    lPent: 'بنتهاوس',
    inqBudget: 'الميزانية المستهدفة (جنيه)',
    inqSend: 'إرسال الطلب',
    aiEye: 'نظام ذكاء سييرا',
    aiSub: 'ستة محركات عقارية متكاملة تعمل على بيانات سوق القاهرة الجديدة الحية.',
    aiRadarT: 'رادار اصطياد الوحدات',
    aiRadarS: 'اختر حتى ٤٠ وحدة من الخريطة واطلب تأكيد التوافر الفوري.',
    ai1t: 'محرك الذكاء العقاري',
    ai1s: 'مؤشرات السوق الموحدة وتقييمات الكمبوندات.',
    ai2t: 'المطابقة الذكية',
    ai2s: 'ترتيب دقيق حسب الميزانية والغرف والنوع والمنطقة.',
    ai3t: 'حاسبة العائد ROI',
    ai3s: 'حساب العائد الإيجاري ونمو رأس المال بالجنيه المصري.',
    ai4t: 'محرك التسعير AVM',
    ai4s: 'تقدير فوري لقيمة الوحدة حسب الكمبوند والمساحة والتشطيب.',
    ai5t: 'مستشار المنزل',
    ai5s: 'ترشيح أفضل ثلاث وحدات بناءً على أولويتك القصوى.',
    ai6t: 'الكمبوندات والخريطة',
    ai6s: 'مخطط تفاعلي 4K ومؤشرات أداء الكمبوندات.',
    ai7t: 'جولة افتراضية 3D',
    ai7s: 'تجوّل داخل أرقى وحدات القاهرة الجديدة غرفة بغرفة.',
    aiLive: 'مباشر',
    ctaTit: 'جاهز لقرار عقاري أذكى في القاهرة الجديدة؟',
    ctaSub: 'أضف وحدتك أو اطلب ترشيحاً مخصصاً مع خصم ٢٥٪ على رسوم الخدمة.',
    ctaBtn1: 'أضف وحدتك',
    partEye: 'أبرز المطورين والمجتمعات العمرانية',
    cairoProjectEyebrow: 'مشروع تجاري وطبي مميز',
    cairoProjectTitle: 'كايرو بلازا — المطرية',
    cairoProjectBody: 'مكاتب إدارية وعيادات ومحلات تجارية جاهزة أمام محطة مترو المطرية مباشرة.',
    cairoProjectLink: 'عرض الإعلان الرسمي',
    cpdsTit: 'كمبوندات ومخطط القاهرة الجديدة',
    cpdsSub: 'ذكاء الكمبوندات التفاعلي، أعداد الوحدات المتاحة، وعروض الملاك المباشرين.',
  },
};

interface SiteContextValue {
  lang: SiteLang;
  isAr: boolean;
  theme: SiteTheme;
  setLang: (l: SiteLang) => void;
  toggleLang: () => void;
  setTheme: (th: SiteTheme) => void;
  toggleTheme: () => void;
  t: (key: string) => string;
}

const SiteContext = createContext<SiteContextValue | null>(null);

export function SiteProvider({
  children,
  defaultTheme = 'dark',
}: {
  children: React.ReactNode;
  defaultTheme?: SiteTheme;
}) {
  const [lang, setLangState] = useState<SiteLang>('en');
  const [theme, setThemeState] = useState<SiteTheme>(defaultTheme);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.dataset.theme = theme;
    }
  }, [lang, theme]);

  const setLang = useCallback((l: SiteLang) => setLangState(l), []);
  const toggleLang = useCallback(() => setLangState((prev) => (prev === 'en' ? 'ar' : 'en')), []);
  const setTheme = useCallback((th: SiteTheme) => setThemeState(th), []);
  const toggleTheme = useCallback(() => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark')), []);

  const t = useCallback(
    (key: string) => DICT[lang][key] ?? DICT.en[key] ?? key,
    [lang],
  );

  return (
    <SiteContext.Provider
      value={{
        lang,
        isAr: lang === 'ar',
        theme,
        setLang,
        toggleLang,
        setTheme,
        toggleTheme,
        t,
      }}
    >
      {children}
    </SiteContext.Provider>
  );
}

export function useSite(): SiteContextValue {
  const ctx = useContext(SiteContext);
  if (!ctx) {
    return {
      lang: 'en',
      isAr: false,
      theme: 'dark',
      setLang: () => {},
      toggleLang: () => {},
      setTheme: () => {},
      toggleTheme: () => {},
      t: (k) => DICT.en[k] ?? k,
    };
  }
  return ctx;
}
