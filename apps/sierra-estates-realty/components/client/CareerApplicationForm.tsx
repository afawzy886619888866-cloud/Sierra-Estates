'use client';

/**
 * SIERRA ESTATES — CAREER APPLICATION FORM.
 *
 * Submits through the same Server Action as before (`submitCareerApplication`
 * in lib/actions/career-application.ts), so an application still lands in
 * public.career_applications, still appends to the Careers_Applicants sheet and
 * still fires the Telegram HR alert. Only the questions changed.
 *
 * Asked: full name, age, phone, email, role, years of experience, car,
 * Excel level, what they are genuinely good at, which problems they want the
 * company to solve with them, which training they feel they need, what they can
 * do with AI beyond generating images and chatting, a free-text skills field,
 * an optional CV and an optional note.
 */

import React, { useActionState, useState } from 'react';
import { CheckCircle2, Loader2, Send, UploadCloud, AlertCircle, Car, Sparkles, Brain, MessageSquare } from 'lucide-react';
import { submitCareerApplication } from '@/lib/actions/career-application';
import { initialCareerFormState } from '@/lib/actions/career-form-state';
import { CAREER_ROLES } from '@/lib/site/career-roles';
import { CAREERS_APPLICANT_GROUP_URL } from '@/lib/site/career-media';

const EXCEL_LEVELS = [
  { value: 'basics', ar: 'أساسيات — جداول وبيانات', en: 'Basics — tables and data entry' },
  { value: 'intermediate', ar: 'متوسط — معادلات وفلترة', en: 'Intermediate — formulas and filters' },
  { value: 'advanced', ar: 'قوي — Pivot و VLOOKUP وربط شيتات', en: 'Advanced — pivots, lookups, linked sheets' },
  { value: 'expert', ar: 'متقدم — أتمتة وتقارير ومؤشرات', en: 'Expert — automation, reporting, dashboards' },
];

