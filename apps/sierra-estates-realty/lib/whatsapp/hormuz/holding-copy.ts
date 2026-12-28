/**
 * hormuz/compose.ts — استبدال composeHolding بسطر واحد لكل سبب تسليم.
 *
 * المشكلة في النسخة الحالية: كل تسليم بيطلع نفس الجملة
 * «تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.»
 * حتى "السلام عليكم" و"عايز شقة في هايد بارك" من غير كمبوند. العميل بيسأل
 * سؤال بسيط وبياخد جواب محامي.
 *
 * ده الاستبدال: نفس النبرة، بس كل سبب بيقول حاجته. الممنوع واحد في الكل:
 * مفيش رقم، مفيش وعد بميعاد، مفيش "تم الحجز".
 */

export const HOLDING_AR: Record<string, string> = {
  viewing: 'المعاينة بتتظبط مع المستشار المسؤول. هستأكد من المواعيد المتاحة وأرد عليك.',
  negotiation: 'السعر النهائي مش من حقي أنا أقوله. هستأكد وأرد عليك.',
  payment_terms: 'أنظمة السداد بتتحدد مع المستشار. هستأكد وأرد عليك.',
  legal: 'الجزء القانوني بيتابع مع المستشار المسؤول. هستأكد وأرد عليك.',
  out_of_scope: 'تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.',
  no_eligible_match: 'مفيش عندي حاجة مطابقة لطلبك دلوقتي. هستأكد وأرد عليك.',
  ambiguous: 'ممكن توضحلي الكمبوند أو المساحة أو الميزانية اللي في دماغك؟',
  greeting: 'أهلاً بحضرتك 🌿 بتدور على حاجة في كمبوند معين؟',
  data_does_not_answer: 'تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.',
  guard_blocked: 'تمام يا فندم، هستأكد من الحاجة دي وأرد عليك.',
  undescribable_unit: 'هستأكد من تفاصيل الوحدة دي وأرد عليك.',
  photos: 'الصور مش بتتبعت من هنا. هستأكد وأرد عليك.',
};

export const HOLDING_EN: Record<string, string> = {
  viewing: 'Viewings are arranged by the consultant handling your file. Let me check the available times and come back to you.',
  negotiation: 'The final price is not mine to quote. Let me confirm and come back to you.',
  payment_terms: 'Payment terms are set with the consultant. Let me confirm and come back to you.',
  legal: 'The legal side is handled by the consultant. Let me confirm and come back to you.',
  out_of_scope: 'Let me confirm that and come back to you.',
  no_eligible_match: 'I do not have anything matching that right now. Let me confirm and come back to you.',
  ambiguous: 'Which compound, area or budget do you have in mind?',
  greeting: 'Hello 🌿 Is there a particular compound you are looking at?',
  data_does_not_answer: 'Let me confirm that and come back to you.',
  guard_blocked: 'Let me confirm that and come back to you.',
  undescribable_unit: 'Let me check the details of that unit and come back to you.',
  photos: 'Photos are not sent from here. Let me confirm and come back to you.',
};

/** بيحل محل composeHolding(parsed) — نفس التوقيع، بزيادة السبب. */
export function holdingFor(reason: string | undefined, language: 'ar' | 'en'): string {
  const map = language === 'ar' ? HOLDING_AR : HOLDING_EN;
  return map[reason ?? ''] ?? map.out_of_scope;
}
