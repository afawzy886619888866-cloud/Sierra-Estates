-- 20261122_057 — Layla Bilingual Academy (ليلى — الأكاديمية ثنائية اللغة)
-- A progressive, bilingual (EN/AR) WhatsApp education track for buyer leads.
-- ─────────────────────────────────────────────────────────────────────────
-- Three tables backing the Academy:
--   layla_academy_lessons     — the curriculum (seeded here from the versioned
--                               repo seed config/layla-academy.seed.json;
--                               DO NOTHING on conflict so admin edits survive).
--                               Content rules: NO emojis, NO {placeholders},
--                               lesson 1 keeps the exact opt-out word إلغاء
--                               (AR) and stop (EN).
--   layla_academy_enrollments — one row per contact (phone_normalized, the
--                               same canonical digits format as opt_out:
--                               Arabic-Indic digits → ASCII, Egyptian numbers
--                               prefixed 20, e.g. 2010XXXXXXXX). current_lesson_no
--                               is the LAST delivered lesson; the next lesson to
--                               send is current_lesson_no + 1. next_send_at gates
--                               pacing; status active|paused|completed|opted_out|cancelled.
--   layla_academy_lesson_sends — audit of every lesson delivery (one row per
--                               enqueue; the whatsapp_queue job id is kept so
--                               dispatcher outcomes are traceable).
-- Delivery: workflow 23-layla-academy (workflows/23-layla-academy/index.js)
-- enqueues due lessons into public.whatsapp_queue (purpose 'layla-academy')
-- with scheduled_for; the proven workflow-10 dispatcher performs the actual
-- send INSIDE the Cairo 10-20 window and re-checks the STRICT opt-out guard
-- (workflows/lib/opt-out-guard.js) before every send — the Academy never
-- opens a new send path.
-- Activation: add a `public.workflows` row (slug 'layla-academy', schedule
-- e.g. '0 12 * * *', status 'active') from the admin Workflow Studio — the
-- runner picks it up within one 60 s poll. No DB insert here so activation
-- stays a deliberate admin action.
-- Service-role access only (admin APIs + runner); RLS enabled with a
-- service_role_all policy so public keys read nothing.
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.layla_academy_lessons (
    lesson_no   INTEGER PRIMARY KEY,           -- 1..N, delivery order
    slug        TEXT NOT NULL,                 -- stable id, e.g. payment_plans
    title_en    TEXT NOT NULL,
    title_ar    TEXT NOT NULL,
    body_en     TEXT NOT NULL,
    body_ar     TEXT NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE, -- inactive lessons are skipped by the runner
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT layla_academy_lessons_slug_uidx UNIQUE (slug)
);

ALTER TABLE public.layla_academy_lessons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON public.layla_academy_lessons;
CREATE POLICY "service_role_all" ON public.layla_academy_lessons
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS layla_academy_lessons_touch_updated_at ON public.layla_academy_lessons;
CREATE TRIGGER layla_academy_lessons_touch_updated_at
  BEFORE UPDATE ON public.layla_academy_lessons
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.layla_academy_enrollments (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Canonical digits-only identity (normalizePhoneCanonical) — UNIQUE per contact
    phone_normalized  TEXT NOT NULL,
    phone_e164        TEXT,                    -- +201XXXXXXXXX when known; dispatcher falls back to normalized
    language          TEXT NOT NULL DEFAULT 'ar' CHECK (language IN ('ar','en')),
    status            TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','paused','completed','opted_out','cancelled')),
    current_lesson_no INTEGER NOT NULL DEFAULT 0,
    next_send_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_inbound_at   TIMESTAMPTZ,             -- recent inbound reply defers the next lesson (pause-on-reply)
    completed_at      TIMESTAMPTZ,
    source            TEXT NOT NULL DEFAULT 'admin',  -- admin | webhook | self
    notes             TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT layla_academy_enrollments_phone_uidx UNIQUE (phone_normalized)
);

ALTER TABLE public.layla_academy_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON public.layla_academy_enrollments;
CREATE POLICY "service_role_all" ON public.layla_academy_enrollments
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP TRIGGER IF EXISTS layla_academy_enrollments_touch_updated_at ON public.layla_academy_enrollments;
CREATE TRIGGER layla_academy_enrollments_touch_updated_at
  BEFORE UPDATE ON public.layla_academy_enrollments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE INDEX IF NOT EXISTS layla_academy_enrollments_due_idx
  ON public.layla_academy_enrollments (status, next_send_at)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS layla_academy_enrollments_created_idx
  ON public.layla_academy_enrollments (created_at DESC);

