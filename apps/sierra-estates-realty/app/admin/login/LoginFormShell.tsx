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
        <div
          style={{
            width: '100%',
            height: 46,
            borderRadius: 10,
            border: '1px solid rgba(255,255,255,0.18)',
            background:
              'linear-gradient(180deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.06) 100%)',
            marginBottom: 20,
          }}
        />

        {/* Divider skeleton */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginBottom: 20,
            color: 'rgba(240,237,229,0.3)',
            fontSize: 11,
          }}
        >
          <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.08)' }} />
          <span>Loading… / جاري التحميل</span>
          <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.08)' }} />
        </div>

        {/* Input skeletons */}
        <div
          style={{
            height: 38,
            borderRadius: 10,
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.08)',
            marginBottom: 16,
          }}
        />
        <div
          style={{
            height: 38,
            borderRadius: 10,
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.08)',
            marginBottom: 20,
          }}
        />

        {/* Submit skeleton */}
        <div
          style={{
            width: '100%',
            height: 42,
            borderRadius: 10,
            background: 'linear-gradient(135deg, #C8961A, #E9C176)',
            opacity: 0.5,
          }}
        />
      </div>
    </div>
  ),
});

export default function LoginFormShell() {
  return <LoginForm />;
}