export default function CareerApplicationForm({ isAr = false }: { isAr?: boolean }) {
  const [state, formAction, isPending] = useActionState(submitCareerApplication, initialCareerFormState);
  const [cvFileName, setCvFileName] = useState('');
  const [role, setRole] = useState('');
  const [hasCar, setHasCar] = useState('');

  const err = (field: string) => state.fieldErrors?.[field];
  const L = (ar: string, en: string) => (isAr ? ar : en);

  if (state.status === 'success') {
    return (
      <div className="cr-form-card cr-form-success">
        <CheckCircle2 className="cr-success-icon" />
        <h3>{L('وصلنا طلبك.', 'Your application is in.')}</h3>
        <p>{state.message}</p>
        <div className="cr-app-code">{state.appId}</div>
        <p className="cr-fine cr-wa-note" dir="rtl">
          بياناتك وصلتنا. الخطوة الجاية إنك تدخل جروب الواتساب، وهناك هتلاقي فيديوهات التدريب ومستجدات الدفعة.
        </p>
        <a
          className="cr-btn cr-btn--wa cr-wa-cta"
          href={CAREERS_APPLICANT_GROUP_URL}
          target="_blank"
          rel="noopener noreferrer"
          dir="rtl"
        >
          <MessageSquare className="cr-btn-icon" /> ادخل جروب الواتساب
        </a>
        <p className="cr-fine">
          {state.delivery?.sheet && state.delivery?.telegram
            ? L(
                'الطلب محفوظ ومسلّم لفريق التوظيف. متبعتوش تاني.',
                'Saved and delivered to the hiring desk. Please do not submit it again.'
              )
            : L(
                'الطلب محفوظ. بعض خطوات التسليم الداخلي لسه، ومتبعتوش تاني.',
                'Your application is saved. Some internal delivery steps are still pending. Please do not submit it again.'
              )}
        </p>
      </div>
    );
  }

  return (
    <form action={formAction} className="cr-form-card" dir={isAr ? 'rtl' : 'ltr'} noValidate={false}>
      {state.status === 'error' && !state.fieldErrors && (
        <div className="cr-form-alert">
          <AlertCircle />
          {state.message}
        </div>
      )}

      <fieldset className="cr-fieldset">
        <legend>{L('البيانات الأساسية', 'The basics')}</legend>

        <div className="cr-form-row">
          <div className="cr-form-group">
            <label htmlFor="ca-fullName">{L('الاسم بالكامل *', 'Full name *')}</label>
            <input id="ca-fullName" name="fullName" type="text" required maxLength={120}
              placeholder={L('مثال: أحمد محمد', 'e.g. Ahmed Mohamed')} aria-invalid={Boolean(err('fullName'))} />
            {err('fullName') && <FieldError>{err('fullName')}</FieldError>}
          </div>
          <div className="cr-form-group">
            <label htmlFor="ca-age">{L('السن *', 'Age *')}</label>
            <input id="ca-age" name="age" type="number" required min={16} max={70} inputMode="numeric"
              placeholder="27" aria-invalid={Boolean(err('age'))} />
            {err('age') && <FieldError>{err('age')}</FieldError>}
          </div>
        </div>

        <div className="cr-form-row">
          <div className="cr-form-group">
            <label htmlFor="ca-phone">{L('الموبايل *', 'Mobile *')}</label>
            <input id="ca-phone" name="phone" type="tel" required inputMode="tel" maxLength={20}
              placeholder="01012345678" aria-invalid={Boolean(err('phone'))} />
            {err('phone') && <FieldError>{err('phone')}</FieldError>}
          </div>
          <div className="cr-form-group">
            <label htmlFor="ca-email">{L('الإيميل *', 'Email *')}</label>
            <input id="ca-email" name="email" type="email" required maxLength={200}
              placeholder="you@example.com" aria-invalid={Boolean(err('email'))} />
            {err('email') && <FieldError>{err('email')}</FieldError>}
          </div>
        </div>

        <div className="cr-form-row">
          <div className="cr-form-group">
            <label htmlFor="ca-role">{L('بتقدّم على أنهي دور؟ *', 'Which role are you applying for? *')}</label>
            <select id="ca-role" name="role" required value={role}
              onChange={(e) => setRole(e.target.value)} aria-invalid={Boolean(err('role'))}>
              <option value="">{L('— اختار الدور —', '— Select a role —')}</option>
              {CAREER_ROLES.map((r) => (
                <option key={r.id} value={r.title}>{isAr ? r.titleAr : r.title}</option>
              ))}
            </select>
            {err('role') && <FieldError>{err('role')}</FieldError>}
          </div>
          <div className="cr-form-group">
            <label htmlFor="ca-experienceYears">{L('سنين خبرتك في العقارات *', 'Years of real estate experience *')}</label>
            <input id="ca-experienceYears" name="experienceYears" type="number" required min={0} max={50} step={0.5}
              placeholder="3" aria-invalid={Boolean(err('experienceYears'))} />
            {err('experienceYears') && <FieldError>{err('experienceYears')}</FieldError>}
          </div>
        </div>

        <div className="cr-form-row">
          <div className="cr-form-group">
            <label htmlFor="ca-hasVehicle">{L('معاك عربية؟ *', 'Do you have a car? *')}</label>
            <div className="cr-segmented" id="ca-hasVehicle" role="radiogroup" aria-label={L('معاك عربية؟', 'Do you have a car?')}>
              {[['yes', L('أيوه', 'Yes')], ['no', L('لأ', 'No')]].map(([value, label]) => (
                <label key={value} className={`cr-seg ${hasCar === value ? 'cr-seg--on' : ''}`}>
                  <input type="radio" name="hasVehicle" value={value} required
                    checked={hasCar === value} onChange={() => setHasCar(value)} />
                  <Car className="cr-seg-icon" />
                  {label}
                </label>
              ))}
            </div>
            {err('hasVehicle') && <FieldError>{err('hasVehicle')}</FieldError>}
          </div>
          <div className="cr-form-group">
            <label htmlFor="ca-excelLevel">{L('مستواك في إكسل؟ *', 'How strong are you in Excel? *')}</label>
            <select id="ca-excelLevel" name="excelLevel" required defaultValue=""
              aria-invalid={Boolean(err('excelLevel'))}>
              <option value="" disabled>{L('— اختار —', '— Select —')}</option>
              {EXCEL_LEVELS.map((l) => (
                <option key={l.value} value={l.value}>{isAr ? l.ar : l.en}</option>
              ))}
            </select>
            {err('excelLevel') && <FieldError>{err('excelLevel')}</FieldError>}
          </div>
        </div>
      </fieldset>

      <fieldset className="cr-fieldset">
        <legend>{L('الشغل والأسلوب', 'Work and approach')}</legend>

        <div className="cr-form-group">
          <label htmlFor="ca-strengths">{L('إيه اللي أنت شاطر فيه بجد؟ *', 'What are you genuinely good at? *')}</label>
          <textarea id="ca-strengths" name="strengths" required rows={3} maxLength={1200}
            placeholder={L('مثال: بقفل صفقات على التليفون، وبعرف أهدّي عميل متوتر…', 'e.g. I close on the phone and I can calm a nervous client…')}
            aria-invalid={Boolean(err('strengths'))} />
          {err('strengths') && <FieldError>{err('strengths')}</FieldError>}
        </div>

        <div className="cr-form-group">
          <label htmlFor="ca-problems">{L('إيه المشاكل اللي تحب الشركة تحلها معاك؟ *', 'Which problems would you like the company to solve with you? *')}</label>
          <textarea id="ca-problems" name="problems" required rows={3} maxLength={1200}
            placeholder={L('مثال: الليدز الضايعة، أو متابعة الملاك بعد أول مكالمة…', 'e.g. leads going cold, or owner follow-up after the first call…')}
            aria-invalid={Boolean(err('problems'))} />
          {err('problems') && <FieldError>{err('problems')}</FieldError>}
        </div>

        <div className="cr-form-group">
          <label htmlFor="ca-trainingNeeded">{L('إيه التدريب اللي حاسس إنك محتاجه؟ *', 'Which training do you feel you need? *')}</label>
          <textarea id="ca-trainingNeeded" name="trainingNeeded" required rows={2} maxLength={1200}
            placeholder={L('مثال: تفاوض، أو إكسل، أو إدارة الوقت…', 'e.g. negotiation, Excel, or time management…')}
            aria-invalid={Boolean(err('trainingNeeded'))} />
          {err('trainingNeeded') && <FieldError>{err('trainingNeeded')}</FieldError>}
        </div>
      </fieldset>

      <fieldset className="cr-fieldset cr-fieldset--ai">
        <legend><Sparkles className="cr-legend-icon" /> {L('الذكاء الاصطناعي — أبعد من الصور والدردشة', 'AI — beyond images and chatting')}</legend>
        <div className="cr-form-group">
          <label htmlFor="ca-aiExperience">
            {L('إيه تاني بتعمله بالـ AI؟ *', 'What else can you do with AI? *')}
          </label>
          <textarea id="ca-aiExperience" name="aiExperience" required rows={3} maxLength={1200}
            placeholder={L(
              'مثال: بستخدمه في تحليل بيانات، أتمتة شغل متكرر، كتابة سكريبتات، أو برومبتات متقدمة… اكتب اللي بتعمله فعلاً.',
              'e.g. data analysis, automating repetitive work, writing scripts, advanced prompting… tell us what you actually do.'
            )}
            aria-invalid={Boolean(err('aiExperience'))} />
          <p className="cr-hint">
            <Brain className="cr-inline-icon" />
            {L(
              'مش بنقصد توليد صور أو دردشة. عايزين نعرف إيه اللي بتعمله بالـ AI في شغلك.',
              'We do not mean generating images or chatting. We want to know what you do with AI in your work.'
            )}
          </p>
          {err('aiExperience') && <FieldError>{err('aiExperience')}</FieldError>}
        </div>
      </fieldset>

      <fieldset className="cr-fieldset">
        <legend>{L('مهاراتك', 'Your skills')}</legend>

        <div className="cr-form-group">
          <label htmlFor="ca-skills">{L('اكتب مهاراتك بحرية', 'Free-text skills')}</label>
          <textarea id="ca-skills" name="skills" rows={3} maxLength={2000}
            placeholder={L('أي حاجة تحس إنها بتفرق: لغات، أدوات، شهادات، خبرة سابقة…', 'Anything that counts: languages, tools, certificates, past work…')} />
        </div>

        <div className="cr-form-row">
          <div className="cr-form-group">
            <label htmlFor="ca-cvUrl">{L('لينك CV (اختياري)', 'CV link (optional)')}</label>
            <input id="ca-cvUrl" name="cvUrl" type="url" maxLength={500} placeholder="https://drive.google.com/…"
              aria-invalid={Boolean(err('cvUrl'))} />
            {err('cvUrl') && <FieldError>{err('cvUrl')}</FieldError>}
          </div>
          <div className="cr-form-group">
            <label htmlFor="ca-cvFile">{L('أو ارفع ملف (PDF أو Word، لحد ٤ ميجا)', 'Or upload a file (PDF/Word, up to 4MB)')}</label>
            <label htmlFor="ca-cvFile" className="cr-file-drop">
              <UploadCloud className="cr-file-icon" />
              <span>{cvFileName || L('اختار ملف…', 'Choose a file…')}</span>
            </label>
            <input id="ca-cvFile" name="cvFile" type="file" accept=".pdf,.doc,.docx,application/pdf"
              className="cr-file-input" onChange={(e) => setCvFileName(e.target.files?.[0]?.name ?? '')} />
            {err('cvFile') && <FieldError>{err('cvFile')}</FieldError>}
          </div>
        </div>

        <div className="cr-form-group">
          <label htmlFor="ca-pitch">{L('أي حاجة تحب تضيفها؟', 'Anything you would like to add?')}</label>
          <textarea id="ca-pitch" name="pitch" rows={2} maxLength={2000}
            placeholder={L('اختياري', 'Optional')} />
        </div>
      </fieldset>

      <button type="submit" className="cr-btn cr-btn--primary cr-submit" disabled={isPending}>
        {isPending ? (
          <><Loader2 className="cr-spin" /> {L('بنبعت الطلب…', 'Submitting…')}</>
        ) : (
          <><Send className="cr-btn-icon" /> {L('ابعت الطلب', 'Submit application')}</>
        )}
      </button>

      <p className="cr-fine cr-fine--center">
        {L(
          'الطلب بيتحفظ في قاعدة بيانات التوظيف وفي شيت الموارد البشرية، وبيوصل تنبيه لفريق التوظيف على طول.',
          'Your application is saved to our recruitment database and HR sheet, with an instant alert to the hiring desk.'
        )}
      </p>
    </form>
  );
}

function FieldError({ children }: { children: React.ReactNode }) {
  return <span className="cr-field-error">{children}</span>;
}
