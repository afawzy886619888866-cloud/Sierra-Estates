'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { isAdminPortalRole } from '@/lib/types';
import { sanitizeAdminRedirect } from '@/lib/utils/admin-redirect';
import styles from './LoginForm.module.css';
import '../admin-portal.css';
import '../design/tokens.css';
import '../design/clay.css';

/**
 * The email hint under the login field, from the build environment.
 * It used to be the owner's personal address written into source, which
 * advertised his inbox on a public login page. NEXT_PUBLIC_ values are inlined
 * at build time, so this is set in the deploy workflow, not on the Worker.
 * Unset means a neutral hint, never an address.
 */
const LOGIN_EMAIL_HINT =
  process.env.NEXT_PUBLIC_ADMIN_LOGIN_HINT?.trim() || 'you@company.com';

interface LoginTranslations {
  brand: string;
  subhead: string;
  authBadge: string;
  quickSignInTitle: string;
  quickSignInOwner: string;
  quickSignInOwnerRole: string;
  quickSignInAgent: string;
  quickSignInAgentRole: string;
  quickSignInAgentScope: string;
  quickSignInAdmin: string;
  instantLocalBtn: string;
  selectedBadge: string;
  botDrawerTitle: string;
  botDrawerDesc: string;
  googleBtn: string;
  googleAsBtn: string;
  divider: string;
  tabCredentialsTitle: string;
  tabMagic: string;
  emailLabel: string;
  emailPlaceholder: string;
  passLabel: string;
  passPlaceholder: string;
  showPass: string;
  hidePass: string;
  rememberMe: string;
  defaultPassNotice: string;
  constantTimeVerified: string;
  submitBtn: string;
  submitMagicBtn: string;
  authenticating: string;
  backToSite: string;
  magicLinkSent: string;
  secBadgeTls: string;
  secBadgeRls: string;
  secBadgeEdge: string;
}

const T_EN: LoginTranslations = {
  brand: 'SIERRA ESTATES 3.0',
  subhead: 'Executive Admin & Intelligence OS',
  authBadge: 'Supabase Auth Engine',
  quickSignInTitle: 'Executive & Inventory Agent Access',
  quickSignInOwner: 'Ahmed Fawzy — Owner & CEO',
  quickSignInOwnerRole: 'OWNER & CEO',
  quickSignInAgent: 'Sierra Inventory Agent & AI Bots',
  quickSignInAgentRole: 'ADD & AVAILABILITY ONLY',
  quickSignInAgentScope: 'Add Listings · Online Sheet · Owner Inventory CRM · AI Bots',
  quickSignInAdmin: 'Executive Admin',
  instantLocalBtn: 'Local 1-Click',
  selectedBadge: 'Selected',
  botDrawerTitle: 'Bots & AI Agents Sign-In (API)',
  botDrawerDesc: 'Automated bots sign in with the credentials provisioned for them in the Worker environment (add listings + availability updates only).',
  googleBtn: 'Sign In with Google',
  googleAsBtn: 'Continue with Google as',
  divider: 'OR CONTINUE WITH CREDENTIALS',
  tabCredentialsTitle: 'Password Sign-In',
  tabMagic: 'Magic Link OTP',
  emailLabel: 'Executive or Agent Email',
  emailPlaceholder: LOGIN_EMAIL_HINT,
  passLabel: 'Password',
  passPlaceholder: 'Type your password',
  showPass: 'Show',
  hidePass: 'Hide',
  rememberMe: 'Remember this workstation',
  defaultPassNotice: 'Operator-configured key:',
  constantTimeVerified: 'Constant-Time Verified',
  submitBtn: 'Sign In to Executive OS',
  submitMagicBtn: 'Send One-Time Magic Link',
  authenticating: 'Authenticating Sovereign Session…',
  backToSite: '← Return to Sierra Estates',
  magicLinkSent: 'Check your email! A Supabase Magic Link has been dispatched to your inbox.',
  secBadgeTls: 'TLS 1.3 / AES-256',
  secBadgeRls: 'Supabase RLS Protected',
  secBadgeEdge: 'Cloudflare Zero Trust Edge',
};

