'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
// The design tokens are imported HERE, not only in LoginForm. They used to
// arrive with the dynamically imported form, which meant the skeleton painted
// before --clay-* existed: it fell back to the light palette while the page
// declared the dark theme, and its near-white text vanished on a white card.
// Importing them in the shell makes the theme attribute and the tokens agree
// from the first frame.
import '../design/tokens.css';
import '../design/clay.css';
import styles from './LoginForm.module.css';
import { BRAND } from '@/components/brand/brand-assets';

// ssr:false — Next.js was otherwise generating BOTH a static prerendered shell
// AND a dynamic serverless function for this route despite
// `export const dynamic = 'force-dynamic'` on the page itself. Rendering
// client-only avoids the static shell entirely.
//
// THE SKELETON IS THE FIRST THING A PHONE SEES, so it has to be right.
//
// Owner report 2026-12-18 3:55pm: on a phone the card came up with the logo and
// the title readable, everything below them white on white, and no email or
// password field anywhere. This skeleton was the cause: its text and blocks
// were hardcoded near-white for the dark card, but before any theme is applied
// the card paints with the LIGHT tokens — so white text landed on a white card.
// It also had no form fields in it, which is why the fields looked missing
// rather than pushed down: on a phone the real form's chunk arrives slowly
// enough that this is the only frame people see.
//
// Two rules for this file now:
//   1. every colour comes from a token, so the skeleton is legible on the light
//      card and the dark one without knowing which it will get;
//   2. the skeleton has the shape of the form — email, password, the sign-in
//      button — before the Google block, matching the real layout at phone
//      sizes, so the first frame already shows where the fields are.
const LoginForm = dynamic(() => import('./LoginForm'), {
  ssr: false,
  loading: () => (
    <div className={styles.page}>
      <div className={styles.card}>
        {/* Brand */}
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div className={styles.logoFrame}>
            <Image
              src={BRAND.mark}
              alt={BRAND.nameEn}
              width={56}
              height={56}
              priority
              style={{ borderRadius: 12, objectFit: 'contain', display: 'block' }}
            />
          </div>
          <div className={styles.brand}>{BRAND.nameEn.toUpperCase()}</div>
          <div
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: 9,
              letterSpacing: '.18em',
              color: 'var(--clay-text-faint, #94a3b8)',
              textTransform: 'uppercase',
              marginTop: 6,
            }}
          >
            Intelligence OS · Staff Portal
          </div>
        </div>

        {/* The form itself, in skeleton: the fields are the point of the page. */}
        <div
          style={{
            fontSize: 10,
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--clay-text-muted, #7b89a4)',
            marginBottom: 8,
          }}
        >
          Executive or agent email
        </div>
        <div
          style={{
            height: 46,
            borderRadius: 10,
            background: 'var(--clay-inset, #e8eef7)',
            border: '1px solid var(--clay-line, rgba(26,41,68,0.10))',
            marginBottom: 14,
          }}
        />
        <div
          style={{
            fontSize: 10,
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--clay-text-muted, #7b89a4)',
            marginBottom: 8,
          }}
        >
          Password
        </div>
        <div
          style={{
            height: 46,
            borderRadius: 10,
            background: 'var(--clay-inset, #e8eef7)',
            border: '1px solid var(--clay-line, rgba(26,41,68,0.10))',
            marginBottom: 18,
          }}
        />

        {/* Submit skeleton */}
        <div
          style={{
            width: '100%',
            height: 46,
            borderRadius: 10,
            background: 'linear-gradient(135deg, #C8961A, #E9C176)',
            opacity: 0.65,
          }}
        />

        {/* Google block skeleton — after the credentials, as in the real form */}
        <div
          style={{
            width: '100%',
            height: 46,
            borderRadius: 10,
            border: '1px solid var(--clay-line, rgba(26,41,68,0.10))',
            background: 'var(--clay-inset, #e8eef7)',
            margin: '20px 0',
          }}
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            color: 'var(--clay-text-faint, #94a3b8)',
            fontSize: 11,
          }}
        >
          <div style={{ flex: 1, height: 1, background: 'var(--clay-hair, rgba(26,41,68,0.07))' }} />
          <span>Loading… / جاري التحميل</span>
          <div style={{ flex: 1, height: 1, background: 'var(--clay-hair, rgba(26,41,68,0.07))' }} />
        </div>
      </div>
    </div>
  ),
});

export default function LoginFormShell() {
  return <LoginForm />;
}
