interface Opening { id: string; title: string; description: string }
interface CareersCopy { label: string; title: string; intro: string; openingsTitle: string; openings: Opening[]; openingsPending: string; applicationTitle: string; applicationPending: string; noCv: string }

/** No unapproved role, salary, benefit or review-time promises. */
export const careersContent: Record<'en' | 'ar', CareersCopy> = {
  en: {
    label: 'Careers at Sierra Estates', title: 'Your next step in real estate.',
    intro: 'Explore work with Sierra Estates in the New Cairo property market.',
    openingsTitle: 'Open roles', openings: [],
    openingsPending: 'Role details will be published here once confirmed.',
    applicationTitle: 'About your application',
    applicationPending: 'The application questionnaire is being updated. It will ask about your experience and work preferences.',
    noCv: 'No CV upload is required.',
  },
  ar: {
    label: 'العمل مع سييرا إيستيتس', title: 'خطوتك الجاية في العقارات.',
    intro: 'تعرّف على فرص العمل مع سييرا إيستيتس في سوق عقارات القاهرة الجديدة.',
    openingsTitle: 'الوظائف المتاحة', openings: [],
    openingsPending: 'تفاصيل الوظائف هتظهر هنا بعد تأكيدها.',
    applicationTitle: 'عن التقديم',
    applicationPending: 'بنحدّث استبيان التقديم. الأسئلة هتكون عن خبرتك وطريقة العمل المناسبة ليك.',
    noCv: 'التقديم من غير رفع CV.',
  },
};