const T_AR: LoginTranslations = {
  brand: 'سييرا العقارية ٣.٠',
  subhead: 'نظام الاستخبارات والإدارة التنفيذية',
  authBadge: 'محرك مصادقة سوبابيز',
  quickSignInTitle: 'دخول المالك والوكيل والذكاء الاصطناعي',
  quickSignInOwner: 'أحمد فوزي — المالك والرئيس التنفيذي',
  quickSignInOwnerRole: 'المالك والمدير العام',
  quickSignInAgent: 'وكيل المخزون والروبوتات الذكية',
  quickSignInAgentRole: 'إضافة وحدات وتحديث الإتاحة فقط',
  quickSignInAgentScope: 'إضافة عقارات · الشيت الأونلاين · متابعة الملاك · روبوتات AI',
  quickSignInAdmin: 'الإدارة التنفيذية',
  instantLocalBtn: 'دخول فوري محلي',
  selectedBadge: 'محدد',
  botDrawerTitle: 'دخول الروبوتات ووكلاء الذكاء الاصطناعي (API)',
  botDrawerDesc: 'تسجّل الروبوتات دخولها بالبيانات المُهيّأة لها في بيئة العامل (إضافة وحدات وتحديث الإتاحة فقط).',
  googleBtn: 'تسجيل الدخول عبر Google',
  googleAsBtn: 'المتابعة عبر Google بحساب',
  divider: 'أو المتابعة ببيانات الدخول المعتمدة',
  tabCredentialsTitle: 'كلمة المرور',
  tabMagic: 'رابط الدخول السريع',
  emailLabel: 'البريد التنفيذي أو بريد الوكيل',
  emailPlaceholder: LOGIN_EMAIL_HINT,
  passLabel: 'كلمة المرور',
  passPlaceholder: 'اكتب كلمة المرور',
  showPass: 'إظهار',
  hidePass: 'إخفاء',
  rememberMe: 'تذكّر مساحة العمل هذه',
  defaultPassNotice: 'مفتاح المشغّل المُهيّأ:',
  constantTimeVerified: 'فحص زمني مؤمّن',
  submitBtn: 'دخول نظام الاستخبارات',
  submitMagicBtn: 'إرسال رابط الدخول السحري',
  authenticating: 'جاري تأكيد الجلسة السيادية…',
  backToSite: '← العودة للموقع العام',
  magicLinkSent: 'تم الإرسال بنجاح! تفقد بريدك الإلكتروني لفتح رابط الدخول المباشر.',
  secBadgeTls: 'تشفير TLS 1.3 / AES-256',
  secBadgeRls: 'حماية RLS من سوبابيز',
  secBadgeEdge: 'حماية Cloudflare Zero Trust',
};

async function createAdminSession(session: { access_token: string; user: { email?: string; id: string; user_metadata?: { full_name?: string } } }, provider: string) {
  const response = await fetch('/api/auth', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      action: 'signin',
      provider,
      token: session.access_token,
      email: session.user.email,
      uid: session.user.id,
      name: session.user.user_metadata?.full_name || session.user.email?.split('@')[0],
    }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result?.ok) {
    throw new Error(result?.error || 'Your account is not approved for the admin portal.');
  }
}

// The login page carries the same identity as the console: it reads the theme
// the console switch stored (dark by default) and paints itself with the clay
// tokens, so signing in never jumps from one design into another.
function useClayTheme() {
  React.useEffect(() => {
    let theme = 'dark';
    try {
      const stored = window.localStorage.getItem('admin_theme');
      if (stored === 'light' || stored === 'dark') theme = stored;
    } catch {
      /* storage blocked: keep the default */
    }
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.clay = 'on';
  }, []);
}

