'use client';

import React from 'react';
import SiteShell from '@/components/site/SiteShell';
import { useSite } from '@/lib/site/SiteContext';
import { careersContent } from '@/lib/site/careers-content';

/** Content is separate from layout. Only owner-approved openings belong here. */
export default function CareerPage() {
  const { isAr } = useSite();
  const text = careersContent[isAr ? 'ar' : 'en'];
  return <SiteShell active="career"><main className="se-careers">
    <section className="se-careers-intro">
      <span className="se-careers-label">{text.label}</span>
      <h1>{text.title}</h1>
      <p>{text.intro}</p>
    </section>
    <div className="se-careers-grid">
      <section className="se-careers-panel" aria-labelledby="careers-openings">
        <h2 id="careers-openings">{text.openingsTitle}</h2>
        {text.openings.length ? text.openings.map(job => <article key={job.id}><h3>{job.title}</h3><p>{job.description}</p></article>) : <p>{text.openingsPending}</p>}
      </section>
      <section className="se-careers-panel" aria-labelledby="careers-application">
        <h2 id="careers-application">{text.applicationTitle}</h2>
        <p>{text.applicationPending}</p>
        <p>{text.noCv}</p>
      </section>
    </div>
  </main></SiteShell>;
}
