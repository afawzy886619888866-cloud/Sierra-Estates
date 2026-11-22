-- 20261122_056 — Layla (ليلى) WhatsApp bot scripts registry + strict opt-out
-- Two tables backing the admin "Bot Scripts (Layla)" editor and the STRICT,
-- system-wide do-not-contact guard:
--   bot_scripts — the official Arabic outreach / intent-reply / follow-up /
--                 commission-and-terms scripts (Layla's voice). The bot
--                 router (workflows/lib/inbox.js + outreach engine) reads
--                 ACTIVE rows here and falls back to the versioned repo seed
--                 config/layla-scripts.seed.json when Supabase is unavailable.
--                 Content rules: NO emojis, NO {placeholders} in the opening
--                 message, exact opt-out word إلغاء preserved.
--   opt_out     — canonical do-not-contact registry. phone_normalized is the
--                 digits-only canonical format (Arabic-Indic digits → ASCII,
--                 +/spaces/dashes/@c.us stripped, Egyptian numbers prefixed
--                 with 20, e.g. 2010XXXXXXXX). Every outbound path (all 4
--                 OpenWA lines, whatsapp_queue dispatcher, owner-outreach,
--                 admin send/schedule routes, webhook replies) MUST check
--                 this table and hard-block + log skipped_opt_out.
-- Service-role access only (admin APIs + runner); RLS enabled with a
-- service_role_all policy so public keys read nothing.
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.bot_scripts (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key          TEXT NOT NULL,                 -- opening_message | available_no_details | ... | request_call
    category     TEXT NOT NULL,                 -- outreach | intent_reply | followup | commission_and_terms
    title_ar     TEXT,                          -- Arabic display title in the admin editor
    trigger_hint TEXT,                          -- when this script fires (editor hint)
    body_ar      TEXT NOT NULL,                 -- the exact Arabic script body (no emojis, no {placeholders})
    is_active    BOOLEAN NOT NULL DEFAULT TRUE, -- admin toggle; inactive rows are skipped by the router
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT bot_scripts_key_uidx UNIQUE (key),
    CONSTRAINT bot_scripts_category_chk CHECK (category IN ('outreach','intent_reply','followup','commission_and_terms'))
);

ALTER TABLE public.bot_scripts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON public.bot_scripts;
CREATE POLICY "service_role_all" ON public.bot_scripts
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- keep updated_at honest on every admin edit
CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS bot_scripts_touch_updated_at ON public.bot_scripts;
CREATE TRIGGER bot_scripts_touch_updated_at
  BEFORE UPDATE ON public.bot_scripts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.opt_out (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Canonical digits-only identity (normalizePhoneCanonical): unique + indexed
    phone_normalized TEXT NOT NULL,
    raw_phone        TEXT,                       -- exactly as received (JID, +20..., 01...) — never rendered publicly
    trigger_message  TEXT,                       -- the exact inbound message that triggered the block
    source_line      TEXT,                       -- which WhatsApp line/session received it (line-1..6 / web / admin)
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT opt_out_phone_normalized_uidx UNIQUE (phone_normalized)
);

ALTER TABLE public.opt_out ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON public.opt_out;
CREATE POLICY "service_role_all" ON public.opt_out
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS opt_out_created_at_idx ON public.opt_out (created_at DESC);

-- ── Seed: the 13 official Layla scripts (idempotent; never overwrites admin
--    edits already present — DO NOTHING on conflict). The seed script
--    scripts/seed-layla-scripts.mjs performs the content re-sync instead.
INSERT INTO public.bot_scripts (key, category, title_ar, trigger_hint, body_ar) VALUES
('opening_message', 'outreach', 'الرسالة الافتتاحية', 'أول رسالة تُرسل للمالك عبر خطوط الواتساب الأربعة',
 'مساء الخير يا فندم، مع حضرتك ليلى، أول بوت مستشار عقاري عربي خاص بشركة سييرا إستيتس. بنطمن لو حضرتك معاك وحدة متاحة للبيع أو للإيجار في التجمع الخامس، هستأذن حضرتك ترسلها لنا وهيتم عمل إعلان ممول لجميع الوحدات وبدون أي تكلفة على حضرتك. لو الوحدة متاحة هستأذنك تبعت لي تفاصيلها، ولو مش متاحة قل لي هتبقى متاحة إمتى. وبنشكرك على وقت حضرتك وبنعتذر لو كنا أزعجناك. لإلغاء الرسائل المرسلة، أستأذنك ابعت لنا كلمة إلغاء.'),
('available_no_details', 'intent_reply', 'رد: الوحدة متاحة بدون تفاصيل أو صور', 'رد المالك: متاحة / موجودة بدون تفاصيل أو صور',
 'ممتاز جداً يا فندم. هستأذن حضرتك تبعت لنا صور حديثة للوحدة، مع توضيح المساحة، عدد الغرف، التشطيب، والسعر المطلوب عشان نقدر نجهز لها الإعلان الممول ونرشحها لأقرب عملاء جاهزين للمعاينة في التجمع الخامس.'),
('details_received', 'intent_reply', 'رد: تم استلام التفاصيل والصور', 'وصول تفاصيل أو صور للوحدة من المالك',
 'تسلم يا فندم، تم استلام التفاصيل والصور بنجاح وتسجيل الوحدة على نظام سييرا إستيتس. هيتم مراجعتها وتجهيز الإعلان الممول، وهنتواصل مع حضرتك فور وجود عميل جاد وجاهز للمعاينة. شكراً لوقتك وتعاونك معانا.'),
('not_available', 'intent_reply', 'رد: الوحدة غير متاحة / مأجرة', 'رد المالك: اتباعت / اتأجرت / مش متاحة',
 'تمام يا فندم، ربنا يبارك لحضرتك فيها. هستأذنك لو تعرفنا تقريباً هتبقى متاحة إمتى أو ميعاد انتهاء العقد الحالي، عشان نسجلها عندنا ونتواصل مع حضرتك قبلها بوقت كافي بدون أي إزعاج.'),
('broker_intro', 'intent_reply', 'رد: أنا بروكر / شركة تسويق', 'المرسل يعرّف عن نفسه كبروكر أو شركة تسويق',
 'أهلاً بحضرتك يا فندم، يشرفنا جداً التعاون معاك. إحنا في سييرا إستيتس بنشتغل بشبكة شراكات مع البروكرز والشركات في التجمع الخامس والقاهرة الجديدة. لو عندك وحدات دايركت متاحة للبيع أو الإيجار ابعت لنا تفاصيلها وصورها، وهنسوقها معاك بنظام المشاركة المعتاد وهنتواصل معاك أول ما يكون عندنا عميل مناسب للمعاينة.'),
('who_are_you', 'intent_reply', 'رد: إنتوا مين وإزاي الإعلان مجاني', 'سؤال عن هوية الشركة أو سبب مجانية الخدمة',
 'إحنا شركة سييرا إستيتس للاستشارات والوساطة العقارية في التجمع الخامس، بنعتمد على الذكاء الاصطناعي في تحليل السوق وترشيح الوحدات للعملاء الجادين. الإعلان الممول والتسويق بيكونوا مجاناً بالكامل من طرفنا، ومفيش أي تكلفة على المالك غير العمولة المتعارف عليها فقط في حالة إتمام البيع أو الإيجار بنجاح.'),
('opt_out', 'intent_reply', 'رد: إلغاء الرسائل', 'استلام كلمة إلغاء أو أي صيغة من صيغ الإلغاء — يُرسل مرة واحدة فقط',
 'تم إلغاء تسجيل رقم حضرتك من قائمة الرسائل بنجاح، ومش هتوصل لحضرتك أي رسائل تانية مننا. بنعتذر عن أي إزعاج وبنتمنى لحضرتك يوم سعيد.'),
('followup_48h', 'followup', 'متابعة بعد 48 ساعة لعدم إرسال الصور', 'مر 48 ساعة بعد رد متاحة بدون استلام صور أو تفاصيل',
 'مساء الخير يا فندم، مع حضرتك ليلى من سييرا إستيتس. بفكر حضرتك بلطف بخصوص صور الوحدة عشان نبدأ في الإعلان الممول المجاني ونرشحها للعملاء الجادين. ابعتها في أي وقت يناسبك، وبنشكرك على وقتك.'),
('commission_rate', 'commission_and_terms', 'سؤال: نسبة العمولة كام', 'سؤال صريح عن نسبة العمولة',
 'العمولة عندنا هي النسبة المتعارف عليها في السوق العقاري، وبتكون فقط في حالة إتمام البيع أو الإيجار بنجاح وتوقيع العقد. في الإيجار بتكون عمولة السوق المعتادة، وفي البيع بتكون النسبة المتعارف عليها من قيمة الصفقة. ومفيش أي رسوم أو تكاليف نهائياً قبل التنفيذ، سواء للتسويق أو للإعلان الممول.'),
('upfront_fees', 'commission_and_terms', 'سؤال: هل في مصاريف مقدم أو رسوم إعلان', 'سؤال عن رسوم مقدمة أو تكاليف إعلان',
 'لا يا فندم نهائياً، مفيش أي مصاريف مقدم ولا أي تكلفة للتسويق أو الإعلانات الممولة. شركة سييرا إستيتس بتتحمل تكلفة الإعلان الممول والتسويق بالكامل، ومفيش أي التزام مالي على حضرتك إلا بعد إتمام التعاقد الفعلي مع العميل.'),
('commission_negotiation', 'commission_and_terms', 'اعتراض: العمولة عالية / ممكن تخفيض', 'اعتراض على العمولة أو طلب تخفيضها',
 'مقدرين جداً كلام حضرتك يا فندم، وأهم حاجة عندنا إننا نحقق لحضرتك أفضل سعر وأسرع تنفيذ للوحدة. لو الوحدة متاحة ومعانا تفاصيلها وصورها، نقدر نبدأ تسويقها فوراً، وعند الجدّية ووجود عرض فعلي من عميل، أحد مستشارينا العقاريين هيتواصل مع حضرتك مباشرة لمناقشة كل التفاصيل بما يرضي جميع الأطراف.'),
('broker_terms', 'commission_and_terms', 'سؤال البروكر: شروط التعاون ونسبة المشاركة', 'بروكر يسأل عن شروط التعاون ونسبة المشاركة',
 'أهلاً بحضرتك يا فندم. التعاون معانا بيكون بنظام المشاركة المعتاد في السوق (50 / 50) على العمولة المحصلة، بشرط إن الوحدة تكون دايركت مع حضرتك وتفاصيلها وسعرها محدثين. بنوثق بيانات العميل وميعاد المعاينة بوضوح قبل النزول عشان نضمن حق الطرفين، ويشرفنا جداً الشغل معاك في التجمع الخامس والقاهرة الجديدة.'),
('request_call', 'commission_and_terms', 'طلب مكالمة أو تفاصيل تعاقدية', 'المرسل يطلب مكالمة أو تفاصيل التعاقد',
 'تحت أمر حضرتك يا فندم. هستأذنك تأكد لنا الوقت المناسب لحضرتك للمكالمة، وهخلي أحد مستشاري سييرا إستيتس يتواصل معاك مباشرة لتوضيح كل تفاصيل التعاون والإجابة على أي استفسار.')
ON CONFLICT (key) DO NOTHING;