export default function LoginForm() {
  useClayTheme();
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  // Deliberately empty: this field used to default to the owner's personal
  // address, which published it to every visitor. See the neutral hint below.
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [linkPaste, setLinkPaste] = useState('');
  const [pasting, setPasting] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [isMagicLink, setIsMagicLink] = useState(false);
  const [showBotGuide, setShowBotGuide] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const passwordInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordSubmitInFlightRef = useRef(false);
  const sessionExchangeInFlightRef = useRef(false);

  const t = lang === 'ar' ? T_AR : T_EN;
  const isAr = lang === 'ar';

  // Where a plain sign-in lands: the unified overview (/admin), which shows the
  // portfolio and the funnel at a glance. It used to be /admin/today, the
  // per-employee morning screen — a client-assignment list — so every forced
  // re-login dropped the owner onto a list of clients instead of the console.
  // A deep link (?redirect=...) still wins, so links into a specific console
  // keep working, and the morning screen is one click away in the nav.
  const ADMIN_HOME = '/admin';

  const getDestination = () => {
    if (typeof window === 'undefined') return ADMIN_HOME;
    const requested = new URLSearchParams(window.location.search).get('redirect');
    if (!requested) return ADMIN_HOME;
    return sanitizeAdminRedirect(requested);
  };

  const buildCallbackUrl = () => {
    if (typeof window === 'undefined') return undefined;
    const safeRedirect = getDestination();
    const base = `${window.location.origin}/admin/login`;
    return safeRedirect !== ADMIN_HOME ? `${base}?redirect=${encodeURIComponent(safeRedirect)}` : base;
  };

  // ── 1. Hydrate saved language, remember-me & workstation host on mount ──
  useEffect(() => {
    try {
      // One language choice for the whole admin: the console stores it as
      // admin_lang, so the login reads that first and only falls back to its own
      // older key for browsers that still carry one.
      const consoleLang = localStorage.getItem('admin_lang');
      const savedLang =
        consoleLang === 'ar' || consoleLang === 'en'
          ? consoleLang
          : (localStorage.getItem('sierra_admin_login_lang') as 'en' | 'ar' | null);
      if (savedLang === 'ar' || savedLang === 'en') {
        setLang(savedLang);
      }
      const remembered = localStorage.getItem('sierra_admin_remember_email');
      if (remembered) {
        setEmail(remembered);
      }
    } catch (_storageErr) {}

  }, []);

  const handleLangToggle = (nextLang: 'en' | 'ar') => {
    setLang(nextLang);
    try {
      localStorage.setItem('sierra_admin_login_lang', nextLang);
      // Keep the console's key in step so signing in lands on the same language
      // the user just picked here.
      localStorage.setItem('admin_lang', nextLang);
    } catch (_storageErr) {}
  };

  // ── 2. Check existing session, OAuth/Magic Link callback & auth settings ─
  useEffect(() => {
    let isMounted = true;

    // Check which external OAuth providers are actually enabled on Supabase
    const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supaKey =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (supaUrl && supaKey) {
      fetch(`${supaUrl.replace(/\/+$/, '')}/auth/v1/settings`, {
        headers: { apikey: supaKey },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((settings) => {
          if (isMounted && settings?.external) {
            setGoogleEnabled(Boolean(settings.external.google));
          }
        })
        .catch(() => {});
    }

    // Always register Supabase auth listener first so same-tab Magic Link & OAuth
    // callbacks are never missed.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!isMounted) return;
      if (
        event === 'SIGNED_IN' &&
        session?.user &&
        !passwordSubmitInFlightRef.current &&
        !sessionExchangeInFlightRef.current
      ) {
        sessionExchangeInFlightRef.current = true;
        setLoading(true);
        try {
          const provider =
            (session.user.app_metadata?.provider as string | undefined) || 'supabase';
          await createAdminSession(session, provider);
          try {
            sessionStorage.setItem('sierra_admin_auth_checked', '1');
          } catch (_e) {}
          window.location.href = getDestination();
        } catch (err) {
          sessionExchangeInFlightRef.current = false;
          setError(err instanceof Error ? err.message : 'Unable to establish the admin session.');
          setLoading(false);
        }
      }
    });

    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(hashRaw);

      const callbackError =
        searchParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error_description') ||
        hashParams.get('error');

      if (callbackError) {
        setError(callbackError);
        const cleanParams = new URLSearchParams(searchParams);
        cleanParams.delete('error');
        cleanParams.delete('error_description');
        cleanParams.delete('error_code');
        const cleanSearch = cleanParams.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`,
        );
      }

      const code = searchParams.get('code');
      const accessToken = hashParams.get('access_token');
      const hasAuthCallback = Boolean(code || accessToken);

      if (code && !sessionExchangeInFlightRef.current) {
        sessionExchangeInFlightRef.current = true;
        setLoading(true);
        supabase.auth
          .exchangeCodeForSession(code)
          .then(async ({ data, error: exchangeError }) => {
            if (!isMounted) return;
            if (exchangeError || !data?.session?.user) {
              throw exchangeError || new Error('Failed to verify login callback code.');
            }
            const provider =
              (data.session.user.app_metadata?.provider as string | undefined) || 'oauth';
            await createAdminSession(data.session, provider);
            try {
              sessionStorage.setItem('sierra_admin_auth_checked', '1');
            } catch (_e) {}
            window.location.href = getDestination();
          })
          .catch((err) => {
            if (!isMounted) return;
            sessionExchangeInFlightRef.current = false;
            setError(err instanceof Error ? err.message : 'Authentication callback failed.');
            setLoading(false);
          });
      } else if (!hasAuthCallback) {
        // Check server session cookie once (skipped if returning from OAuth/Magic Link)
        fetch('/api/auth', { credentials: 'same-origin', cache: 'no-store' })
          .then((res) => res.json())
          .then((data) => {
            if (!isMounted) return;
            if (data?.signedIn && isAdminPortalRole(data.role)) {
              let recentlyRedirected = false;
              try {
                const lastTs = Number(sessionStorage.getItem('sierra_admin_auth_redirect_ts') || '0');
                recentlyRedirected = Date.now() - lastTs < 3000;
                if (!recentlyRedirected) {
                  sessionStorage.setItem('sierra_admin_auth_redirect_ts', String(Date.now()));
                }
              } catch (_e) {}
              if (!recentlyRedirected) {
                window.location.href = getDestination();
              }
            } else {
              // Safely clear any stale client Supabase session when no callback is in flight
              supabase.auth.signOut().catch(() => {});
            }
          })
          .catch((err) => {
            console.warn('[LoginForm] Session verification:', err);
          });
      }
    }

    return () => {
      isMounted = false;
      subscription?.unsubscribe?.();
    };
  }, []);

  // ── 2b. Instant Sovereign 1-Click Sign-In (localhost only) ────────────────

  // ── 3. Password Login via Server Session & Supabase ──────────────────────
  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);
    passwordSubmitInFlightRef.current = true;

    // Credentials filled by the browser's password manager land in the DOM
    // without firing React's onChange, and the next render resets these
    // controlled inputs to their empty state: the password box shows dots while
    // the value the form submits is empty, so the browser blocks the submit with
    // its own "Please fill out this field" bubble and nothing reaches the server.
    // Read both fields from the DOM at submit time and treat that as the truth;
    // typed values arrive through state exactly as before.
    const domEmail = emailInputRef.current?.value;
    const domPassword = passwordInputRef.current?.value;
    const submittedEmail = (domEmail ?? email).trim();
    const submittedPassword = domPassword ?? password;

    // Say it in the page. A `required` field with an empty value is blocked by
    // the browser before this handler runs, and on a phone its "Please fill out
    // this field" bubble is easy to miss — the button looks dead.
    if (!submittedEmail) {
      setError(isAr ? 'اكتب بريدك الأول.' : 'Type your email first.');
      setLoading(false);
      passwordSubmitInFlightRef.current = false;
      emailInputRef.current?.focus();
      return;
    }
    if (!submittedPassword) {
      setError(isAr ? 'اكتب كلمة المرور الأول.' : 'Type your password first.');
      setLoading(false);
      passwordSubmitInFlightRef.current = false;
      passwordInputRef.current?.focus();
      return;
    }
    if (domPassword !== undefined && domPassword !== password) setPassword(domPassword);
    if (domEmail !== undefined && domEmail !== email) setEmail(domEmail);

    const cleanEmail = submittedEmail;
    const supaEmail = cleanEmail.includes('@') ? cleanEmail : `${cleanEmail}@sierra-estates.net`;

    try {
      if (rememberMe) {
        try {
          localStorage.setItem('sierra_admin_remember_email', cleanEmail);
        } catch (_storageErr) {}
      } else {
        try {
          localStorage.removeItem('sierra_admin_remember_email');
        } catch (_storageErr) {}
      }

      // 1. Authenticate with Supabase Auth Client if possible
      let supaToken: string | undefined = undefined;
      let supaErrorMsg: string | null = null;
      try {
        const res = await supabase.auth.signInWithPassword({
          email: supaEmail,
          password: submittedPassword,
        });
        if (res.data?.session?.access_token) {
          supaToken = res.data.session.access_token;
        } else if (res.error) {
          supaErrorMsg = res.error.message;
        }
      } catch (_sErr) {
        // Fallback to server bootstrap auth
      }

      // 2. Authenticate with Server Auth Route (Sets secure HttpOnly session cookie)
      const serverRes = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'signin',
          email: supaEmail,
          password: submittedPassword,
          token: supaToken,
        }),
      });

      const serverResult = await serverRes.json().catch(() => ({}));

      // Check if Server Auth succeeded
      if (serverRes.ok && serverResult.ok) {
        try {
          sessionStorage.setItem('sierra_admin_auth_checked', '1');
        } catch (_e) {}
        window.location.href = getDestination();
        return;
      }

      if (supaErrorMsg && /email not confirmed/i.test(supaErrorMsg)) {
        throw new Error(
          isAr
            ? 'يرجى تأكيد بريدك الإلكتروني أولاً أو التحقق من بيانات الدخول.'
            : 'Email not confirmed in Supabase. Please check your inbox confirmation link.'
        );
      }

      throw new Error(
        serverResult?.error || (isAr ? 'بيانات الدخول غير صحيحة. يرجى التحقق من البريد وكلمة المرور.' : 'Invalid email or password. Please verify your credentials.')
      );
    } catch (err: any) {
      setError(err?.message || (isAr ? 'فشلت عملية التحقق. يرجى المحاولة مرة أخرى.' : 'Authentication failed. Please check your credentials.'));
    } finally {
      passwordSubmitInFlightRef.current = false;
      setLoading(false);
    }
  };

  // ── 3b. Complete a sign-in from the emailed link, pasted by the user ─────
  // Supabase sends the magic link to the project's Site URL when the app origin
  // is not on the project's Redirect URL allowlist, which is why the link in the
  // email opens the retired Vercel app. The token inside it is still valid, so
  // pasting the link lets the browser verify it on the live origin.
  const handlePasteLink = async () => {
    setError('');
    setSuccessMsg('');
    const raw = linkPaste.trim();
    if (!raw) return;
    setPasting(true);
    try {
      let token = '';
      let type = 'magiclink';
      try {
        const parsed = new URL(raw);
        token = parsed.searchParams.get('token') || parsed.searchParams.get('token_hash') || '';
        const parsedType = parsed.searchParams.get('type');
        if (parsedType) type = parsedType;
        if (!token && parsed.hash) {
          const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
          token = hashParams.get('token') || hashParams.get('access_token') || '';
        }
      } catch {
        token = raw;
      }
      if (!token) throw new Error('That link has no sign-in token. Copy the whole link from the email.');
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        token_hash: token,
        type: type as 'magiclink',
      });
      if (verifyError || !data?.session?.user) {
        throw verifyError || new Error('That link is invalid or was already used.');
      }
      await createAdminSession(data.session, 'email');
      try {
        sessionStorage.setItem('sierra_admin_auth_checked', '1');
      } catch (_e) {}
      window.location.href = getDestination();
    } catch (err: any) {
      setError(err?.message || 'Could not sign in with that link.');
    } finally {
      setPasting(false);
    }
  };

  // ── 4. Magic Link / Passwordless Sign-In via Supabase ────────────────────
  const handleMagicLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);

    const cleanEmail = email.trim();
    const targetEmail = cleanEmail.includes('@') ? cleanEmail : `${cleanEmail}@sierra-estates.net`;

    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: targetEmail,
        options: {
          emailRedirectTo: buildCallbackUrl(),
        },
      });

      if (otpError) {
        throw otpError;
      }

      setSuccessMsg(t.magicLinkSent);
    } catch (err: any) {
      const rawMessage = String(err?.message || '');
      if (/rate limit/i.test(rawMessage)) {
        setError(
          isAr
            ? 'تم إرسال روابط كثيرة الآن. استخدم الرابط الذي وصلك بالفعل في الأسفل، أو ادخل بكلمة المرور.'
            : 'Too many sign-in emails right now. Use the link you already received, pasted below, or sign in with your password.'
        );
      } else {
        setError(rawMessage || (isAr ? 'تعذر إرسال رابط الدخول. يرجى استخدام كلمة المرور.' : 'Failed to send Magic Link. Please try password login.'));
      }
    } finally {
      setLoading(false);
    }
  };

  // ── 5. Google Sign-In (Supabase OAuth) ───────────────────────────────────
  const handleGoogleSignIn = async (hintEmail?: string) => {
    setError('');
    setSuccessMsg('');
    setLoading(true);

    const loginHint = (hintEmail || email).trim();
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: buildCallbackUrl(),
          queryParams: {
            prompt: 'select_account',
            ...(loginHint.includes('@') ? { login_hint: loginHint } : {}),
          },
        },
      });

      if (oauthError) {
        throw oauthError;
      }
    } catch (err: any) {
      setError(err?.message || (isAr ? 'فشل تسجيل الدخول عبر Google. يرجى استخدام البريد وكلمة المرور.' : 'Google sign-in failed. Please use email & password.'));
      setLoading(false);
    }
  };

  return (
    <div className={styles.page} dir={isAr ? 'rtl' : 'ltr'}>
      <div className={styles.card}>
        {/* ── Top Utility Row: Back Link & Language Switcher ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 20,
          }}
        >
          <Link
            href="/"
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--li-muted)',
              textDecoration: 'none',
              transition: 'color .2s ease',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
            className="hover:text-emerald-400"
          >
            {t.backToSite}
          </Link>

          {/* Bilingual Language Switcher */}
          <div
            style={{
              display: 'flex',
              background: 'var(--li-inset)',
              padding: 2,
              borderRadius: 14,
              border: '1px solid rgba(184,145,43,0.18)',
            }}
          >
            <button
              type="button"
              onClick={() => handleLangToggle('en')}
              style={{
                padding: '3px 10px',
                borderRadius: 10,
                border: 'none',
                background: lang === 'en' ? 'rgba(184,145,43,0.2)' : 'transparent',
                color: lang === 'en' ? 'var(--li-ink)' : 'var(--li-muted)',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'monospace',
              }}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => handleLangToggle('ar')}
              style={{
                padding: '3px 10px',
                borderRadius: 10,
                border: 'none',
                background: lang === 'ar' ? 'rgba(184,145,43,0.2)' : 'transparent',
                color: lang === 'ar' ? 'var(--li-ink)' : 'var(--li-muted)',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'sans-serif',
              }}
            >
              عربي
            </button>
          </div>
        </div>

        {/* ── Official Brand Logo with Gold Glow ───────────────────────── */}
        <div className={styles.brandMark} style={{ textAlign: 'center', marginBottom: 18 }}>
          <div className={styles.logoFrame}>
            <Image
              src="/assets/brand/sierra-mark-128.png"
              alt="Sierra Estates Official Emblem"
              width={82}
              height={82}
              priority
              style={{
                borderRadius: 16,
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
        </div>

        {/* ── Brand & Supabase Header ─────────────────────────── */}
        <div className={styles.brandHeader} style={{ textAlign: 'center', marginBottom: 22 }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '4px 12px',
              borderRadius: 20,
              background: 'rgba(184,145,43,0.08)',
              border: '1px solid rgba(184,145,43,0.22)',
              marginBottom: 12,
            }}
          >
            {/* Supabase Logo SVG */}
            <svg width="14" height="14" viewBox="0 0 109 113" fill="none">
              <path
                d="M63.7076 110.284C60.848 113.885 55.0243 111.957 54.8876 107.362L52.8687 39.4974H96.533C104.918 39.4974 109.684 49.0799 104.575 55.7299L63.7076 110.284Z"
                fill="#3ECF8E"
              />
              <path
                d="M45.317 2.716C48.1766 -0.885177 54.0003 1.04306 54.137 5.63777L56.1559 73.5026H12.4916C4.10682 73.5026 -0.659359 63.9201 4.44976 57.2701L45.317 2.716Z"
                fill="#3ECF8E"
                fillOpacity="0.75"
              />
            </svg>
            <span
              style={{
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: 10,
                fontWeight: 600,
                letterSpacing: '.14em',
                color: 'var(--li-ink)',
                textTransform: 'uppercase',
              }}
            >
              {t.authBadge}
            </span>
          </div>

          <div className={styles.brand} style={{ fontFamily: isAr ? "'Cairo', sans-serif" : undefined }}>
            {t.brand}
          </div>
          <div
            style={{
              fontFamily: isAr ? "'Cairo', sans-serif" : "'JetBrains Mono', monospace",
              fontSize: 11,
              letterSpacing: isAr ? 'normal' : '.12em',
              color: 'var(--li-muted)',
              marginTop: 4,
            }}
          >
            {t.subhead}
          </div>
          {/* The tagline, directly under the wordmark: small, letterspaced,
              copper in light and lifted copper in dark, so it reads without
              crowding the form (owner direction 2026-12-18). */}
          <div
            style={{
              marginTop: 10,
              fontSize: 10.5,
              fontWeight: 800,
              letterSpacing: '0.16em',
              textTransform: 'uppercase',
              color: 'var(--li-tagline, #a9724c)',
              fontFamily: "'Inter', system-ui, sans-serif",
            }}
          >
            THE BEST DECISIONS, AI-DRIVEN
          </div>
        </div>

        {/* ── Executive & Scoped Inventory Agent Role Cards ────── */}
        <div
          className={styles.roleCards}
          style={{
            marginBottom: 20,
            padding: '14px',
            borderRadius: 16,
            background: 'var(--li-bg)',
            border: '1px solid rgba(184,145,43,0.28)',
          }}
        >
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: isAr ? 'normal' : '.12em',
              textTransform: 'uppercase',
              color: 'var(--li-ink)',
              marginBottom: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>{t.quickSignInTitle}</span>
            <span
              style={{
                fontSize: 9,
                fontWeight: 700,
                color: 'var(--li-ink)',
                background: 'rgba(184,145,43,0.1)',
                border: '1px solid rgba(184,145,43,0.2)',
                padding: '2px 7px',
                borderRadius: 6,
              }}
            >
              RBAC
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
            {/* Card 1: Owner & CEO */}
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                border: '1px solid rgba(184,145,43,0.32)',
                background: 'rgba(184,145,43,0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--li-ink)', fontSize: 12.5, fontWeight: 700, fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit' }}>
                  <span>{t.quickSignInOwner}</span>
                </span>
                <span style={{ fontSize: 8.5, fontWeight: 800, padding: '2px 6px', borderRadius: 6, background: 'rgba(184,145,43,0.25)', color: 'var(--li-ink)', letterSpacing: '.06em', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {t.quickSignInOwnerRole}
                </span>
              </div>
            </div>

            {/* Card 2: Scoped Inventory Agent & AI Bots */}
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                border: '1px solid var(--li-line)',
                borderLeft: '3px solid #D4AF37',
                background: 'var(--li-bg)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--li-ink)', fontSize: 12, fontWeight: 700, fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit' }}>
                  <span>{t.quickSignInAgent}</span>
                </span>
                <span style={{ fontSize: 8.5, fontWeight: 800, padding: '2px 6px', borderRadius: 6, background: 'rgba(184,145,43,0.14)', color: 'var(--li-ink)', letterSpacing: '.04em', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {t.quickSignInAgentRole}
                </span>
              </div>
              <div style={{ fontSize: 10, color: 'var(--li-ink-soft)', marginTop: 4, fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit' }}>
                {t.quickSignInAgentScope}
              </div>
            </div>
          </div>
        </div>

        {googleEnabled && (
          <div className={styles.googleBlock}>
            {/* ── Google OAuth Button ──────────────────────────────── */}
            <button
              type="button"
              onClick={() => handleGoogleSignIn(email)}
              disabled={loading}
              style={{
                width: '100%',
                padding: '11px 16px',
                borderRadius: 12,
                border: '1px solid var(--li-line)',
                background: 'var(--li-line)',
                color: 'var(--li-ink)',
                fontSize: 13,
                fontWeight: 600,
                cursor: loading ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                marginBottom: 18,
                transition: 'all .2s ease',
                fontFamily: 'inherit',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
              <span>
                {email.includes('@')
                  ? `${t.googleAsBtn} ${email.trim()}`
                  : t.googleBtn}
              </span>
            </button>

            {/* ── Divider ─────────────────────────────────────────── */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                marginBottom: 18,
                color: 'var(--li-muted)',
                fontSize: 10,
                fontFamily: isAr ? "'Cairo', sans-serif" : "'JetBrains Mono', monospace",
                letterSpacing: isAr ? 'normal' : '.12em',
              }}
            >
              <div style={{ flex: 1, height: 1, background: 'var(--li-line)' }} />
              <span>{t.divider}</span>
              <div style={{ flex: 1, height: 1, background: 'var(--li-line)' }} />
            </div>
          </div>
        )}

        {/* ── Credentials (owner direction 2026-12-18: on a phone the
            credentials come first; the Google button and the role cards
            follow, so nothing is lost, it is only reordered). ── */}
        <div className={styles.credentials}>
        {/* ── Mode Switcher (Password vs Magic Link) ──────────── */}
        <div
          style={{
            display: 'flex',
            borderRadius: 12,
            background: 'var(--li-inset)',
            padding: 3,
            marginBottom: 18,
            border: '1px solid var(--li-line)',
          }}
        >
          <button
            type="button"
            aria-pressed={!isMagicLink}
            onClick={() => { setIsMagicLink(false); setError(''); setSuccessMsg(''); }}
            style={{
              flex: 1,
              padding: '8px 0',
              borderRadius: 9,
              border: 'none',
              background: !isMagicLink ? 'rgba(184,145,43,0.18)' : 'transparent',
              color: !isMagicLink ? 'var(--li-ink)' : 'var(--li-muted)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all .2s ease',
              fontFamily: 'inherit',
            }}
          >
            {t.tabCredentialsTitle}
          </button>
          <button
            type="button"
            aria-pressed={isMagicLink}
            onClick={() => { setIsMagicLink(true); setError(''); setSuccessMsg(''); }}
            style={{
              flex: 1,
              padding: '8px 0',
              borderRadius: 9,
              border: 'none',
              background: isMagicLink ? 'rgba(184,145,43,0.18)' : 'transparent',
              color: isMagicLink ? 'var(--li-ink)' : 'var(--li-muted)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all .2s ease',
              fontFamily: 'inherit',
            }}
          >
            {t.tabMagic}
          </button>
        </div>

        {/* ── Main Form ───────────────────────────────────────── */}
        <form onSubmit={isMagicLink ? handleMagicLinkSubmit : handlePasswordSubmit}>
          <label
            htmlFor="admin-login-email"
            style={{
              display: 'block',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: isAr ? 'normal' : '.15em',
              textTransform: 'uppercase',
              color: 'var(--li-muted)',
              marginBottom: 6,
              fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit',
            }}
          >
            {t.emailLabel}
          </label>
          <input
            id="admin-login-email"
            ref={emailInputRef}
            className="f-in"
            type="text"
            inputMode="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t.emailPlaceholder}
            style={{
              marginBottom: isMagicLink ? 18 : 14,
              marginInline: 'auto',
              display: 'block',
              color: 'var(--li-ink)',
              border: '1px solid var(--li-sky-line)',
              background: 'var(--li-sky-bg)',
              boxShadow: 'var(--li-sky-glow)',
              borderRadius: 12,
              padding: '10px 14px',
              width: '100%',
              maxWidth: 360,
              boxSizing: 'border-box',
              fontSize: 13,
            }}
          />

          {!isMagicLink && (
            <>
              <label
                htmlFor="admin-login-password"
                style={{
                  display: 'block',
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: isAr ? 'normal' : '.15em',
                  textTransform: 'uppercase',
                  color: 'var(--li-muted)',
                  marginBottom: 6,
                  fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit',
                }}
              >
                {t.passLabel}
              </label>

              <div style={{ position: 'relative', marginBottom: 12, maxWidth: 360, marginInline: 'auto' }}>
                <input
                  id="admin-login-password"
                  ref={passwordInputRef}
                  className="f-in"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.passPlaceholder}
                  style={{
                    marginBottom: 0,
                    paddingInlineEnd: 42,
                    color: 'var(--li-ink)',
                    border: '1px solid var(--li-sky-line)',
                    background: 'var(--li-sky-bg)',
                    boxShadow: 'var(--li-sky-glow)',
                    width: '100%',
                    maxWidth: 360,
                    boxSizing: 'border-box',
                    borderRadius: 12,
                    padding: '10px 14px',
                    fontSize: 13,
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? t.hidePass : t.showPass}
                  title={showPassword ? t.hidePass : t.showPass}
                  style={{
                    position: 'absolute',
                    [isAr ? 'left' : 'right']: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: showPassword ? 'var(--li-ink)' : 'var(--li-muted)',
                    padding: 6,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {showPassword ? (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>

              {/* ── Workstation Persistence & Default Notice ── */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 11,
                  color: 'var(--li-muted)',
                  marginBottom: 16,
                  padding: '2px 0',
                }}
              >
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    style={{ accentColor: '#B8912B', cursor: 'pointer' }}
                  />
                  <span>{t.rememberMe}</span>
                </label>

                <span style={{ color: 'var(--li-ink)', fontFamily: 'monospace', fontSize: 10 }}>
                  {t.constantTimeVerified}
                </span>
              </div>
            </>
          )}

          {isMagicLink && (
            <div
              style={{
                marginBottom: 16,
                padding: '12px 14px',
                borderRadius: 12,
                border: '1px dashed rgba(184,145,43,0.28)',
                background: 'var(--li-inset)',
              }}
            >
              <label
                style={{
                  display: 'block',
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: isAr ? 'normal' : '.12em',
                  textTransform: 'uppercase',
                  color: 'var(--li-muted)',
                  marginBottom: 6,
                }}
              >
                {isAr ? 'وصلك الإيميل؟ لو اللينك بيفتح موقع قديم، الصقه هنا' : 'Got the email? If its link opens an old site, paste it here'}
              </label>
              <input
                className="f-in"
                type="text"
                value={linkPaste}
                onChange={(e) => setLinkPaste(e.target.value)}
                placeholder="https://…/verify?token=…"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  color: 'var(--li-ink)',
                  border: '1px solid rgba(184,145,43,0.24)',
                  background: 'var(--li-inset)',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: 12,
                  marginBottom: 8,
                }}
              />
              <button
                type="button"
                onClick={handlePasteLink}
                disabled={pasting || !linkPaste.trim()}
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(184,145,43,0.4)',
                  background: pasting ? 'rgba(184,145,43,0.16)' : 'rgba(184,145,43,0.1)',
                  color: 'var(--li-ink)',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: pasting ? 'wait' : 'pointer',
                }}
              >
                {pasting ? (isAr ? 'بندخل…' : 'Signing in…') : isAr ? 'ادخل بالرابط ده' : 'Sign in with that link'}
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              aria-live="assertive"
              style={{
                color: '#FF6B6B',
                fontSize: 12,
                marginBottom: 16,
                textAlign: 'center',
                background: 'rgba(255,107,107,0.12)',
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid rgba(255,107,107,0.25)',
              }}
            >
              {error}
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              aria-live="polite"
              style={{
                color: '#3ECF8E',
                fontSize: 12,
                marginBottom: 16,
                textAlign: 'center',
                background: 'rgba(62,207,142,0.12)',
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid rgba(62,207,142,0.25)',
              }}
            >
              {successMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              maxWidth: 360,
              marginInline: 'auto',
              padding: '12px 0',
              borderRadius: 12,
              border: '1px solid var(--li-sky-line)',
              background: 'linear-gradient(160deg, #d6ae5c, #bd9951)',
              color: '#2a2007',
              fontWeight: 800,
              fontSize: 13,
              cursor: loading ? 'wait' : 'pointer',
              fontFamily: 'inherit',
              boxShadow: 'var(--li-sky-glow)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              transition: 'transform .15s ease, box-shadow .15s ease',
            }}
          >
            {loading ? (
              <>
                <svg
                  className={styles.spinner}
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                >
                  <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
                  <path d="M12 2a10 10 0 0 1 10 10" />
                </svg>
                <span>{t.authenticating}</span>
              </>
            ) : isMagicLink ? (
              t.submitMagicBtn
            ) : (
              t.submitBtn
            )}
          </button>

          {/* ── Bots & AI Agents API Sign-In Info Drawer ────── */}
          <div style={{ marginTop: 16 }}>
            <button
              type="button"
              onClick={() => setShowBotGuide((v) => !v)}
              style={{
                width: '100%',
                background: 'rgba(184,145,43,0.06)',
                border: '1px solid rgba(184,145,43,0.2)',
                borderRadius: 10,
                padding: '8px 12px',
                color: 'var(--li-ink)',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontFamily: isAr ? "'Cairo', sans-serif" : 'inherit',
              }}
            >
              <span>{t.botDrawerTitle}</span>
              <span>{showBotGuide ? '▲' : '▼'}</span>
            </button>
            {showBotGuide && (
              <div
                dir="ltr"
                style={{
                  marginTop: 8,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--li-inset)',
                  border: '1px solid var(--li-line)',
                  fontSize: 10.5,
                  color: 'var(--li-ink-soft)',
                  lineHeight: 1.5,
                }}
              >
                <div style={{ marginBottom: 6 }}>{t.botDrawerDesc}</div>
                <pre
                  style={{
                    margin: 0,
                    padding: 8,
                    borderRadius: 8,
                    background: 'var(--li-surface)',
                    color: 'var(--li-ink)',
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 9.5,
                    overflowX: 'auto',
                  }}
                >{`POST /api/auth
Authorization: Bearer <SBR_SECRET_KEY>
{"action":"bot_signin","email":"<bot-email-from-env>","botName":"openclaw-inventory"}`}</pre>
              </div>
            )}
          </div>

          {/* ── Security Trust Badges ────────────────────────── */}
          <div
            style={{
              marginTop: 20,
              paddingTop: 16,
              borderTop: '1px solid var(--li-line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              flexWrap: 'wrap',
              fontSize: 9.5,
              color: 'var(--li-muted)',
              fontFamily: isAr ? "'Cairo', sans-serif" : "'JetBrains Mono', monospace",
            }}
          >
            <span className={styles.securityBadge}>{t.secBadgeTls}</span>
            <span className={styles.securityBadge}>{t.secBadgeRls}</span>
            <span className={styles.securityBadge}>{t.secBadgeEdge}</span>
          </div>
        </form>
        </div>
      </div>

    </div>
  );
}
