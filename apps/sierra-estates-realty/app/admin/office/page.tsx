import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { can } from '@/lib/server/role-levels';
import { loadOffice } from '@/lib/server/agents-office';
import { CONSOLE_NAV } from '@/components/admin/console-nav';
import Office from './Office';
import type { Lang } from '../dashboard/Board';
import '../itqane-console.css';
import '../design/tokens.css';
import '../design/clay.css';
import './office.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Agents & Bots Office · Sierra Estates Admin',
  description: 'Every agent and bot we run, what it is responsible for, when it last ran, and whether it is alive.',
};

/**
 * /admin/office — the agents and bots office.
 *
 * He asked for this on 2026-12-23 22:09: the work we are following up on should
 * live in an agents and bots office, because he forgets what he set running.
 * So this page is the answer to "what is actually working for me", and it is
 * built to be read in one screen on a phone: the verdict first, the list after
 * it, worst first.
 *
 * Same shell, same tokens, same two themes, one language per page — identical
 * to /admin/dashboard, because a second visual language inside the same console
 * is how an identity stops being one identity.
 *
 * Read-only. It never starts, stops or repairs anything; a control that changes
 * a bot belongs with the bot's own page (/admin/bots), not here.
 */
export default async function OfficePage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  if (!session || !can(session.role, 'dashboard:read')) {
    redirect('/admin/tasks');
  }

  const cookieStore = await cookies();
  const lang: Lang = cookieStore.get('admin_lang')?.value === 'ar' ? 'ar' : 'en';
  const ar = lang === 'ar';

  const { all } = await searchParams;
  const data = await loadOffice();

  return (
    <div className="iq-root">
      <div className="iq-shell">
        <aside className="iq-sidebar">
          <div className="iq-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/brand/sierra-mark-128.png" alt="" />
            <div>
              <strong>{ar ? 'سييرا إستيتس' : 'Sierra Estates'}</strong>
              <span>ADMIN · SIERRA ESTATES</span>
            </div>
          </div>
          <nav className="iq-nav" aria-label={ar ? 'أقسام الكونسول' : 'Console sections'}>
            {CONSOLE_NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className={`iq-nav-item ${item.href === '/admin/office' ? 'is-active' : ''}`}
                aria-current={item.href === '/admin/office' ? 'page' : undefined}
              >
                <span className="iq-nav-emoji" aria-hidden="true">
                  {item.emoji}
                </span>
                <span className="iq-nav-label">
                  <span>{ar ? item.labels.ar : item.labels.en}</span>
                </span>
              </a>
            ))}
          </nav>
          <div className="iq-side-foot">{ar ? 'قراءة فقط' : 'READ ONLY'}</div>
        </aside>

        <main className="iq-main">
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>
                {ar ? 'مكتب الوكلاء والبوتات' : 'Agents & bots office'} <span className="iq-sep">·</span>{' '}
                {ar ? 'Office' : 'مكتب الوكلاء والبوتات'}
              </h1>
              <p>
                {ar
                  ? 'كل وكيل وبوت بنشغّله، مسؤول عن إيه، آخر مرة اشتغل امتى، وآخر حاجة طلّعها.'
                  : 'Every agent and bot we run, what it is responsible for, when it last ran, and what it last produced.'}
              </p>
            </div>
            <div className="iq-header-meta">
              <span>
                {ar ? 'اتولّد' : 'generated'} <b dir="ltr">{data.generatedAt.slice(0, 16).replace('T', ' ')}</b>
              </span>
              <a className="iq-btn iq-btn-ghost" href="/admin/dashboard">
                {ar ? 'لوحة المتابعة' : 'Dashboard'}
              </a>
            </div>
          </header>

          <Office data={data} lang={lang} showAll={all === '1'} />
        </main>
      </div>
    </div>
  );
}
