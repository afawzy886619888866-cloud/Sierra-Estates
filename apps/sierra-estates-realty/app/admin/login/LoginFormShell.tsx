'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
import styles from './LoginForm.module.css';

// ssr:false — Next.js was otherwise generating BOTH a static prerendered shell
// AND a dynamic serverless function for this route despite
// `export const dynamic = 'force-dynamic'` on the page itself. Rendering
// client-only avoids the static shell entirely.
//
// The loading skeleton below mirrors the real LoginForm layout so the page
// feels instant while the JS bundle loads — no more blank dark screen.
const LoginForm = dynamic(() => import('./LoginForm'), {
  ssr: false,
  loading: () => (
    <div className={styles.page}>
      <div className={styles.card}>
        {/* Brand */}
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div className={styles.logoFrame}>
            <Image
              src="/assets/sierra-estates-official-logo.png"
              alt="Sierra Estates Official Logo"
              width={56}
              height={56}
              priority
              style={{
                borderRadius: 12,
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
          <div className={styles.brand}>
            SIERRA ESTATES 3.0
          </div>
          <div
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: 9,
              letterSpacing: '.18em',
              color: 'rgba(240,237,229,.32)',
              textTransform: 'uppercase',
              marginTop: 6,
            }}
          >
            Intelligence OS · Staff Portal
          </div>
        </div>

        {/* Google button skeleton */}
        <div className={styles.skeletonOAuth} />

        {/* Divider skeleton */}
        <div
          className={styles.skeletonDivider}
        >
          <div className={styles.skeletonRule} />
          <span>Loading… / جاري التحميل</span>
          <div className={styles.skeletonRule} />
        </div>

        {/* Input skeletons */}
        <div className={styles.skeletonInput} />
        <div className={styles.skeletonInput} style={{ marginBottom: 20 }} />

        {/* Submit skeleton */}
        <div className={styles.skeletonSubmit} />
      </div>
    </div>
  ),
});

export default function LoginFormShell() {
  return <LoginForm />;
}
