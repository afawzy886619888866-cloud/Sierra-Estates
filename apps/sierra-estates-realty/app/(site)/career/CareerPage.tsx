'use client';

/**
 * SIERRA ESTATES — CAREERS (/careers and /ar/careers).
 *
 * Editorial redesign: who we are, what the work actually is, how pay and
 * commission are structured, the training a new hire gets, why join, and the
 * application form. Every factual claim comes from the company's own documents
 * (unified operations reference, company papers pack, work plan) or from the
 * roles list in lib/site/career-roles.ts. Pay is explained structurally and no
 * commission or salary figure is printed: the papers pack (10 Dec 2026) marks
 * that policy unapproved and says no job ad carries numbers until it is settled.
 *
 * The section order is fixed and the page renders every section on first paint;
 * nothing here waits on a scroll trigger.
 */

import React from 'react';
import type { CareerStats } from '@/lib/site/career-stats';
import {
  ArrowLeft, ArrowRight, Check, Clock, MapPin, MessageSquare, Wallet,
  GraduationCap, Sparkles, Building2, Users, FileText, ShieldCheck, Target,
  UserCheck, Bot, Video,
} from 'lucide-react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import CareerApplicationForm from '@/components/client/CareerApplicationForm';
import { CAREER_ROLES } from '@/lib/site/career-roles';

const WHATSAPP = 'https://wa.me/201133892192';

const TRACK_EN: Record<string, string> = {
  sales: 'Sales & advisory',
  field: 'Viewings & closing',
  ops: 'Operations & sourcing',
  marketing: 'Marketing & content',
};

