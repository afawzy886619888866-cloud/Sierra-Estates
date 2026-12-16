'use client';

/**
 * Ice-identity home hero.
 *
 * Structure follows the Houzez pattern that was studied and mapped in the
 * Houzez File: a full-bleed ground, a serif headline on the left, one visual
 * on the right, a floating card overlapping the visual's corner, and the
 * search strip immediately under it.
 *
 * The visual is the owner's schematic master plan, not a photo carousel. It is
 * an illustration: no compound pin is drawn on it, and it makes no claim to be
 * survey geography. The interactive map is further down the page and stays
 * closed until the visitor filters.
 */
import React from 'react';
import Link from 'next/link';
import { ArrowRight, MapPin } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

type Slide = { main: string; mainAr: string };

export default function HomeIceHero({ compoundCount }: { compoundCount: number }) {
  const { isAr } = useSite();
  const slide = (HZDATA.slides as unknown as Slide[])[0];
  const headline = isAr ? slide.mainAr : slide.main;
  const prefix = isAr ? '/ar' : '';

  return (
    <header className="hice" data-testid="home-hero-ice">
      <div className="hice-in">
        <div className="hice-copy">
          <p className="hice-eye">{isAr ? 'سييرا إستيتس · التجمع الخامس' : 'SIERRA ESTATES · FIFTH SETTLEMENT'}</p>
          <h1 className="hice-h1">{headline}</h1>
          <p className="hice-sub">
            {isAr
              ? 'كل وحدة هنا من الكتالوج المنشور: السعر والصورة والموقع من سجل الوحدة نفسه. الخريطة تفتح لما تفلتر، والنتيجة من المخزون الحي.'
              : 'Every home here comes from the published catalog: price, photo and place are the record\u2019s own. The map opens when you filter, and answers with live inventory.'}
          </p>
          <div className="hice-acts">
            <a className="hice-btn" href="#home-filter">
              <MapPin className="hice-i" />
              <span>{isAr ? 'فلتر وافتح الخريطة' : 'Filter and open the map'}</span>
            </a>
            <Link className="hice-btn hice-btn-ghost" href={`${prefix}/properties`}>
              <span>{isAr ? 'تصفح الوحدات' : 'Browse properties'}</span>
              <ArrowRight className="hice-i" />
            </Link>
          </div>
        </div>

        <figure className="hice-fig">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="hice-img"
            src="/assets/masterplan/schematic-light.webp"
            alt={isAr ? 'المخطط العام التوضيحي للقاهرة الجديدة' : 'Schematic master plan of New Cairo and the eastern expansions'}
          />
          <figcaption className="hice-card">
            <p className="hice-card-eye">{isAr ? 'المخطط العام' : 'Master plan'}</p>
            <p className="hice-card-num">{compoundCount}</p>
            <p className="hice-card-lab">{isAr ? 'كمبوند على مخطط واحد' : 'compounds on one plan'}</p>
            <Link className="hice-card-link" href={`${prefix}/master-map`}>
              {isAr ? 'افتح المخطط' : 'Open the master map'} <ArrowRight className="hice-i" />
            </Link>
          </figcaption>
        </figure>
      </div>
      <p className="hice-note">
        {isAr
          ? 'المخطط رسم توضيحي وليس خريطة مساحية. مواقع الكمبوندات على الخريطة التفاعلية.'
          : 'Illustrative diagram, not survey geography. Compound positions live on the interactive map.'}
      </p>
    </header>
  );
}
