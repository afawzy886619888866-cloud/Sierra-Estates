'use client';

/**
 * SIERRA ESTATES — CAREER APPLICATION FORM.
 *
 * Owner order of 22 Dec 2026: a low-friction form a candidate can finish on a
 * phone. Nine fields, one screen of questions, nothing optional made mandatory.
 *
 * Asked: full name, WhatsApp number (validated as an Egyptian mobile), area of
 * residence, preferred work mode, target role (auto-selected by the role card
 * the candidate pressed), prior sales / real estate experience, whether they
 * have a car, a two-line background note, and an optional CV.
 *
 * Submits through the same Server Action as before (`submitCareerApplication`
 * in lib/actions/career-application.ts), so an application still lands in
 * public.career_applications, still appends to the Careers_Applicants sheet and
 * still fires the Telegram HR alert. The success state shows the reference ID,
 * the 48-hour expectation and a WhatsApp CTA whose number comes from SiteConfig.
 */

import React, { useActionState, useState } from 'react';
import { CheckCircle2, Loader2, Send, UploadCloud, AlertCircle, Car, MessageSquare, MapPin } from 'lucide-react';
import { submitCareerApplication } from '@/lib/actions/career-application';
import { initialCareerFormState } from '@/lib/actions/career-form-state';
import { CAREER_ROLES } from '@/lib/site/career-roles';
import { CAREERS_WHATSAPP_NUMBER } from '@/lib/site/career-media';

const AREAS = [
  { value: 'new-cairo', ar: 'القاهرة الجديدة', en: 'New Cairo' },
  { value: 'nasr-city', ar: 'مدينة نصر', en: 'Nasr City' },
  { value: 'heliopolis', ar: 'مصر الجديدة', en: 'Heliopolis' },
  { value: 'abbasiya', ar: 'العباسية', en: 'Abbasiya' },
  { value: 'other', ar: 'مكان تاني', en: 'Other' },
];

const WORK_MODES = [
  { value: 'Office', ar: 'من المكتب', en: 'Office' },
  { value: 'Hybrid', ar: 'هجين', en: 'Hybrid' },
  { value: 'Remote', ar: 'أونلاين', en: 'Remote' },
];

const EXPERIENCE = [
  { value: 'none', ar: 'مفيش خبرة', en: 'No experience yet' },
  { value: 'under1', ar: 'أقل من سنة', en: 'Under a year' },
  { value: '1to3', ar: 'من سنة لـ ٣ سنين', en: '1 to 3 years' },
  { value: '3to5', ar: 'من ٣ لـ ٥ سنين', en: '3 to 5 years' },
  { value: 'over5', ar: 'أكتر من ٥ سنين', en: 'More than 5 years' },
];