const COPY = {
  ar: {
    kicker: 'باب التوظيف مفتوح · التجمع الخامس',
    titleA: 'مش لازم تبدأ من الصفر.',
    titleB: 'لازم تبدأ صح.',
    sub:
      'سييرا إستيتس شركة تقنية عقارية في التجمع الخامس. بنحوّل بيانات الملاك الخام لوحدات موثّقة ومنشورة، وبنوصّل كل عميل طالب لوحدة بالظبط. الاستشاري هنا بيدير صفقة، مش بيدوّر على ليد.',
    ctaPrimary: 'شوف الأدوار المتاحة',
    ctaSecondary: 'قدّم في دقيقتين',
    ctaWhats: 'كلّم التوظيف',
    stats: [
      { num: '—', label: 'وحدة منشورة في المخزون' },
      { num: '—', label: 'طلب عميل في آخر ٩٠ يوم' },
      { num: '—', label: 'وكيل على المنصة' },
    ],
    whoLabel: '٠١ · مين إحنا',
    whoTitle: 'شركة تقنية عقارية، مش مكتب وساطة.',
    whoBody:
      'بنستقبل بيانات الوحدة من المالك — نصوص وصور. النظام بيقراها ويطلّع الكمبوند والمساحة والغرف والسعر، ويدّي الوحدة كود داخلي، ويتأكد إنها مش مكررة، وبعدين بتنشر على بروبرتي فيندر وقنوات الشركة. لما عميل يسأل، النظام بيرشّح له أقرب ٥ وحدات من مخزون حقيقي، والاستشاري بيكلّمه، بيعاين معاه، وبيقفل.',
    whoPoints: [
      'كل وحدة بكود — مفيش إعلان مكرر ولا وحدة اتباعت ولسه معروضة.',
      'العميل بيوصلك وطلبه مكتوب: كمبوند، إيجار ولا شرا، غرف، وميزانية.',
      'الشغل على أدوات الشركة: CRM، شيتات، وخط واتساب باسمك.',
    ],
    rolesLabel: '٠٢ · الشغل نفسه',
    rolesTitle: 'أربع أدوار. كل واحد ليه يوم واضح.',
    rolesSub: 'دي الأرقام اليومية المكتوبة في المرجع التشغيلي بتاعنا، مش كلام تحفيزي.',
    roleDayTitle: 'اليوم عندك',
    roleFitTitle: 'مناسب لمين',
    roleApply: 'قدّم للدور ده',
    moneyLabel: '٠٣ · الفلوس',
    moneyTitle: 'بنية بسيطة، من غير لف.',
    moneyLead: 'الشغل في العقارات بيتقاس بالصفقات اللي بتتقفل. الفلوس عندنا بتيجي من تلات مصادر:',
    money: [
      {
        title: 'عمولة على كل صفقة',
        body:
          'بتتحسب من أتعاب الشركة في الصفقة، وبتتوزع على أدوار الصفقة: اللي جاب الوحدة، اللي كلّم العميل، واللي عاين وقفل. مفيش سقف.',
      },
      {
        title: 'مرتب أساسي',
        body: 'للمكتب أو عن بُعد، وبيتصرف كامل لما تحقق المستهدف الشهري.',
      },
      {
        title: 'بونص',
        body: 'التزام التواصل اليومي من خطوط الشركة، وبونص معاينات لمختص المعاينات.',
      },
    ],
    moneyNote:
      'الأرقام والنسب النهائية بنكتبها في عرض العمل قبل التوقيع — مش في إعلان. وبتتحسب على صفقات مقفولة فعلاً، مش على وعود.',
    trainLabel: '٠٤ · التدريب',
    trainTitle: 'التدريب مش كلام على الورق.',
    trainLead: 'قبل أول مكالمة لعميل، بتعدّي على برنامج تأهيل مكتوب، وبتتختبر عليه.',
    train: [
      { t: 'الوحدات التدريبية ١–٨ و١٢', d: 'بتقراها قبل أي تواصل مع عميل — مش بعد ما تبدأ.' },
      { t: 'مكتبة السكريبتات', d: 'مكالمة المالك، الرد على الليد، معالجة الاعتراضات، ورسالة الواتساب الصبح.' },
      { t: 'إجراءات مكتوبة', d: 'استلام الوحدة وتكويدها، الرد الأول، المعاينة والإغلاق — خطوة بخطوة.' },
      { t: 'اختبار عملي قبل أول عميل', d: 'تسجيل ٣ وحدات كاملة، أو مطابقة ٥ طلبات عملاء بوحدات موجودة.' },
      { t: 'متابعة يومية وأسبوعية', d: 'استاند أب ٩ الصبح، ومراجعة أرقام كل يوم اثنين.' },
      { t: 'أدوات الشركة', d: 'خط واتساب باسمك، CRM، شيتات، ونظام التكويد — مش شغل على رقمك الشخصي.' },
    ],
    whyLabel: '٠٥ · ليه تنضم',
    whyTitle: 'اللي بيفرق فعلاً في أول ٩٠ يوم.',
    why: [
      { t: 'بتكلم ناس طلبت فعلاً', d: 'كل طلب داخل متطابق مع وحدات موجودة قبل ما يوصلك، ومكتوب فيه طلبه وميزانيته.' },
      { t: 'مش هتخترع الطريقة', d: 'إجراءات وسكريبتات مكتوبة، ومدير مباشر بيراجع معاك أول صفقاتك.' },
      { t: 'أدواتك جاهزة', d: 'خط الشركة والـCRM والشيتات ونظام التكويد — بتوصل وتشتغل.' },
      { t: 'قواعد واضحة', d: 'رد على العميل خلال ساعة، متابعة بعد ٣ أيام، وتحديث CRM في ٢٤ ساعة. الوضوح ده في صالحك.' },
      { t: 'قائد الفريق بيسلّمك الداتا', d: 'مش بتبدأ لوحدك: قائد الفريق بيسلّمك بيانات الشغل ويمشي معاك خطوة بخطوة في البداية.' },
      { t: 'وكيل AI شخصي بعد التدريب', d: 'كل واحد بيعدّي التدريب بياخد وكيل ذكاء اصطناعي شخصي يساعده في شغله اليومي.' },
      { t: 'المالك بياخد فيديو احترافي ببلاش', d: 'بنصوّر للمالك فيديو احترافي لوحدته وبنبعتهوله من غير أي تكلفة — وده بيفتحلك الباب.' },
    ],
    ruleLabel: 'القاعدة الأهم',
    ruleBody: 'مفيش ليد بيعدّي من غير ما يتلمس. لو خدت ٥٠ رقم، الخمسين بيتكلموا كلهم في يوم أو اتنين. ولو حاجة وقفت في طريقك، بتقولها وبتتكتب — مش بتسيبها.',
    ruleFoot: 'الرقم اللي معاك أمانة، والعميل اللي طلب مش هيستنى.',
    stepLabel: '٠٦ · الطريق',
    stepTitle: 'من التقديم لأول صفقة.',
    steps: [
      { t: 'قدّم النموذج', d: 'دقيقتين، من غير CV لو مش معاك.' },
      { t: 'مقابلة قصيرة', d: 'خبرتك، وأسلوبك، وإيه اللي أنت شاطر فيه بجد.' },
      { t: 'عرض مكتوب وأوراق', d: 'عرض العمل، اتفاقية السرية، وإقرار استلام السياسات.' },
      { t: 'تجهيز الحسابات', d: 'إيميل الشركة، خط واتساب، وبوت تليجرام الموظفين.' },
      { t: 'تدريب واختبار', d: 'الوحدات التدريبية، وبعدها ٣ وحدات أو ٥ مطابقات.' },
      { t: 'أول عميل', d: 'بتدخل الطابور ومعاك مديرك المباشر.' },
    ],
    formLabel: '٠٧ · التقديم',
    formTitle: 'قدّم دلوقتي. دقيقتين.',
    formLead: 'الأسئلة دي بتوصل لفريق التوظيف على طول. بنقراها كلها، وبنرد على اللي مناسب.',
    contact: 'أو كلّمنا على واتساب: ٠١٠٩٢٠٤٨٣٣٣',
    quoteAr: 'شغل بشغف… أو متعملهوش.',
    quoteEn: 'Do it with passion or not at all.',
  },
  en: {
    kicker: 'Hiring now · Fifth Settlement, New Cairo',
    titleA: 'You do not have to start from zero.',
    titleB: 'You do have to start right.',
    sub:
      'Sierra Estates is a property technology company in Fifth Settlement. We turn raw owner data into verified, published units and put each client in front of the unit they actually asked for. Our consultants run deals; they do not chase leads.',
    ctaPrimary: 'See the open roles',
    ctaSecondary: 'Apply in two minutes',
    ctaWhats: 'Talk to hiring',
    stats: [
      { num: '—', label: 'units published in live inventory' },
      { num: '—', label: 'client requests in the last 90 days' },
      { num: '—', label: 'agents on the platform' },
    ],
    whoLabel: '01 · Who we are',
    whoTitle: 'A property technology company, not a brokerage desk.',
    whoBody:
      'A unit arrives from its owner as text and photos. The system reads it, extracts compound, area, rooms and price, assigns an internal code, checks it is not a duplicate, and publishes it to Property Finder and our channels. When a client asks, the system shortlists the five closest real units; the consultant calls, walks the viewing, and closes.',
    whoPoints: [
      'Every unit carries a code, so nothing is duplicated and nothing already let stays listed.',
      'The client reaches you with the request written down: compound, rent or sale, rooms, budget.',
      'You work on company tools: CRM, sheets, and a WhatsApp line in your own name.',
    ],
    rolesLabel: '02 · The work',
    rolesTitle: 'Four roles. Each with a clear day.',
    rolesSub: 'These daily numbers come from our operations reference, not from a pitch deck.',
    roleDayTitle: 'Your day',
    roleFitTitle: 'Best fit',
    roleApply: 'Apply for this role',
    moneyLabel: '03 · Pay',
    moneyTitle: 'A simple structure, no fog.',
    moneyLead: 'Real estate work is measured in closed deals. Our pay comes from three places:',
    money: [
      {
        title: 'Commission per deal',
        body:
          'Calculated from the company fee on the deal and shared across the roles in it: the person who sourced the unit, the one who worked the client, the one who viewed and closed. No cap.',
      },
      { title: 'Base salary', body: 'In-office or remote, paid in full when the monthly target is met.' },
      { title: 'Bonuses', body: 'Daily outreach commitment, plus a viewings bonus for the closing specialist.' },
    ],
    moneyNote:
      'The final numbers and percentages are written into the offer before you sign, not into an advert. They are paid on deals that actually close.',
    trainLabel: '04 · Training',
    trainTitle: 'Training that is not a slide deck.',
    trainLead: 'Before your first client call you go through a written onboarding programme, and you are tested on it.',
    train: [
      { t: 'Training modules 1–8 and 12', d: 'Read before any client contact, not after you start.' },
      { t: 'The scripts library', d: 'Owner call, inbound lead reply, objection handling, the morning WhatsApp.' },
      { t: 'Written procedures', d: 'Unit intake and coding, first response, viewing and closing, step by step.' },
      { t: 'A practical test', d: 'Register three complete units, or match five client requests to real units.' },
      { t: 'Daily and weekly review', d: '9am stand-up, and a numbers review every Monday.' },
      { t: 'Company tools', d: 'Your own WhatsApp line, the CRM, the sheets and the coding system.' },
    ],
    whyLabel: '05 · Why join',
    whyTitle: 'What actually matters in your first 90 days.',
    why: [
      { t: 'The people you call already asked', d: 'Every request arrives matched to real units, with the requirement and budget written down.' },
      { t: 'You will not invent the method', d: 'Written procedures and scripts, and a direct manager who reviews your first deals with you.' },
      { t: 'Your tools are ready', d: 'Company line, CRM, sheets and the coding system, from day one.' },
      { t: 'Clear rules', d: 'Reply within an hour, follow up after three days, update the CRM within 24. Clarity works in your favour.' },
      { t: 'A team leader hands you the data', d: 'You do not start alone: your team leader hands you the working data and guides you step by step at the start.' },
      { t: 'A personal AI agent after training', d: 'Everyone who passes the training gets a personal AI agent to help with the daily work.' },
      { t: 'A free professional video for the owner', d: 'We shoot a professional video of the owner\'s unit and send it to them at no cost, which opens the door for you.' },
    ],
    ruleLabel: 'The rule that matters most',
    ruleBody: 'No lead is left untouched. If you take fifty numbers, all fifty are contacted within a day or two. If something gets in the way, you say so and it is recorded, not dropped.',
    ruleFoot: 'The number in your hand is a trust, and the client who asked is not going to wait.',
    stepLabel: '06 · The path',
    stepTitle: 'From application to first deal.',
    steps: [
      { t: 'Apply', d: 'Two minutes, no CV needed if you do not have one.' },
      { t: 'Short interview', d: 'Your experience, how you work, and what you are genuinely good at.' },
      { t: 'Written offer and papers', d: 'Offer letter, confidentiality agreement, policy acknowledgement.' },
      { t: 'Accounts set up', d: 'Company email, WhatsApp line, staff Telegram bot.' },
      { t: 'Training and test', d: 'The training modules, then three units or five matches.' },
      { t: 'First client', d: 'You join the queue with your manager beside you.' },
    ],
    formLabel: '07 · Apply',
    formTitle: 'Apply now. Two minutes.',
    formLead: 'These answers go straight to the hiring desk. We read all of them and reply to the ones that fit.',
    contact: 'Or message us on WhatsApp: +20 113 389 2192',
    quoteAr: 'شغل بشغف… أو متعملهوش.',
    quoteEn: 'Do it with passion or not at all.',
  },
} as const;


