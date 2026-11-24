'use client';
import React, { useState } from 'react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
export default function CareerPage() {
  const { isAr } = useSite();
  const [status,setStatus]=useState<'idle'|'sending'|'saved'|'error'>('idle');
  const [message,setMessage]=useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(status==='sending'||status==='saved')return;
    const f=new FormData(e.currentTarget);
    const questionnaire={workedInRealEstate:f.get('workedInRealEstate'),educationStatus:f.get('educationStatus'),previousJobs:f.get('previousJobs'),workPreference:f.get('workPreference')};
    setStatus('sending'); setMessage('');
    try {
      const res=await fetch('/api/careers/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fullName:f.get('fullName'),phone:f.get('phone'),email:f.get('email'),role:'General careers enquiry',experienceYears:Number(f.get('experienceYears')),hasVehicle:f.get('hasVehicle')==='yes',questionnaire})});
      const data=await res.json(); if(!res.ok||!data.persisted)throw new Error('not saved');
      setStatus('saved');setMessage(isAr?`تم حفظ طلبك. رقم المتابعة: ${data.appCode || data.applicationId}. لا تحتاج للتقديم مرة أخرى.`:`Your application is saved. Reference: ${data.appCode || data.applicationId}. You do not need to apply again.`);
    }catch{setStatus('error');setMessage(isAr?'لم نتمكن من تأكيد الحفظ. يرجى التواصل معنا قبل إعادة الإرسال لتجنب تكرار الطلب.':'We could not confirm the save. Please contact us before resubmitting to avoid a duplicate application.');}
  }
  const choice=(name:string,labelAr:string,labelEn:string,options:Array<[string,string,string]>)=><label className="career-field">{isAr?labelAr:labelEn}<select name={name} required defaultValue=""><option value="" disabled>{isAr?'اختر إجابتك':'Choose an answer'}</option>{options.map(([value,ar,en])=><option value={value} key={value}>{isAr?ar:en}</option>)}</select></label>;
  return <SiteShell active="career"><main className="se-careers"><section className="se-careers-intro"><span className="se-careers-label">{isAr?'العمل مع سييرا إيستيتس':'CAREERS AT SIERRA ESTATES'}</span><h1>{isAr?'عقارات نفهمها. وعلاقات نبنيها.':'Know the market. Build real connections.'}</h1><p>{isAr?'مهتم بالشغل في بيع وإيجار عقارات التجمع الخامس؟ احكيلنا عن خبرتك وطريقتك في الشغل. البداية إجابات واضحة، مش ملف CV.':'Interested in property sale and rental work in the Fifth Settlement? Tell us about your experience and how you like to work. Start with clear answers, not a CV.'}</p></section>
    <div className="se-careers-grid"><section className="se-careers-panel"><h2>{isAr?'شغل يبدأ بالفهم':'Good work starts with understanding'}</h2><p>{isAr?'في العقارات، التفاصيل بتفرق: تسمع كويس، تفهم احتياج العميل، وتعرض المعلومة بوضوح. لو ده أسلوبك، عرّفنا بنفسك.':'In property, details matter: listening carefully, understanding a client’s needs and sharing clear information. If that sounds like your approach, introduce yourself.'}</p><h3>{isAr?'خبرتك بطريقتك':'Your experience, in your words'}</h3><p>{isAr?'خبرة عقارية أو مشوار مهني مختلف؟ الاستبيان بيساعدنا نفهم خلفيتك. ملء الطلب مش عرض عمل أو تأكيد لوجود وظيفة محددة.':'Real estate experience or a different career path? The questionnaire helps us understand your background. An application is not a job offer or confirmation of a specific vacancy.'}</p><h3>{isAr?'من غير وعود مبالغ فيها':'A straightforward introduction'}</h3><p>{isAr?'لو فيه فرصة مناسبة، تفاصيل الدور وطريقة العمل هتتحدد في التواصل المباشر. لا نطلب CV أو بيانات دفع في الاستبيان.':'If there is a suitable opportunity, the role and working arrangements can be discussed directly. This questionnaire asks for no CV or payment details.'}</p><a href="#career-questionnaire" className="btn">{isAr?'ابدأ التعارف':'Introduce yourself'} ↗</a></section>
    <section className="se-careers-panel" id="career-questionnaire"><h2>{isAr?'عرّفنا بنفسك':'Tell us about yourself'}</h2><form onSubmit={submit} className="career-questionnaire"><fieldset disabled={status==='sending'||status==='saved'}><label className="career-field">{isAr?'الاسم بالكامل':'Full name'}<input name="fullName" autoComplete="name" minLength={2} maxLength={120} required /></label><label className="career-field">{isAr?'رقم الموبايل المصري':'Egyptian mobile number'}<input name="phone" type="tel" autoComplete="tel" required maxLength={40} /></label><label className="career-field">{isAr?'البريد الإلكتروني':'Email'}<input name="email" type="email" autoComplete="email" required maxLength={200}/></label>
    <label className="career-field">{isAr?'كام سنة خبرة في العقارات؟':'Years of real estate experience'}<input name="experienceYears" type="number" min={0} max={50} step={1} required /></label>
    {choice('workedInRealEstate','اشتغلت في العقارات قبل كده؟','Have you worked in real estate before?',[['yes','أيوه','Yes'],['no','لأ','No']])}
    {choice('educationStatus','بتدرس ولا خلصت؟','Are you studying or have you graduated?',[['studying','بدرس','Studying'],['graduated','خلصت دراسة','Finished studying']])}
    <label className="career-field">{isAr?'اشتغلت في إيه قبل كده؟':'What jobs have you done before?'}<textarea name="previousJobs" required maxLength={2000} rows={4}/></label>
    {choice('hasVehicle','عندك عربية؟','Do you have a car?',[['yes','أيوه','Yes'],['no','لأ','No']])}
    <label className="career-field">{isAr?'عايز تشتغل من البيت ولا أونلاين؟ وضّح تفضيلك.':'How would you like to work? Describe your home / online preference.'}<textarea name="workPreference" required maxLength={600} rows={3}/></label><p className="career-privacy">{isAr?'هنستخدم الإجابات للتواصل معاك بخصوص التقديم. لا تكتب أرقام هوية أو بيانات حساسة.':'We use these answers to contact you about your application. Do not include identity numbers or sensitive information.'}</p><button type="submit" className="btn">{status==='sending'?(isAr?'جاري الحفظ…':'Saving…'):(isAr?'إرسال التعارف':'Send your introduction')}</button></fieldset><p role="status" aria-live="polite">{message}</p></form></section></div>
  </main></SiteShell>;
}
