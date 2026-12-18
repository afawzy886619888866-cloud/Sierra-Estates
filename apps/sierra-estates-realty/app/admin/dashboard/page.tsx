import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { can } from '@/lib/server/role-levels';
import { loadDashboardStats } from '@/lib/server/dashboard-stats';
import AdminThemeSync from '@/components/admin/AdminThemeSync';
// Same reason as /admin/whatsapp: the dark --iq-* tokens live in clay.css, and
// this page's CSS graph did not include it.
import '../design/clay.css';
import '../itqane-console.css';
import './dashboard.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'لوحة المتابعة · Sierra Estates Admin',
  description: 'المهام أولاً، وبعدها الطلبات والعملاء والمعاينات والمخزون — أرقام من الداتابيز مش تقديرات.',
};

/**
 * /admin/dashboard — the operating dashboard.
 *
 * Order and contents are explained at the top of lib/server/dashboard-stats.ts:
 * tasks first (they are the thing that has to happen today), then the demand
 * that comes in, then the funnel, then the inventory. Every figure is a real
 * database count; blocks whose data does not exist say so instead of showing a
 * zero, and the page names the metrics the schema cannot support yet.
 *
 * Access: dashboard:read (owner, managers, auditor, viewer). A staff-level
 * account without it is sent to the task board, which is theirs.
 */