/** Exact count with thousands separators; a dash when the count failed. */
function formatCount(n: number | null | undefined): string {
  return n == null ? '—' : n.toLocaleString('en-US');
}

export default function CareerPage({ stats }: { stats?: CareerStats } = {}) {
  const { isAr } = useSite();
  const c = isAr ? COPY.ar : COPY.en;

  // Live numbers, counted server-side in lib/site/career-stats.ts.
  const liveStats = [formatCount(stats?.units), formatCount(stats?.requests), formatCount(stats?.agents)];
  const Arrow = isAr ? ArrowLeft : ArrowRight;

  const applyWhatsApp = (roleTitle?: string) => {
    const text = isAr
      ? `مساء الخير، أنا عايز أقدّم على وظيفة${roleTitle ? ` (${roleTitle})` : ''} في سييرا إستيتس.`
      : `Hello, I would like to apply for${roleTitle ? ` the ${roleTitle} role` : ' a role'} at Sierra Estates.`;
    window.open(`${WHATSAPP}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  return (
    <SiteShell active="career">
      <div dir={isAr ? 'rtl' : 'ltr'} className="cr-page">

        {/* ── HERO ───────────────────────────────────────────────── */}
        <header className="cr-hero">
          <div className="cr-wrap cr-hero-grid">
            <div className="cr-hero-copy">
              <span className="cr-kicker">{c.kicker}</span>
              <h1 className="cr-hero-title">
                <span className="cr-hero-line">{c.titleA}</span>
                <span className="cr-hero-line cr-hero-line--accent">{c.titleB}</span>
              </h1>
              <p className="cr-hero-sub">{c.sub}</p>
              <div className="cr-hero-actions">
                <a href="#roles" className="cr-btn cr-btn--primary">
                  {c.ctaPrimary} <Arrow className="cr-btn-icon" />
                </a>
                <a href="#apply" className="cr-btn cr-btn--ghost">{c.ctaSecondary}</a>
                <button type="button" onClick={() => applyWhatsApp()} className="cr-btn cr-btn--wa">
                  <MessageSquare className="cr-btn-icon" /> {c.ctaWhats}
                </button>
              </div>
            </div>

            <div className="cr-hero-facts">
              {c.stats.map((s, i) => (
                <div className="cr-fact" key={s.label}>
                  <span className="cr-fact-num">{liveStats[i] ?? s.num}</span>
                  <span className="cr-fact-label">{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        </header>

        {/* ── WHO WE ARE ─────────────────────────────────────────── */}
        <section className="cr-section">
          <div className="cr-wrap cr-two-col">
            <div>
              <span className="cr-label">{c.whoLabel}</span>
              <h2 className="cr-title">{c.whoTitle}</h2>
            </div>
            <div className="cr-prose">
              <p>{c.whoBody}</p>
              <ul className="cr-check-list">
                {c.whoPoints.map((p) => (
                  <li key={p}><Check className="cr-check" /> <span>{p}</span></li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ── ROLES ──────────────────────────────────────────────── */}
        <section className="cr-section cr-section--tint" id="roles">
          <div className="cr-wrap">
            <span className="cr-label">{c.rolesLabel}</span>
            <h2 className="cr-title">{c.rolesTitle}</h2>
            <p className="cr-lead">{c.rolesSub}</p>

            <div className="cr-role-grid">
              {CAREER_ROLES.map((role, i) => (
                <article className="cr-job-card" key={role.id}>
                  <div className="cr-job-top">
                    <span className="cr-role-index">{String(i + 1).padStart(2, '0')}</span>
                    <span className="cr-role-track">{isAr ? role.trackAr : TRACK_EN[role.track]}</span>
                  </div>
                  <h3>{isAr ? role.titleAr : role.title}</h3>
                  <p className="cr-role-summary">{isAr ? role.summaryAr : role.summaryEn}</p>
                  <p className="cr-role-hours">
                    <Clock className="cr-inline-icon" />
                    {isAr ? role.hoursAr : role.hoursEn}
                  </p>
                  <h4 className="cr-role-sub">{c.roleDayTitle}</h4>
                  <ul className="cr-role-day">
                    {(isAr ? role.dayAr : role.dayEn).map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                  <p className="cr-role-fit">
                    <strong>{c.roleFitTitle}:</strong> {isAr ? role.fitAr : role.fitEn}
                  </p>
                  <a
                    href="#apply"
                    className="cr-role-cta"
                    data-role={role.title}
                    onClick={() => {
                      const select = document.getElementById('ca-role') as HTMLSelectElement | null;
                      if (select) select.value = role.title;
                    }}
                  >
                    {c.roleApply} <Arrow className="cr-btn-icon" />
                  </a>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── PAY ────────────────────────────────────────────────── */}
        <section className="cr-section" id="pay">
          <div className="cr-wrap">
            <span className="cr-label">{c.moneyLabel}</span>
            <h2 className="cr-title">{c.moneyTitle}</h2>
            <p className="cr-lead">{c.moneyLead}</p>

            <div className="cr-pay-grid">
              {c.money.map((m, i) => (
                <div className="cr-perk-card" key={m.title}>
                  <div className="cr-perk-icon">
                    {i === 0 ? <Wallet /> : i === 1 ? <Building2 /> : <Sparkles />}
                  </div>
                  <div>
                    <h4>{m.title}</h4>
                    <p>{m.body}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className="cr-note">
              <ShieldCheck className="cr-inline-icon" /> {c.moneyNote}
            </p>
          </div>
        </section>

        {/* ── TRAINING ───────────────────────────────────────────── */}
        <section className="cr-section cr-section--tint" id="training">
          <div className="cr-wrap">
            <span className="cr-label">{c.trainLabel}</span>
            <h2 className="cr-title">{c.trainTitle}</h2>
            <p className="cr-lead">{c.trainLead}</p>

            <div className="cr-train-list">
              {c.train.map((t, i) => (
                <div className="cr-train-item" key={t.t}>
                  <span className="cr-train-num">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h4><GraduationCap className="cr-inline-icon" /> {t.t}</h4>
                    <p>{t.d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── WHY JOIN ───────────────────────────────────────────── */}
        <section className="cr-section">
          <div className="cr-wrap">
            <span className="cr-label">{c.whyLabel}</span>
            <h2 className="cr-title">{c.whyTitle}</h2>
            <div className="cr-why-grid">
              {c.why.map((w, i) => (
                <div className="cr-why-card" key={w.t}>
                  <div className="cr-why-icon">
                    {i === 0 ? <Target /> : i === 1 ? <FileText /> : i === 2 ? <Users /> : i === 3 ? <ShieldCheck /> : i === 4 ? <UserCheck /> : i === 5 ? <Bot /> : <Video />}
                  </div>
                  <h4>{w.t}</h4>
                  <p>{w.d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── THE RULE ───────────────────────────────────────────── */}
        <section className="cr-rule">
          <div className="cr-wrap cr-rule-inner">
            <span className="cr-rule-label">{c.ruleLabel}</span>
            <p className="cr-rule-body">{c.ruleBody}</p>
            <p className="cr-rule-foot">{c.ruleFoot}</p>
          </div>
        </section>

        {/* ── PROCESS ────────────────────────────────────────────── */}
        <section className="cr-section cr-section--tint">
          <div className="cr-wrap">
            <span className="cr-label">{c.stepLabel}</span>
            <h2 className="cr-title">{c.stepTitle}</h2>
            <ol className="cr-process">
              {c.steps.map((s, i) => (
                <li className="cr-process-step" key={s.t}>
                  <span className="cr-process-num">{String(i + 1).padStart(2, '0')}</span>
                  <h4>{s.t}</h4>
                  <p>{s.d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── APPLICATION ────────────────────────────────────────── */}
        <section className="cr-section cr-form-section" id="apply">
          <div className="cr-wrap">
            <span className="cr-label">{c.formLabel}</span>
            <h2 className="cr-title">{c.formTitle}</h2>
            <p className="cr-lead">{c.formLead}</p>

            <CareerApplicationForm isAr={isAr} />

            <div className="cr-contact-bar">
              <a href={WHATSAPP} target="_blank" rel="noopener noreferrer" className="cr-contact-item">
                <MessageSquare className="cr-contact-icon" /> {c.contact}
              </a>
              <span className="cr-contact-item">
                <MapPin className="cr-contact-icon" /> {isAr ? 'التجمع الخامس، القاهرة الجديدة' : 'Fifth Settlement, New Cairo'}
              </span>
            </div>
          </div>
        </section>

        {/* ── CLOSING ────────────────────────────────────────────── */}
        <footer className="cr-closing">
          <div className="cr-wrap">
            <p className="cr-quote-en">{c.quoteEn}</p>
            <p className="cr-quote-ar">{c.quoteAr}</p>
            <span className="cr-quote-attr">Zig Ziglar</span>
          </div>
        </footer>
      </div>
    </SiteShell>
  );
}
