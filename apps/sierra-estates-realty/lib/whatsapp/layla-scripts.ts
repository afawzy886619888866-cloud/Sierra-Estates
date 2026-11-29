import 'server-only';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';

export type LaylaScriptCategory =
  | 'outreach'
  | 'intent_reply'
  | 'followup'
  | 'commission_and_terms';

export interface LaylaScriptSeedItem {
  key: string;
  category: LaylaScriptCategory;
  title_ar: string;
  trigger_hint: string;
  body_ar: string;
}

export interface LaylaScriptRecord extends LaylaScriptSeedItem {
  id: string | null;
  is_active: boolean;
  updated_at: string | null;
  seeded: boolean;
}

export const LAYLA_EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/u;

export const LAYLA_VALID_CATEGORIES: readonly LaylaScriptCategory[] = [
  'outreach',
  'intent_reply',
  'followup',
  'commission_and_terms',
];

export const LAYLA_SCRIPTS_SEED: LaylaScriptSeedItem[] = [
  {
    key: 'opening_message',
    category: 'outreach',
    title_ar: 'الرسالة الافتتاحية',
    trigger_hint: 'أول رسالة تُرسل للمالك عبر خطوط الواتساب الأربعة',
    body_ar:
      'مساء الخير يا فندم، مع حضرتك ليلى، أول بوت مستشار عقاري عربي خاص بشركة سييرا إستيتس. بنطمن لو حضرتك معاك وحدة متاحة للبيع أو للإيجار في التجمع الخامس، هستأذن حضرتك ترسلها لنا وهيتم عمل إعلان ممول لجميع الوحدات وبدون أي تكلفة على حضرتك. لو الوحدة متاحة هستأذنك تبعت لي تفاصيلها، ولو مش متاحة قل لي هتبقى متاحة إمتى. وبنشكرك على وقت حضرتك وبنعتذر لو كنا أزعجناك. لإلغاء الرسائل المرسلة، أستأذنك ابعت لنا كلمة إلغاء.',
  },
  {
    key: 'pf_lead_opening_message',
    category: 'outreach',
    title_ar: 'الرسالة الأولى لعميل وحدة محددة (Property Finder)',
    trigger_hint: 'أول رسالة لعميل بيسأل على وحدة معينة من Property Finder',
    body_ar:
      'مساء الخير يا فندم، مع حضرتك ليلى من Sierra Estates 🌿 جاري التواصل مع المالك للتأكد من توافر الوحدة، وأستأذن حضرتك تقول لي حابب تبدأ من إمتى؟ وكمان لو سجلت طلبك بالضبط على صفحتنا: https://sierra-estates.net/ar/request هتاخد خصم 25% على عمولة الخدمة، والـ AI عندنا هيختار لك أفضل وحدة بأفضل قيمة في التجمع الخامس من مخزون مجمع بالتعاون مع أكتر من 300 شركة عقارية و1000 بروكر.',
  },
  {
    key: 'available_no_details',
    category: 'intent_reply',
    title_ar: 'رد: الوحدة متاحة بدون تفاصيل أو صور',
    trigger_hint: 'رد المالك: متاحة / موجودة بدون تفاصيل أو صور',
    body_ar:
      'ممتاز جداً يا فندم. هستأذن حضرتك تبعت لنا صور حديثة للوحدة، مع توضيح المساحة، عدد الغرف، التشطيب، والسعر المطلوب عشان نقدر نجهز لها الإعلان الممول ونرشحها لأقرب عملاء جاهزين للمعاينة في التجمع الخامس.',
  },
  {
    key: 'details_received',
    category: 'intent_reply',
    title_ar: 'رد: تم استلام التفاصيل والصور',
    trigger_hint: 'وصول تفاصيل أو صور للوحدة من المالك',
    body_ar:
      'تسلم يا فندم، تم استلام التفاصيل والصور بنجاح وتسجيل الوحدة على نظام سييرا إستيتس. هيتم مراجعتها وتجهيز الإعلان الممول، وهنتواصل مع حضرتك فور وجود عميل جاد وجاهز للمعاينة. شكراً لوقتك وتعاونك معانا.',
  },
  {
    key: 'not_available',
    category: 'intent_reply',
    title_ar: 'رد: الوحدة غير متاحة / مأجرة',
    trigger_hint: 'رد المالك: اتباعت / اتأجرت / مش متاحة',
    body_ar:
      'تمام يا فندم، ربنا يبارك لحضرتك فيها. هستأذنك لو تعرفنا تقريباً هتبقى متاحة إمتى أو ميعاد انتهاء العقد الحالي، عشان نسجلها عندنا ونتواصل مع حضرتك قبلها بوقت كافي بدون أي إزعاج.',
  },
  {
    key: 'broker_intro',
    category: 'intent_reply',
    title_ar: 'رد: أنا بروكر / شركة تسويق',
    trigger_hint: 'المرسل يعرّف عن نفسه كبروكر أو شركة تسويق',
    body_ar:
      'أهلاً بحضرتك يا فندم، يشرفنا جداً التعاون معاك. إحنا في سييرا إستيتس بنشتغل بشبكة شراكات مع البروكرز والشركات في التجمع الخامس والقاهرة الجديدة. لو عندك وحدات دايركت متاحة للبيع أو الإيجار ابعت لنا تفاصيلها وصورها، وهنسوقها معاك بنظام المشاركة المعتاد وهنتواصل معاك أول ما يكون عندنا عميل مناسب للمعاينة.',
  },
  {
    key: 'who_are_you',
    category: 'intent_reply',
    title_ar: 'رد: إنتوا مين وإزاي الإعلان مجاني',
    trigger_hint: 'سؤال عن هوية الشركة أو سبب مجانية الخدمة',
    body_ar:
      'إحنا شركة سييرا إستيتس للاستشارات والوساطة العقارية في التجمع الخامس، بنعتمد على الذكاء الاصطناعي في تحليل السوق وترشيح الوحدات للعملاء الجادين. الإعلان الممول والتسويق بيكونوا مجاناً بالكامل من طرفنا، ومفيش أي تكلفة على المالك غير العمولة المتعارف عليها فقط في حالة إتمام البيع أو الإيجار بنجاح.',
  },
  {
    key: 'opt_out',
    category: 'intent_reply',
    title_ar: 'رد: إلغاء الرسائل',
    trigger_hint: 'استلام كلمة إلغاء أو أي صيغة من صيغ الإلغاء — يُرسل مرة واحدة فقط',
    body_ar:
      'تم إلغاء تسجيل رقم حضرتك من قائمة الرسائل بنجاح، ومش هتوصل لحضرتك أي رسائل تانية مننا. بنعتذر عن أي إزعاج وبنتمنى لحضرتك يوم سعيد.',
  },
  {
    key: 'followup_48h',
    category: 'followup',
    title_ar: 'متابعة بعد 48 ساعة لعدم إرسال الصور',
    trigger_hint: 'مر 48 ساعة بعد رد متاحة بدون استلام صور أو تفاصيل',
    body_ar:
      'مساء الخير يا فندم، مع حضرتك ليلى من سييرا إستيتس. بفكر حضرتك بلطف بخصوص صور الوحدة عشان نبدأ في الإعلان الممول المجاني ونرشحها للعملاء الجادين. ابعتها في أي وقت يناسبك، وبنشكرك على وقتك.',
  },
  {
    key: 'commission_rate',
    category: 'commission_and_terms',
    title_ar: 'سؤال: نسبة العمولة كام',
    trigger_hint: 'سؤال صريح عن نسبة العمولة',
    body_ar:
      'العمولة عندنا هي النسبة المتعارف عليها في السوق العقاري، وبتكون فقط في حالة إتمام البيع أو الإيجار بنجاح وتوقيع العقد. في الإيجار بتكون عمولة السوق المعتادة، وفي البيع بتكون النسبة المتعارف عليها من قيمة الصفقة. ومفيش أي رسوم أو تكاليف نهائياً قبل التنفيذ، سواء للتسويق أو للإعلان الممول.',
  },
  {
    key: 'upfront_fees',
    category: 'commission_and_terms',
    title_ar: 'سؤال: هل في مصاريف مقدم أو رسوم إعلان',
    trigger_hint: 'سؤال عن رسوم مقدمة أو تكاليف إعلان',
    body_ar:
      'لا يا فندم نهائياً، مفيش أي مصاريف مقدم ولا أي تكلفة للتسويق أو الإعلانات الممولة. شركة سييرا إستيتس بتتحمل تكلفة الإعلان الممول والتسويق بالكامل، ومفيش أي التزام مالي على حضرتك إلا بعد إتمام التعاقد الفعلي مع العميل.',
  },
  {
    key: 'commission_negotiation',
    category: 'commission_and_terms',
    title_ar: 'اعتراض: العمولة عالية / ممكن تخفيض',
    trigger_hint: 'اعتراض على العمولة أو طلب تخفيضها',
    body_ar:
      'مقدرين جداً كلام حضرتك يا فندم، وأهم حاجة عندنا إننا نحقق لحضرتك أفضل سعر وأسرع تنفيذ للوحدة. لو الوحدة متاحة ومعانا تفاصيلها وصورها، نقدر نبدأ تسويقها فوراً، وعند الجدّية ووجود عرض فعلي من عميل، أحد مستشارينا العقاريين هيتواصل مع حضرتك مباشرة لمناقشة كل التفاصيل بما يرضي جميع الأطراف.',
  },
  {
    key: 'broker_terms',
    category: 'commission_and_terms',
    title_ar: 'سؤال البروكر: شروط التعاون ونسبة المشاركة',
    trigger_hint: 'بروكر يسأل عن شروط التعاون ونسبة المشاركة',
    body_ar:
      'أهلاً بحضرتك يا فندم. التعاون معانا بيكون بنظام المشاركة المعتاد في السوق (50 / 50) على العمولة المحصلة، بشرط إن الوحدة تكون دايركت مع حضرتك وتفاصيلها وسعرها محدثين. بنوثق بيانات العميل وميعاد المعاينة بوضوح قبل النزول عشان نضمن حق الطرفين، ويشرفنا جداً الشغل معاك في التجمع الخامس والقاهرة الجديدة.',
  },
  {
    key: 'request_call',
    category: 'commission_and_terms',
    title_ar: 'طلب مكالمة أو تفاصيل تعاقدية',
    trigger_hint: 'المرسل يطلب مكالمة أو تفاصيل التعاقد',
    body_ar:
      'تحت أمر حضرتك يا فندم. هستأذنك تأكد لنا الوقت المناسب لحضرتك للمكالمة، وهخلي أحد مستشاري سييرا إستيتس يتواصل معاك مباشرة لتوضيح كل تفاصيل التعاون والإجابة على أي استفسار.',
  },
];