export default function CareerApplicationForm({
  isAr = false,
  role,
  onRoleChange,
}: {
  isAr?: boolean;
  role: string;
  onRoleChange: (role: string) => void;
}) {
  const [state, formAction, isPending] = useActionState(submitCareerApplication, initialCareerFormState);
  const [cvFileName, setCvFileName] = useState('');
  const [photoFileName, setPhotoFileName] = useState('');
  const [hasCar, setHasCar] = useState('');
  const [workMode, setWorkMode] = useState('Hybrid');

  const err = (field: string) => state.fieldErrors?.[field];
  const L = (ar: string, en: string) => (isAr ? ar : en);

  if (state.status === 'success') {
    const waText = encodeURIComponent(
      L(
        `مساء الخير، أنا قدّمت على وظيفة في سيرا إستيتس. رقم الطلب: ${state.appId ?? ''}`,
        `Hello, I applied for a role at Sierra Estates. My reference is ${state.appId ?? ''}.`
      )
    );
    return (
      <div className="cr-form-card cr-form-success">
        <CheckCircle2 className="cr-success-icon" />
        <h3>{L('وصلنا طلبك.', 'Your application is in.')}</h3>
        <div className="cr-app-code">{state.appId}</div>
        <p className="cr-fine cr-fine--center">
          {L('احتفظ بالرقم ده — هو مرجع طلبك.', 'Keep this reference. It is your application number.')}
        </p>
        <p>
          {L(
            'بنقرا كل طلب، وهنرد عليك في خلال ٤٨ ساعة على نفس رقم الواتساب اللي كتبته.',
            'We read every application and will reply within 48 hours on the WhatsApp number you gave us.'
          )}
        </p>
        <a
          className="cr-btn cr-btn--wa cr-wa-cta"
          href={`https://wa.me/${CAREERS_WHATSAPP_NUMBER}?text=${waText}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <MessageSquare className="cr-btn-icon" /> {L('كلّم التوظيف على واتساب', 'Message hiring on WhatsApp')}
        </a>
        <p className="cr-fine">
          {state.delivery?.sheet && state.delivery?.telegram
            ? L(
                'الطلب محفوظ ومسلّم لفريق التوظيف. مش محتاج تقدّم تاني.',
                'Saved and delivered to the hiring desk. There is no need to apply again.'
              )
            : L(
                'الطلب محفوظ. بعض خطوات التسليم الداخلي لسه شغّالة، ومش محتاج تقدّم تاني.',
                'Your application is saved. Some internal delivery steps are still pending. There is no need to apply again.'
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

      <div className="cr-form-group">
        <label htmlFor="ca-fullName">{L('الاسم بالكامل *', 'Full name *')}</label>
        <input
          id="ca-fullName"
          name="fullName"
          type="text"
          required
          maxLength={120}
          autoComplete="name"
          placeholder={L('مثال: أحمد محمد', 'e.g. Ahmed Mohamed')}
          aria-invalid={Boolean(err('fullName'))}
        />
        {err('fullName') && <FieldError>{err('fullName')}</FieldError>}
      </div>

      <div className="cr-form-group">
        <label htmlFor="ca-phone">{L('رقم الواتساب *', 'WhatsApp number *')}</label>
        <input
          id="ca-phone"
          name="phone"
          type="tel"
          required
          inputMode="tel"
          maxLength={20}
          autoComplete="tel"
          placeholder="01xxxxxxxxx"
          aria-invalid={Boolean(err('phone'))}
        />
        {err('phone') && <FieldError>{err('phone')}</FieldError>}
      </div>

      <div className="cr-form-row">
        <div className="cr-form-group">
          <label htmlFor="ca-area">{L('ساكن فين؟ *', 'Where do you live? *')}</label>
          <select id="ca-area" name="area" required defaultValue="" aria-invalid={Boolean(err('area'))}>
            <option value="" disabled>
              {L('— اختار —', '— Select —')}
            </option>
            {AREAS.map((a) => (
              <option key={a.value} value={a.value}>
                {isAr ? a.ar : a.en}
              </option>
            ))}
          </select>
          {err('area') && <FieldError>{err('area')}</FieldError>}
        </div>

        <div className="cr-form-group">
          <label htmlFor="ca-role">{L('الدور اللي بتقدّم عليه *', 'Role you are applying for *')}</label>
          <select
            id="ca-role"
            name="role"
            required
            value={role}
            onChange={(e) => onRoleChange(e.target.value)}
            aria-invalid={Boolean(err('role'))}
          >
            <option value="">{L('— اختار الدور —', '— Select a role —')}</option>
            {CAREER_ROLES.map((r) => (
              <option key={r.id} value={r.title}>
                {isAr ? r.titleAr : r.title}
              </option>
            ))}
          </select>
          {err('role') && <FieldError>{err('role')}</FieldError>}
        </div>
      </div>

      <div className="cr-form-group">
        <label htmlFor="ca-workMode">{L('طريقة الشغل المفضّلة *', 'Preferred work mode *')}</label>
        <div
          className="cr-segmented cr-segmented--three"
          id="ca-workMode"
          role="radiogroup"
          aria-label={L('طريقة الشغل المفضّلة', 'Preferred work mode')}
        >
          {WORK_MODES.map((m) => (
            <label key={m.value} className={`cr-seg ${workMode === m.value ? 'cr-seg--on' : ''}`}>
              <input
                type="radio"
                name="workMode"
                value={m.value}
                required
                checked={workMode === m.value}
                onChange={() => setWorkMode(m.value)}
              />
              {isAr ? m.ar : m.en}
            </label>
          ))}
        </div>
        {err('workMode') && <FieldError>{err('workMode')}</FieldError>}
      </div>

      <div className="cr-form-row">
        <div className="cr-form-group">
          <label htmlFor="ca-experience">{L('خبرة في المبيعات أو العقارات؟ *', 'Prior sales or real estate experience? *')}</label>
          <select id="ca-experience" name="experience" required defaultValue="" aria-invalid={Boolean(err('experience'))}>
            <option value="" disabled>
              {L('— اختار —', '— Select —')}
            </option>
            {EXPERIENCE.map((x) => (
              <option key={x.value} value={x.value}>
                {isAr ? x.ar : x.en}
              </option>
            ))}
          </select>
          {err('experience') && <FieldError>{err('experience')}</FieldError>}
        </div>

        <div className="cr-form-group">
          <label htmlFor="ca-hasVehicle">{L('معاك عربية؟ *', 'Do you own a car? *')}</label>
          <div className="cr-segmented" id="ca-hasVehicle" role="radiogroup" aria-label={L('معاك عربية؟', 'Do you own a car?')}>
            {[
              ['yes', L('أيوه', 'Yes')],
              ['no', L('لأ', 'No')],
            ].map(([value, label]) => (
              <label key={value} className={`cr-seg ${hasCar === value ? 'cr-seg--on' : ''}`}>
                <input
                  type="radio"
                  name="hasVehicle"
                  value={value}
                  required
                  checked={hasCar === value}
                  onChange={() => setHasCar(value)}
                />
                <Car className="cr-seg-icon" />
                {label}
              </label>
            ))}
          </div>
          {err('hasVehicle') && <FieldError>{err('hasVehicle')}</FieldError>}
        </div>
      </div>

      <div className="cr-form-group">
        <label htmlFor="ca-note">{L('سطرين عنك وعن هدفك', 'Two lines about you and what you want')}</label>
        <textarea
          id="ca-note"
          name="note"
          rows={2}
          maxLength={400}
          placeholder={L(
            'مثال: بشتغل في المبيعات من ٣ سنين، وعايز أتعلم الشغل العقاري بمنهج.',
            'e.g. Three years in sales. I want to learn property properly, with a method.'
          )}
        />
        {err('note') && <FieldError>{err('note')}</FieldError>}
      </div>

      <div className="cr-form-group">
        <label htmlFor="ca-cvFile">{L('CV (اختياري — PDF أو Word، لحد ٤ ميجا)', 'CV (optional — PDF or Word, up to 4MB)')}</label>
        <label htmlFor="ca-cvFile" className="cr-file-drop">
          <UploadCloud className="cr-file-icon" />
          <span>{cvFileName || L('اختار ملف…', 'Choose a file…')}</span>
        </label>
        <input
          id="ca-cvFile"
          name="cvFile"
          type="file"
          accept=".pdf,.doc,.docx,application/pdf"
          className="cr-file-input"
          onChange={(e) => setCvFileName(e.target.files?.[0]?.name ?? '')}
        />
        {err('cvFile') && <FieldError>{err('cvFile')}</FieldError>}
      </div>

      <div className="cr-form-group">
        <label htmlFor="ca-photoFile">
          {L('صورة شخصية (اختياري — JPG أو PNG، لحد ٥ ميجا)', 'Personal photo (optional — JPG or PNG, up to 5MB)')}
        </label>
        <label htmlFor="ca-photoFile" className="cr-file-drop">
          <UploadCloud className="cr-file-icon" />
          <span>{photoFileName || L('اختار صورة…', 'Choose a photo…')}</span>
        </label>
        <input
          id="ca-photoFile"
          name="photoFile"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="cr-file-input"
          onChange={(e) => setPhotoFileName(e.target.files?.[0]?.name ?? '')}
        />
        {err('photoFile') && <FieldError>{err('photoFile')}</FieldError>}
        <p className="cr-hint">
          {L(
            'السيرة الذاتية أو الصورة — أي واحدة فيهم كافية. مش لازم الاتنين.',
            'The CV or the photo — either one is enough. You do not need both.'
          )}
        </p>
      </div>

      <button type="submit" className="cr-btn cr-btn--primary cr-submit" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="cr-spin" /> {L('بنبعت الطلب…', 'Submitting…')}
          </>
        ) : (
          <>
            <Send className="cr-btn-icon" /> {L('ابعت الطلب', 'Submit application')}
          </>
        )}
      </button>

      <p className="cr-fine cr-fine--center">
        <MapPin className="cr-inline-icon" />{' '}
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
