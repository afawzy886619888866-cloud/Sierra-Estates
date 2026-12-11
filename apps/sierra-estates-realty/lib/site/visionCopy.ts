/**
 * Copy for the vision hero, shared by /vision and the home page hero.
 *
 * Numbers: 350+ brokerage companies, 1,500+ freelance brokers and ~32,000 units
 * are the owner's own stated figures (voice note, 2026-12-04). The compound
 * count is read from the registry at render time, never hard-coded.
 */
export const VISION_COPY = {
  en: {
    eyebrow: 'Our vision · 2026',
    title: 'The strongest inventory in New Cairo.',
    accent: 'Rent & resale. One platform.',
    lead: 'We are the first and only property platform built exclusively for rent and resale in New Cairo, served by the only proptech in Egypt. AI agents work in the background to bring you the best unit, at the best value, in the shortest possible time.',
    otherLabel: 'بالعربية',
    other: 'أول وأقوى منصة متخصصة في البيع والإيجار في القاهرة الجديدة، يدعمها أقوى وأول شركة بروبتك في مصر. وكلاء ذكاء اصطناعي يعملون في الخلفية لتوصيلك إلى أفضل وحدة بأفضل قيمة في أسرع وقت، لنساعدك في إيجاد منزلك الجديد أو اختيار أفضل استثمار بأحدث تقنيات الذكاء الاصطناعي.',
    vision: 'Our vision is to become the strongest network and inventory in East Cairo, helping every client find a new home, or pick the best investment, with the most advanced AI available.',
    cta1: 'Tell us what you want',
    cta2: 'See the inventory map',
    compounds: 'Compounds mapped',
    firms: 'Brokerage companies',
    brokers: 'Freelance brokers',
    units: 'Rent & resale units, Fifth Settlement',
    imageAlt: 'AI property intelligence above New Cairo',
    stepsTitle: 'How the machine works',
    steps: [
      ['01', 'Agents scan', 'AI agents sweep listings, brokers and developer feeds across New Cairo every day.'],
      ['02', 'Advisors verify', 'A human advisor confirms availability, price per m² and the payment plan before anything reaches you.'],
      ['03', 'You decide', 'You receive a shortlist of the best-value units, not a list of ads. Then we negotiate.'],
    ],
    closing: 'The best decisions, AI-driven.',
  },
  ar: {
    eyebrow: 'رؤيتنا · ٢٠٢٦',
    title: 'أقوى مخزون عقاري في القاهرة الجديدة.',
    accent: 'بيع وإيجار. منصة واحدة.',
    lead: 'نحن أول وأقوى منصة متخصصة في البيع والإيجار في القاهرة الجديدة، يدعمها أقوى وأول شركة بروبتك في مصر. وكلاء ذكاء اصطناعي يعملون في الخلفية لتوصيلك إلى أفضل وحدة بأفضل قيمة في أسرع وقت ممكن.',
    otherLabel: 'In English',
    other: 'We are the first and only property platform built exclusively for rent and resale in New Cairo, powered by the only proptech in Egypt. AI agents work in the background to bring you the best unit at the best value in the shortest time.',
    vision: 'رؤيتنا أن نكون أقوى شبكة ومخزون عقاري في شرق القاهرة، نساعد كل عميل في إيجاد منزله الجديد أو اختيار أفضل استثمار بأحدث تقنيات الذكاء الاصطناعي المتاحة.',
    cta1: 'قول لنا عايز إيه',
    cta2: 'شوف خريطة المخزون',
    compounds: 'كمبوند على الخريطة',
    firms: 'شركة تسويق عقاري',
    brokers: 'سمسار مستقل',
    units: 'وحدة بيع وإيجار في التجمع الخامس',
    imageAlt: 'ذكاء اصطناعي فوق القاهرة الجديدة',
    stepsTitle: 'كيف تعمل المنصة',
    steps: [
      ['٠١', 'الوكلاء يفحصون', 'وكلاء ذكاء اصطناعي يمسحون إعلانات السماسرة والمطورين في القاهرة الجديدة يومياً.'],
      ['٠٢', 'المستشار يتحقق', 'مستشار بشري يؤكد الإتاحة وسعر المتر وخطة السداد قبل أن يصلك أي عرض.'],
      ['٠٣', 'أنت تقرر', 'تستلم قائمة بأفضل الوحدات قيمة، لا قائمة إعلانات. ثم نتفاوض لك.'],
    ],
    closing: 'أفضل القرارات، مدعومة بالذكاء الاصطناعي.',
  },
} as const;