export function validateLaylaScriptInput(input: {
  key: string;
  title_ar?: string | null;
  body_ar: string;
}): { ok: true } | { ok: false; error: string } {
  const body = String(input.body_ar ?? '').trim();
  const title = String(input.title_ar ?? '').trim();
  if (!body) {
    return { ok: false, error: 'Script body cannot be empty' };
  }
  if (LAYLA_EMOJI_RE.test(body) || (title && LAYLA_EMOJI_RE.test(title))) {
    return { ok: false, error: 'Emojis are strictly forbidden in Layla scripts' };
  }
  if (input.key === 'opening_message') {
    if (/\{[^}]+\}/.test(body)) {
      return { ok: false, error: 'Dynamic placeholders ({...}) are forbidden in opening_message' };
    }
    if (!body.includes('إلغاء')) {
      return { ok: false, error: 'opening_message must keep the exact Arabic opt-out word إلغاء' };
    }
  }
  return { ok: true };
}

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

export async function loadActiveLaylaScripts(): Promise<{
  scripts: LaylaScriptRecord[];
  source: 'supabase' | 'seed';
}> {
  const sb = safeSupabase();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('bot_scripts')
        .select('id, key, category, title_ar, trigger_hint, body_ar, is_active, updated_at')
        .eq('is_active', true)
        .order('key', { ascending: true })
        .limit(200);
      if (!error && Array.isArray(data) && data.length > 0) {
        const dbByKey = new Map<string, LaylaScriptRecord>();
        for (const r of data as Array<Record<string, unknown>>) {
          const key = String(r.key ?? '');
          if (!key) continue;
          dbByKey.set(key, {
            id: typeof r.id === 'string' ? r.id : null,
            key,
            category: (r.category as LaylaScriptCategory) ?? 'intent_reply',
            title_ar: String(r.title_ar ?? key),
            trigger_hint: String(r.trigger_hint ?? ''),
            body_ar: String(r.body_ar ?? ''),
            is_active: Boolean(r.is_active ?? true),
            updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
            seeded: false,
          });
        }
        const merged: LaylaScriptRecord[] = LAYLA_SCRIPTS_SEED.map((s) =>
          dbByKey.get(s.key) ?? {
            ...s,
            id: null,
            is_active: true,
            updated_at: null,
            seeded: true,
          },
        );
        for (const [k, row] of dbByKey.entries()) {
          if (!LAYLA_SCRIPTS_SEED.some((s) => s.key === k)) merged.push(row);
        }
        return { scripts: merged, source: 'supabase' };
      }
    } catch {
      // fall through to seed
    }
  }

  return {
    scripts: LAYLA_SCRIPTS_SEED.map((s) => ({
      ...s,
      id: null,
      is_active: true,
      updated_at: null,
      seeded: true,
    })),
    source: 'seed',
  };
}

export async function laylaScriptBody(key: string): Promise<string | null> {
  const { scripts } = await loadActiveLaylaScripts();
  const match = scripts.find((s) => s.key === key && s.is_active);
  return match ? match.body_ar : null;
}
