export const LAYLA_VALID_CATEGORIES = [
  'outreach',
  'intent_reply',
  'followup',
  'commission_and_terms',
] as const;

export type LaylaScriptCategory = (typeof LAYLA_VALID_CATEGORIES)[number] | 'custom';

export interface LaylaScriptRecord {
  id: string | null;
  key: string;
  category: LaylaScriptCategory;
  title_ar: string;
  trigger_hint: string;
  body_ar: string;
  is_active: boolean;
  updated_at: string | null;
  seeded: boolean;
}

export const LAYLA_SCRIPTS_SEED: Array<
  Omit<LaylaScriptRecord, 'id' | 'is_active' | 'updated_at' | 'seeded'>
> = [
  {
    key: 'opening_buyer',
    category: 'outreach',
    title_ar: 'رسالة الترحيب الافتتاحية للمشتري',
    trigger_hint: 'تُرسل تلقائياً عند تسجيل طلب شراء أو معاينة جديد',
    body_ar:
      'أهلا بحضرتك مع فريق سييرا العقارية في التجمع الخامس. استلمنا طلبك وجاري ترشيح أفضل الوحدات المتاحة حاليا من الملاك والمطورين. لو تحب نوقف الرسائل في أي وقت اكتب إلغاء.',
  },
  {
    key: 'opening_owner',
    category: 'outreach',
    title_ar: 'رسالة التواصل مع المالك المباشر',
    trigger_hint: 'تُرسل عند استلام عرض وحدة من مالك مباشر',
    body_ar:
      'أهلا بحضرتك من شركة سييرا العقارية. بخصوص الوحدة المعروضة من طرفكم في القاهرة الجديدة، نرجو تأكيد السعر الحالي وتوفر المعاينة لعرضها على عملائنا الجادين. للانسحاب اكتب إلغاء.',
  },
  {
    key: 'intent_viewing_slot',
    category: 'intent_reply',
    title_ar: 'الرد على طلب تحديد موعد معاينة',
    trigger_hint: 'عند ذكر العميل رغبته في المعاينة أو زيارة الكمبوند',
    body_ar:
      'بكل سرور نرتب لحضرتك المعاينة في الموعد المناسب. نرجو تأكيد اليوم والساعة المفضلة وسيتواصل معك المستشار المختص لتأكيد تصريح الدخول.',
  },
  {
    key: 'followup_48h',
    category: 'followup',
    title_ar: 'متابعة بعد ٤٨ ساعة من إرسال الترشيحات',
    trigger_hint: 'متابعة آلية للعملاء دون رد بعد يومين',
    body_ar:
      'أهلا بحضرتك مرة أخرى من سييرا العقارية. حابين نطمئن هل الترشيحات المرسلة مناسبة لميزانيتك أم نجهز اختيارات أخرى في التجمع الخامس. لإيقاف المتابعة اكتب إلغاء.',
  },
  {
    key: 'commission_policy',
    category: 'commission_and_terms',
    title_ar: 'توضيح عمولة الوساطة والشروط',
    trigger_hint: 'عند سؤال العميل أو المالك عن نسبة العمولة الرسمية',
    body_ar:
      'نسبة العمولة الرسمية في شركة سييرا العقارية متوافقة مع أعراف السوق المصري ويتم توضيحها كتابياً قبل توقيع العقود النهائية دون أي رسوم خفية.',
  },
];

export function validateLaylaScriptInput(input: {
  key?: string;
  title_ar?: string;
  body_ar: string;
}): { ok: true } | { ok: false; error: string } {
  const body = String(input.body_ar ?? '').trim();
  if (body.length < 5) {
    return { ok: false, error: 'Script body must be at least 5 characters' };
  }
  if (/[\u{1F300}-\u{1FAFF}]/u.test(body)) {
    return { ok: false, error: 'Emojis are not permitted in official Layla WhatsApp scripts' };
  }
  if (input.key?.startsWith('opening_') && /\{[^}]+\}/.test(body)) {
    return { ok: false, error: 'Placeholders like {name} are not allowed in opening messages' };
  }
  return { ok: true };
}