export default async function DashboardPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  if (!session || !can(session.role, 'dashboard:read')) {
    redirect('/admin/tasks');
  }

  const stats = await loadDashboardStats();
  const { tasks, requests, leads, viewings, inventory } = stats;

  return (
    <div className="iq-root" dir="rtl">
      {/* The stored theme, mirrored onto <html>. Without this the page rendered
          on whatever the server sent while the rest of the console flipped. */}
      <AdminThemeSync />
      <div className="db-wrap">
        <header className="db-head">
          <div>
            <h1>لوحة المتابعة</h1>
            <p>
              المهام في المقدمة لأنها اللي لازم تتنفّذ النهاردة. كل رقم تحت محسوب من الداتابيز.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a className="iq-btn iq-btn-gold" href="/admin/tasks">صفحة المهام</a>
            <a className="iq-btn iq-btn-ghost" href="/admin">لوحة الأدمن القديمة</a>
          </div>
        </header>

        {/* ── 1. TASKS ───────────────────────────────────────────────────── */}
        <section className="iq-panel">
          <div className="iq-panel-inner">
            <div className="iq-panel-hd">
              <span className="iq-panel-ic">✅</span>
              <span className="iq-panel-title">المهام</span>
              <span className="db-rank">١</span>
              <span className="iq-panel-meta">
                {tasks.available ? `${tasks.open} مفتوحة` : 'غير متاح'}
              </span>
            </div>
            <div className="iq-panel-bd">
              {!tasks.available ? (
                <div className="db-empty">
                  جدول المهام غير متاح — طبّق migration 065 أولاً.
                </div>
              ) : (
                <>
                  <div className="db-kpis">
                    <div className="db-kpi is-primary">
                      <div className="db-kpi-label">متأخرة</div>
                      <div className="db-kpi-value">{tasks.overdue}</div>
                      <div className="db-kpi-sub">
                        {tasks.open > 0 ? `${Math.round((tasks.overdue / tasks.open) * 100)}% من المفتوح` : '—'}
                      </div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">مستحقة النهاردة</div>
                      <div className="db-kpi-value">{tasks.dueToday}</div>
                      <div className="db-kpi-sub">بموعد النهاردة في القاهرة</div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">شغّالة الآن</div>
                      <div className="db-kpi-value">{tasks.inProgress}</div>
                      <div className="db-kpi-sub">حد بدأ فيها</div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">مفتوحة</div>
                      <div className="db-kpi-value">{tasks.open}</div>
                      <div className="db-kpi-sub">{tasks.noDate} بدون موعد</div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">خلصت في ٧ أيام</div>
                      <div className="db-kpi-value">{tasks.doneThisWeek}</div>
                      <div className="db-kpi-sub">مقفولة فعلاً</div>
                    </div>
                  </div>
                  <p className="db-why">
                    الأرقام فوق مهام الناس بس. فيه كمان{' '}
                    <b>{tasks.automationBacklog}</b> مهمة أوتوماتيك من أتمتة
                    متابعة العملاء الراكدين (Auto-timer) — دي تقرير بايبلاين مش
                    شغل حد، ومستبعدة من القائمة والتنبيهات.
                  </p>

                  <div className="db-grid-2">
                    <div>
                      <div className="db-section-title">التوزيع على الفريق</div>
                      <p className="db-why">
                        مين شايل إيه — النسبة من إجمالي المهام المفتوحة.
                        {tasks.assigneeWindowCapped ? ' (محسوبة على أول ١٠٠٠ مهمة)' : ''}
                      </p>
                      {tasks.byAssignee.length === 0 ? (
                        <div className="db-empty">مفيش مهام مفتوحة دلوقتي.</div>
                      ) : (
                        <table className="db-table">
                          <thead>
                            <tr>
                              <th>الموظف</th>
                              <th>مفتوحة</th>
                              <th>متأخرة</th>
                              <th>خلصت ٧ أيام</th>
                              <th>النسبة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tasks.byAssignee.map((row) => (
                              <tr key={row.id}>
                                <td>{row.name}</td>
                                <td className="db-num">{row.open}</td>
                                <td className="db-num" style={{ color: row.overdue > 0 ? 'var(--iq-danger)' : undefined }}>
                                  {row.overdue}
                                </td>
                                <td className="db-num">{row.doneThisWeek}</td>
                                <td>
                                  <span className="db-mini-track">
                                    <span className="db-mini-fill" style={{ width: `${Math.min(100, row.pct)}%` }} />
                                  </span>
                                  <span className="db-bar-num"> {row.pct}%</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>

                    <div>
                      <div className="db-section-title">حالة المهام</div>
                      <p className="db-why">كل حالة كنسبة من (المفتوح + اللي خلص في ٧ أيام).</p>
                      <div className="db-bars">
                        {tasks.byStatus.map((bucket) => (
                          <div className="db-bar-row" key={bucket.key}>
                            <div className="db-bar-head">
                              <span>{bucket.labelAr}</span>
                              <span className="db-bar-num">
                                {bucket.count} · {bucket.pct}%
                              </span>
                            </div>
                            <div className="db-bar-track">
                              <div
                                className={`db-bar-fill ${bucket.key === 'overdue' ? 'is-bad' : bucket.key === 'done7d' ? 'is-ok' : ''}`}
                                style={{ width: `${Math.min(100, bucket.pct)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>

        {/* ── 2. REQUESTS + 3. LEADS ─────────────────────────────────────── */}
        <section className="db-grid-2-equal">
          <div className="iq-panel">
            <div className="iq-panel-inner">
              <div className="iq-panel-hd">
                <span className="iq-panel-ic">📝</span>
                <span className="iq-panel-title">طلبات العملاء</span>
                <span className="db-rank">٢</span>
                <span className="iq-panel-meta">{requests.available ? `${requests.total} طلب` : 'غير متاح'}</span>
              </div>
              <div className="iq-panel-bd">
                {!requests.available ? (
                  <div className="db-empty">جدول الطلبات غير متاح.</div>
                ) : requests.total === 0 ? (
                  <div className="db-empty">مفيش طلبات مسجّلة.</div>
                ) : (
                  <>
                    <div className="db-bars">
                      {requests.byStatus.map((bucket) => (
                        <div className="db-bar-row" key={bucket.key}>
                          <div className="db-bar-head">
                            <span>{bucket.labelAr}</span>
                            <span className="db-bar-num">
                              {bucket.count} · {bucket.pct}%
                            </span>
                          </div>
                          <div className="db-bar-track">
                            <div className="db-bar-fill" style={{ width: `${Math.min(100, bucket.pct)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="db-why">آخر ٧ أيام: {requests.newLast7d} طلب جديد.</p>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="iq-panel">
            <div className="iq-panel-inner">
              <div className="iq-panel-hd">
                <span className="iq-panel-ic">👥</span>
                <span className="iq-panel-title">العملاء المحتملون</span>
                <span className="db-rank">٣</span>
                <span className="iq-panel-meta">{leads.available ? `${leads.active} نشط` : 'غير متاح'}</span>
              </div>
              <div className="iq-panel-bd">
                {!leads.available ? (
                  <div className="db-empty">جدول العملاء غير متاح.</div>
                ) : (
                  <>
                    <div className="db-bars">
                      <div className="db-bar-row">
                        <div className="db-bar-head">
                          <span>ساخن (سكور ٨٠+)</span>
                          <span className="db-bar-num">
                            {leads.hot} · {leads.hotPct}%
                          </span>
                        </div>
                        <div className="db-bar-track">
                          <div className="db-bar-fill is-bad" style={{ width: `${Math.min(100, leads.hotPct)}%` }} />
                        </div>
                      </div>
                      <div className="db-bar-row">
                        <div className="db-bar-head">
                          <span>دخل آخر ٧ أيام</span>
                          <span className="db-bar-num">
                            {leads.newLast7d} · {leads.newPct}%
                          </span>
                        </div>
                        <div className="db-bar-track">
                          <div className="db-bar-fill is-ok" style={{ width: `${Math.min(100, leads.newPct)}%` }} />
                        </div>
                      </div>
                      <div className="db-bar-row">
                        <div className="db-bar-head">
                          <span>نشط (مش مؤرشف ولا مقفول)</span>
                          <span className="db-bar-num">{leads.active} · 100%</span>
                        </div>
                        <div className="db-bar-track">
                          <div className="db-bar-fill" style={{ width: '100%' }} />
                        </div>
                      </div>
                    </div>
                    <p className="db-why">النسب من إجمالي العملاء النشطين.</p>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── 4. VIEWINGS + 5. INVENTORY ─────────────────────────────────── */}
        <section className="db-grid-2-equal">
          <div className="iq-panel">
            <div className="iq-panel-inner">
              <div className="iq-panel-hd">
                <span className="iq-panel-ic">📅</span>
                <span className="iq-panel-title">المعاينات</span>
                <span className="db-rank">٤</span>
              </div>
              <div className="iq-panel-bd">
                {!viewings.available ? (
                  <div className="db-empty">جدول المعاينات غير متاح.</div>
                ) : (
                  <div className="db-kpis" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                    <div className="db-kpi">
                      <div className="db-kpi-label">قادمة ٧ أيام</div>
                      <div className="db-kpi-value">{viewings.upcoming7d}</div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">مستنية موافقة</div>
                      <div className="db-kpi-value">{viewings.pendingApproval}</div>
                    </div>
                    <div className="db-kpi">
                      <div className="db-kpi-label">اتعملت ٣٠ يوم</div>
                      <div className="db-kpi-value">{viewings.completed30d}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="iq-panel">
            <div className="iq-panel-inner">
              <div className="iq-panel-hd">
                <span className="iq-panel-ic">🏢</span>
                <span className="iq-panel-title">المخزون</span>
                <span className="db-rank">٥</span>
                <span className="iq-panel-meta">{inventory.available ? `${inventory.total} وحدة` : 'غير متاح'}</span>
              </div>
              <div className="iq-panel-bd">
                {!inventory.available ? (
                  <div className="db-empty">جدول الوحدات غير متاح.</div>
                ) : (
                  <div className="db-bars">
                    <div className="db-bar-row">
                      <div className="db-bar-head">
                        <span>قابل للنشر</span>
                        <span className="db-bar-num">
                          {inventory.publishable} · {inventory.publishablePct}%
                        </span>
                      </div>
                      <div className="db-bar-track">
                        <div className="db-bar-fill is-ok" style={{ width: `${Math.min(100, inventory.publishablePct)}%` }} />
                      </div>
                    </div>
                    <div className="db-bar-row">
                      <div className="db-bar-head">
                        <span>محتاج تحديث</span>
                        <span className="db-bar-num">
                          {inventory.stale} · {inventory.stalePct}%
                        </span>
                      </div>
                      <div className="db-bar-track">
                        <div className="db-bar-fill is-bad" style={{ width: `${Math.min(100, inventory.stalePct)}%` }} />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── what the data cannot support yet ───────────────────────────── */}
        <section className="iq-panel">
          <div className="iq-panel-inner">
            <div className="iq-panel-hd">
              <span className="iq-panel-ic">ℹ️</span>
              <span className="iq-panel-title">مش موجود في الداتا (ومش مخترعينه)</span>
            </div>
            <div className="iq-panel-bd">
              <ul className="db-missing">
                {stats.missing.map((item) => (
                  <li key={item}>· {item}</li>
                ))}
              </ul>
              <div className="db-foot">generated {stats.generatedAt}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