CREATE TABLE IF NOT EXISTS public.layla_academy_lesson_sends (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id UUID NOT NULL REFERENCES public.layla_academy_enrollments(id) ON DELETE CASCADE,
    lesson_no     INTEGER NOT NULL,
    language      TEXT NOT NULL CHECK (language IN ('ar','en')),
    queue_job_id  UUID,                        -- public.whatsapp_queue.id when enqueued
    sent_via      TEXT NOT NULL DEFAULT 'whatsapp_queue',
    status        TEXT NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued','sent','failed','skipped')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.layla_academy_lesson_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all" ON public.layla_academy_lesson_sends;
CREATE POLICY "service_role_all" ON public.layla_academy_lesson_sends
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS layla_academy_lesson_sends_enrollment_idx
  ON public.layla_academy_lesson_sends (enrollment_id, lesson_no);

-- ── Seed: the 8 bilingual Academy lessons (idempotent; never overwrites
--    admin edits already present — DO NOTHING on conflict). The versioned
--    repo seed config/layla-academy.seed.json + the admin API stay the
--    content source of truth for re-syncs.
INSERT INTO public.layla_academy_lessons (lesson_no, slug, title_en, title_ar, body_en, body_ar) VALUES
(1, 'welcome_how_it_works',
 'Welcome — how the Academy works',
 'أهلاً بيك — إزاي الأكاديمية بتشتغل',
 'Welcome to the Sierra Estates Academy. Over the coming days Layla will send you 8 short lessons, one per day, explaining step by step how buying a home in New Cairo works: off-plan vs ready units, payment plans, finishing levels, service fees, delivery and handover, renting, ROI thinking, and the final paperwork. Each lesson is one short message you can read at your own pace. If any lesson opens a question in your mind, just reply here and Layla will answer, or set a call with a human advisor. If you prefer not to continue receiving these lessons, reply with the word stop and they end immediately.',
 'أهلاً بحضرتك في أكاديمية سييرا إستيتس. خلال الأيام الجاية هتبعت ليلى لحضرتك ٨ دروس قصيرة، درس واحد كل يوم، نشرح فيها خطوة بخطوة إزاي تشتري وحدة في التجمع الخامس والقاهرة الجديدة: الفرق بين وحدات ما قبل الاستلام والوحدات الجاهزة، أنظمة السداد والتقسيط، مستويات التشطيب، رسوم الخدمات، التسليم والاستلام، الإيجار، التفكير في العائد، وخطوة التعاقد الأخيرة. كل درس رسالة واحدة قصيرة تقرأها في وقتك. ولو أي درس فتح في بالك سؤال، رد عادي هنا وليلى تجاوبك أو تحدد لك مكالمة مع مستشار بشري متخصص. ولو مش راغب في استكمال الدروس، أستأذنك تبعت كلمة إلغاء وهنوقف فوراً.'),
(2, 'offplan_vs_ready',
 'Off-plan vs ready units',
 'وحدات ما قبل الاستلام مقابل الوحدات الجاهزة',
 'Lesson 2 — Off-plan or ready? An off-plan unit (still under construction) usually offers a longer payment schedule spread across the construction years, and you get to lock your finishing choices early; the trade-off is waiting until delivery. A ready unit is delivered immediately or within months, and being able to walk the actual unit before committing removes most surprises; the trade-off is that payment is usually concentrated upfront. Neither option is universally better — it follows your timeline: if you need to move in this year, ready or near-delivery usually fits better; if your horizon is longer, off-plan opens a wider choice of compounds and unit types. Ask Layla for live examples of both categories in any compound you are considering.',
 'الدرس ٢ — ما قبل الاستلام ولا جاهزة؟ وحدة ما قبل الاستلام (تحت الإنشاء) بتقدم غالباً جدول سداد أطول ممتد على سنوات الإنشاء، وبتقدر تحدد اختيارات التشطيب من بدري؛ ومقابل ده بتستنى لحد التسليم. الوحدة الجاهزة بتستلم فوراً أو خلال شهور، وقدرت تشوف الوحدة بنفسك قبل الالتزام بتحذف معظم المفاجآت؛ ومقابل ده السداد بيتركز في وقت أقصر. مفيش خيار أحسن بشكل مطلق — الاختيار بيمشي مع جدولك: لو محتاج تسكن السنة دي، الجاهزة أو قريبة التسليم عادةً أنسب؛ لو خطتك أطول، ما قبل الاستلام بيفتح لك اختيارات أوسع من الكمباوندات وأنواع الوحدات. اسأل ليلى عن أمثلة حقيقية من النوعين في أي كمباوند بتفكر فيه.'),
(3, 'payment_plans',
 'Payment plans — how developers structure them',
 'أنظمة السداد — إزاي المطوّرين بيبرمجوها',
 'Lesson 3 — Payment plans. In New Cairo, developers commonly structure the price as a booking/down payment followed by installments spread across the construction years — quarterly or seasonal installments are the common shapes. Three practical notes: first, the plan is set per developer and per project, so two compounds side by side can offer very different structures; second, advertised prices can be tied to a specific plan, so the plan and the price must be read together; third, early phases of a project usually carry the most flexible plans because the developer is financing construction through sales. Every compound updates its plans from time to time — ask Layla for the current plan of any specific compound and she will pull it for you.',
 'الدرس ٣ — أنظمة السداد. في القاهرة الجديدة، المطوّرين بيبرمجوا السعر غالباً كدفعة حجز أو مقدم، وبعدها أقساط ممتدة على سنوات الإنشاء — سنوية أو ربع سنوية هي الصيغ الشائعة. وثلاث ملاحظات عملية: أولاً، النظام بيحدده المطوّر والمشروع نفسه، فكمباوندين جنب بعض ممكن يقدموا هياكل مختلفة تماماً؛ ثانياً، السعر المعلن أحياناً مرتبط بنظام سداد محدد، فلازم تقرأ السعر والنظام مع بعض؛ ثالثاً، المراحل الأولى من المشروع عادةً بيكون فيها النظام أكثر مرونة لأن المطوّر بيموّل الإنشاء من البيع. وكل كمباوند بيحدّث أنظمته من وقت لآخر — اسأل ليلى عن نظام السداد الحالي في أي كمباوند محدد وهييجيبلك آخر تحديث.'),
(4, 'finishing_levels',
 'Finishing levels — core & shell, semi, fully finished',
 'مستويات التشطيب — عالحجر، نتشطيب، تشطيب كامل',
 'Lesson 4 — Finishing levels. Core & shell means the unit is delivered as structure and walls: you handle everything from plumbing and electricity to paints and kitchens — maximum freedom, more time and supervision. Semi-finished adds the base layer (bathrooms, flooring base, internal doors) and you complete the decorative layer. Fully finished is turn-key: flooring, painting, bathrooms and kitchens are done, and furniture is the remaining step. Off-plan units in New Cairo are offered at different levels depending on the project, and resale units vary widely. The right level depends on your time and how much you want to supervise — ask Layla which finishing level each compound on your shortlist delivers.',
 'الدرس ٤ — مستويات التشطيب. العالحجر (كور آند شيل) معناها إن الوحدة بتستلم كإنشاء وحوائط: من تجهيزات السباكة والكهرباء للدهانات والمطبخ كل ده عليك — حرية كاملة مقابل وقت وإشراف أكتر. النتشطيب بيضيف الطبقة الأساسية (حمامات، أرضيات، أبواب داخلية) وتكمل الطبقة التجميلية بنفسك. والتشطيب الكامل تسليم مفاتيح: أرضيات ودهانات وحمامات ومطابخ جاهزة، ويتبقى الأثاث فقط. وحدات ما قبل الاستلام في القاهرة الجديدة بتتقدم بمستويات مختلفة حسب المشروع، ووحدات إعادة البيع بتتفاوت بشكل كبير. المستوى الأنسب بيتحدد بوقتك وحجم الإشراف اللي تحب تتحمله — اسأل ليلى عن مستوى التشطيب في كل كمباوند من قائمتك.'),
(5, 'service_fees',
 'Compound service fees — what they actually cover',
 'رسوم خدمات الكمباوند — بتغطي إيه بالظبط',
 'Lesson 5 — Service fees. Living in a managed compound carries an ongoing service fee, and it is worth understanding what it buys before you commit: 24/7 security and gated access, landscaping and green areas upkeep, roads and lighting, swimming pools and clubhouse maintenance, waste management, and the professional management company that keeps all of it running. The fee is usually set per meter of your unit and varies from compound to compound with the level of facilities and management. A well-run compound protects the long-term value of your unit as much as the construction itself does. Ask Layla about the service fee structure of any specific compound and what it includes.',
 'الدرس ٥ — رسوم الخدمات. السكن في كمباوند مُدار فيه رسوم خدمة مستمرة، ومهم تفهم هيشتري بيه إيه قبل الالتزام: أمن على مدار الساعة ودخول محكم، عناية بالمساحات الخضراء، طرق وإضاءة، صيانة المسابح والنادي، إدارة النفايات، وشركة إدارة محترفة بتخلي كل ده شغال. الرسمة بتتحدد عادةً لكل متر من وحدتك وبتختلف من كمباوند لكمباوند حسب مستوى المرافق والإدارة. والكمباوند المدار كويس بيحافظ على قيمة وحدتك على المدى الطويل بنفس قدر الإنشاء الجيد. اسأل ليلى عن هيكل رسوم الخدمات في أي كمباوند محدد وبتشمل إيه.'),
(6, 'delivery_handover',
 'Delivery & handover — dates, snagging, meters',
 'التسليم والاستلام — المواعيد والمعاينة والعدادات',
 'Lesson 6 — Delivery and handover. The delivery date in your contract is a commitment with a defined window, and serious developers communicate any schedule updates formally. Before receiving keys, walk the unit in a snagging visit: a checklist inspection of walls, floors, plumbing, electricity, windows and doors so defects are logged and fixed before handover, not after payment completion. Handover also includes practical transfers — electricity and water meters to your name, community registration, and collecting the warranty documents. If you have a unit on your shortlist, ask Layla to follow up its construction progress and delivery timeline so you can plan your move with realistic dates.',
 'الدرس ٦ — التسليم والاستلام. ميعاد التسليم في العقد التزام محدد بمدة واضحة، والمطوّرين الجادين بيبلغوا أي تحديث في الجدول رسمياً. قبل استلام المفاتيح، اعمل زيارة معاينة وتدقيق (سناجينج): مراجعة ب checklist للحوائط والأرضيات والسباكة والكهرباء والشبابيك والأبواب عشان أي ملاحظة تتسجل وتصلح قبل الاستلام مش بعده. والاستلام بيشمل خطوات عملية كمان: نقل عدادات الكهرباء والمياه لاسمك، تسجيلك بسجل الوحدة في الكمباوند، واستلام مستندات الضمانات. ولو عندك وحدة في قائمة التفكير، اطلب من ليلى تتابع تقدم الإنشاء وجدول التسليم عشان تخطط سكنك بمواعيد واقعية.'),
(7, 'roi_thinking',
 'ROI thinking — what actually drives value',
 'التفكير في العائد — إيه اللي بيصنع القيمة فعلاً',
 'Lesson 7 — ROI thinking. Whether your unit is for living, renting, or both, the same factors drive its value: the compound brand and its amenities (a well-managed clubhouse and green core keep demand high), the location axis (proximity to the New Capital, airports and main roads), management quality, finishing level, and the payment structure you negotiated at purchase. A unit bought on a strong plan in a well-run compound tends to hold value through slow markets. On sierra-estates.net you will find an installment calculator and an ROI calculator to model scenarios for any unit you shortlist — and Layla can walk you through a rental view for specific compounds when you ask.',
 'الدرس ٧ — التفكير في العائد. سواء وحدتك للسكن أو للايجار أو للاثنين مع بعض، نفس العوامل هي اللي بتصنع قيمتها: اسم الكمباوند ومرافقه (نادي مُدار كويس وقلب أخضر بيحافظ على الطلب)، محور الموقع (القرب من العاصمة الإدارية والمطارات والمحاور الرئيسية)، جودة الإدارة، مستوى التشطيب، ونظام السداد اللي اتفقت عليه وقت الشراء. الوحدة اللي بتتشترى بنظام سداد قوي في كمباوند مدار كويس بتميل للاحتفاظ بقيمتها في الأسواق البطيئة. وفي موقع sierra-estates.net هتلاقي حاسبة التقسيط وحاسبة العائد لتجرب سيناريوهات على أي وحدة بتختصرها — وليلى تقدر تشرح لك نظرة الإيجار لكمباوندات محددة لما تسأل.'),
(8, 'due_diligence_reservation',
 'Due diligence & reservation — the final checklist',
 'الفحص قبل التعاقد والحجز — القائمة الأخيرة',
 'Lesson 8 — Due diligence and reservation, the final step. Before signing: verify the developer track record (delivered projects, not just announced ones), compare the unit price against the developer current price list, read the contract for delivery date, delay penalties and the finishing specification annexes, and confirm the payment plan in writing. Reservation then follows a short path: unit hold, contract signing, and payment schedule activation — usually completed within days, not weeks. You never have to do this alone: reply to any lesson here and Layla will arrange a viewing or a call with a Sierra Estates advisor who walks the checklist with you, unit by unit. That is the whole Academy — good hunting, and welcome to New Cairo.',
 'الدرس ٨ — الفحص قبل التعاقد والحجز، الخطوة الأخيرة. قبل التوقيع: راجع سجل المطوّر (المشاريع المسلّمة فعلاً، مش المعلنة فقط)، وقارن سعر الوحدة بآخر قائمة أسعار للمطوّر، واقرأ في العقد ميعاد التسليم وغرامات التأخير وملاحق مواصفات التشطيب، وثبّت نظام السداد كتابةً. وبعدها الحجز بيمشي في مسار قصير: تعليق الوحدة، التوقيع، وتفعيل جدول السداد — غالباً بأيام مش أسابيع. ومش محتاج تعمل ده لوحدك أبداً: رد على أي درس هنا وليلى تحدد لك معاينة أو مكالمة مع مستشار سييرا إستيتس يمشي معاك القائمة وحدة وحدة. دي كانت أكاديميتنا كاملة — وشكراً لوقتك، وأهلاً بحضرتك في القاهرة الجديدة.')
ON CONFLICT (lesson_no) DO NOTHING;
