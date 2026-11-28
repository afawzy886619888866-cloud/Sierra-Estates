# Sierra Estates — Multi-Turn WhatsApp Conversation Script (Step-by-Step)

> **Purpose:** Exact turn-by-turn WhatsApp script used by OpenClaw (`WhatsAppConversationalService` + `NlpMemoryService`) from first message to closing. Supports both **Egyptian Arabic** (default) and **English** (for expats/international investors).

---

## Step 1 — First Message (Greeting & Warm Opening)
**Goal:** Welcome the client with high-end Egyptian hospitality, acknowledge their inquiry, and ask 1–2 quick qualifying questions without overwhelming them.

- **Arabic (Default):**
  > "أهلاً بحضرتك يا فندم في Sierra Estates 🌿  
  > يسعدني جداً مساعدتك في اختيار الوحدة المناسبة لحضرتك في القاهرة الجديدة.  
  > ممكن أعرف حضرتك بتدور على **شراء أم إيجار**، وفي أي **كمبوند أو منطقة** تحديداً؟"

- **English:**
  > "Welcome to Sierra Estates! 🌿 I would be delighted to help you find the right property in New Cairo. Are you looking to **buy or rent**, and do you have a preferred **compound or area** in mind?"

---

## Step 2 — Second Message (Qualification: Budget, Rooms & Timeline)
**Goal:** Lock in **Hard Constraints** (budget, bedrooms, finishing/furnishing, move-in date) so RAG matching returns accurate units.

- **Arabic:**
  > "تمام جداً يا فندم 👌  
  > عشان أرشح لحضرتك أدق اختيارات متاحة حالياً، ممكن توضحلي:  
  > ١- عدد **الغرف** المطلوب؟  
  > ٢- **الميزانية** التقريبية؟  
  > ٣- تفضل **استلام فوري / مفروش** أم **نصف تشطيب / أقساط**؟"

- **English:**
  > "Great! To shortlist the best verified units for you right away, could you confirm your preferred **number of bedrooms**, approximate **budget**, and whether you need **ready-to-move / furnished** or **installments**?"

---

## Step 3 — Third Message (Presenting 2–3 Verified Options from RAG)
**Goal:** Present real matched units cleanly (with `unitCode`, area, bedrooms, finishing, view, and exact price — never exposing owner phone numbers).

- **Arabic:**
  > "ممتاز يا فندم، دي أنسب ٣ وحدات متاحة حالياً ومطابقة لطلب حضرتك:  
  > 1️⃣ **[اسم الكمبوند]** — كود الوحدة: `SE-...`  
  >    • المساحة: [X] م² | [Y] غرف | تشطيب: [ألترا سوبر لوكس / مفروش] | فيو: [بحري صريح / جاردن]  
  >    • السعر: **[المبلغ] جنيه** ([شروط الدفع / الإيجار الشهري])  
  >  
  > تحب أرسل لحضرتك **صور وفيديو** لأي وحدة فيهم، أم نرتب **معاينة على أرض الواقع**؟"

---

## Step 4 — Fourth Message (Handling Objections: Price / Rarity / Floor / Payment)
**Goal:** Apply the proven NLP Objection Matrix from `SIERRA_CLOSER_BOT_SALES_SCRIPTS_NLP.md`:
- **Price too high:** Justify immediate value (view, readiness, appliances) + offer owner negotiation check + show 2 closer-budget alternatives.
- **Rare specs (e.g., 4BR):** Be radically transparent about rarity + offer spacious 3BR + maid's room alternative while sourcing directly from owners.
- **Floor/View hesitation:** Compare Ground + Garden (privacy/family) vs Upper Floor (panoramic breeze) and suggest back-to-back viewing.
- **Expat USD/EGP & legal security:** Confirm documented contracts, stamped receipts, and personal gate handover.

---

## Step 5 — Fifth Message (Scheduling & Gate Meeting Confirmation)
**Goal:** Lock a concrete viewing slot and build trust with the Gate Protocol.

- **Arabic:**
  > "تمام يا فندم، تم تأكيد موعد المعاينة يوم **[اليوم]** الساعة **[الوقت]** في كمبوند **[الاسم]** إن شاء الله ✅  
  > هبعت لحضرتك **اللوكيشن الدقيق** دلوقتي، وهكون في انتظار حضرتك عند **البوابة الرئيسية** لتسهيل الدخول ومراجعة الوحدة على الطبيعة."

---

## Step 6 — Sixth Message (Post-Viewing Follow-Up & Closing)
**Goal:** Move smoothly from viewing to reservation/contracting, or pivot immediately to a backup unit.

- **Arabic:**
  > "أهلاً بحضرتك يا فندم، سعدت جداً بلقائك اليوم في معاينة **[الكمبوند]** 🤝  
  > بعد ما شوفت الوحدة على الطبيعة، هل شايف إن التقسيم والفيو مناسبين لحضرتك عشان نبدأ في **حجز الوحدة ومراجعة بنود العقد مع المالك**، ولا تحب نعاين الاختيار البديل في نفس المشروع؟"
