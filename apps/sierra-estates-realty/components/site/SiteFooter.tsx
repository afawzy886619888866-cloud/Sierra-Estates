'use client';

/** Footer — port of footerHTML() in deploy/shared.js. */
import React from 'react';
import Link from 'next/link';
import { ArrowRight, Briefcase, ClipboardList, LogIn, MapPin, Mail, Phone, PlusCircle } from 'lucide-react';
import { Facebook, Instagram } from './SocialIcons';
import { useSite } from '@/lib/site/SiteContext';
import { SiteConfig } from '@/lib/config';
import { SHIELD_TIGHT, SHIELD_TIGHT_SIZE } from '@/lib/brand';
import { localizedHref, crossLanguageNote } from '@/lib/site/arabic-routes';

export default function SiteFooter() {
  const { t, lang } = useSite();
  const isAr = lang === 'ar';
  const cairoPlazaHref = isAr ? '/ar/cairo-plaza' : '/cairo-plaza';
  const infoBankHref = isAr ? '/ar/notebookllm' : '/notebookllm';

  return (
    <footer id="site-footer">
      <div className="wrap">
        <nav className="mobile-footer-actions" aria-label={isAr ? 'روابط سريعة' : 'Quick actions'}>
          <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/easy-listing', isAr)} className="mobile-footer-action mobile-footer-action-primary">
            <PlusCircle aria-hidden="true" />
            <span>{isAr ? 'أضف عقارك' : 'Add a listing'}</span>
          </Link>
          <Link href={localizedHref('/request', isAr)} className="mobile-footer-action mobile-footer-action-primary">
            <ClipboardList aria-hidden="true" />
            <span>{isAr ? 'اطلب عقارًا' : 'Request a property'}</span>
          </Link>
          <Link href={localizedHref('/careers', isAr)} className="mobile-footer-action">
            <Briefcase aria-hidden="true" />
            <span>{isAr ? 'الوظائف' : 'Careers'}</span>
          </Link>
          <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/admin/login', isAr)} className="mobile-footer-action">
            <LogIn aria-hidden="true" />
            <span>{isAr ? 'دخول الموظفين' : 'Staff sign in'}</span>
          </Link>
        </nav>
        <div className="foot-grid">
          <div>
            <Link href={localizedHref('/', isAr)} className="brand">
              <span className="mark logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={SHIELD_TIGHT}
                  alt="Sierra Estates"
                  width={SHIELD_TIGHT_SIZE.width}
                  height={SHIELD_TIGHT_SIZE.height}
                  style={{ objectFit: 'contain' }}
                />
              </span>
              <span>
                <b style={{ letterSpacing: '0.04em' }}>{isAr ? 'سييرا إيستيتس' : 'Sierra Estates'}</b>
                <small style={{ color: '#EAB308', fontWeight: 700, letterSpacing: '0.08em' }}>{t('brandSub')}</small>
              </span>
            </Link>
            <p className="blurb">{t('footBlurb')}</p>
            <div className="news">
              <input placeholder={t('footNews')} aria-label={t('footNews')} />
              <button type="button" aria-label={t('footNews')}>
                <ArrowRight className="i" />
              </button>
            </div>
          </div>

          <div className="fcol">
            <h5>{t('fExplore')}</h5>
            <Link href={localizedHref('/properties', isAr)}>{isAr ? 'عقارات للبيع والإيجار' : 'Properties (Buy & Rent)'}</Link>
            <Link title={crossLanguageNote('/compounds', isAr, 'هذه الصفحة بالإنجليزية فقط')} href={localizedHref('/compounds', isAr)}>{t('fCpds')}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/net', isAr)} style={{ color: '#e9c176', fontWeight: 600 }}>
              {isAr ? 'الخريطة والرادار العقاري' : 'Map & Radar Scanner'}
            </Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/easy-listing', isAr)} style={{ color: '#10b981', fontWeight: 600 }}>
              {isAr ? 'إضافة عقار (مالك أو وسيط)' : 'Add Property Listing'}
            </Link>
            <Link href={localizedHref('/request', isAr)}>
              {isAr ? 'طلب وحدة مخصصة' : 'Request Bespoke Unit'}
            </Link>
          </div>

          <div className="fcol">
            <h5>{isAr ? 'المشاريع وبنك المعلومات' : 'Projects & Intelligence'}</h5>
            <Link href={cairoPlazaHref} style={{ color: '#e9c176', fontWeight: 600 }}>
              {isAr ? 'مشاريع كايرو بلازا' : 'Cairo Plaza Projects'}
            </Link>
            <Link href={infoBankHref} style={{ color: '#d4af37', fontWeight: 600 }}>
              {isAr ? 'بنك معلومات القاهرة الجديدة' : 'New Cairo Info Bank'}
            </Link>
            <Link href={localizedHref('/careers', isAr)}>
              {isAr ? 'انضم لفريقنا (وظائف)' : 'Careers & Opportunities'}
            </Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/admin/login', isAr)}>
              {isAr ? 'دخول الموظفين' : 'Staff sign in'}
            </Link>
            <Link href={localizedHref('/request', isAr)}>{t('fAgent')}</Link>
          </div>

          <div className="fcol">
            <h5>{t('fDiscover')}</h5>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/compounds', isAr)}>{t('z1')}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/compounds', isAr)}>{t('z2')}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/compounds', isAr)}>{t('z3')}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/compounds', isAr)}>{t('z4')}</Link>
          </div>

          <div className="fcol">
            <h5>{t('fTouch')}</h5>
            <div className="contact-line"><MapPin className="i" /><span>{t('fAddr')}</span></div>
            <div className="contact-line">
              <Phone className="i" style={{ color: '#10b981' }} />
              <a href={`https://wa.me/${SiteConfig.contact.whatsapp}`} target="_blank" rel="noopener noreferrer" style={{ color: '#10b981', fontWeight: 600 }}>
                <bdi dir="ltr">{SiteConfig.contact.whatsappDisplay}</bdi> (WhatsApp Business)
              </a>
            </div>
            {/* Tap to dial (2026-12-31). The WhatsApp line above is the primary
                action and stays first; this is the plain call link a visitor on a
                phone can tap. The number comes from SiteConfig, never a country
                code concatenated onto the local form. */}
            <div className="contact-line">
              <Phone className="i" />
              <a href={`tel:${SiteConfig.contact.whatsappE164}`}>
                {isAr ? 'اتصل بنا' : 'Call us'}: <bdi dir="ltr">{SiteConfig.contact.whatsappDisplay}</bdi>
              </a>
            </div>
            <div className="contact-line">
              <ArrowRight className="i" style={{ color: '#c9a84c' }} />
              <a href="/downloads/sierra-whatsapp-business-card.png" download="Sierra-Estates-WhatsApp-QR.png" style={{ color: '#c9a84c', fontSize: 12 }}>
                {isAr ? 'كارت واتساب بزنس (QR VIP)' : 'VIP WhatsApp Business QR'}
              </a>
            </div>
            <div className="contact-line"><Mail className="i" /><span>Info@sierra-estates.net</span></div>
          </div>
        </div>

        <div className="foot-bottom">
          <span>{t('rights')}</span>
          <div className="socials">
            <a href={SiteConfig.branding.social.facebook} target="_blank" rel="noopener noreferrer" aria-label="Official Facebook Page"><Facebook className="i" /></a>
            <a href={SiteConfig.branding.social.whatsappChannel} target="_blank" rel="noopener noreferrer" aria-label="Official WhatsApp Channel">WA Channel</a>
            <a href={SiteConfig.branding.social.whatsappGroup} target="_blank" rel="noopener noreferrer" aria-label="Official WhatsApp Group">WA Group</a>
            <a href="https://sierra-estates.net" aria-label="Sierra Estates Website"><Instagram className="i" /></a>
          </div>
        </div>
      </div>
    </footer>
  );
}
