import type { Metadata } from 'next';
import AdminThemeSync from '@/components/admin/AdminThemeSync';
import { MAP_GROUPS, SYSTEM_MAP, connections, type MapEntry, type MapWrite } from '@/lib/admin/system-map';
import './system-map.css';

export const metadata: Metadata = {
  title: 'خريطة النظام · Sierra Estates Admin',
  description:
    'كل صفحة في الأدمن: بتعدل فيها إيه، والتعديل بيروح فين. مكتوبة من الكود نفسه عشان محدش يشتغل في المكان الغلط.',
};

/**
 * /admin/system-map — the system map, in Arabic, for the people using the console.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 172426602): "this admin page has
 * 1, 2, 3; when we edit 1, 2, 3 we edit this; when we edit that we edit that
 * part." The content lives in lib/admin/system-map.ts and is written from the
 * page components and API routes; this file only renders it.
 *
 * Read-only by construction: no fetch, no database client, no form. It cannot
 * write anything, which is why it is safe to leave open to every staff role.
 */

const WRITE_LABEL: Record<MapWrite, string> = {
  read: 'قراءة فقط',
  write: 'بتكتب',
  mixed: 'قراءة وتعديل',
};

function NavBadge({ entry }: { entry: MapEntry }) {
  const where: string[] = [];
  if (entry.nav.includes('console')) where.push('القايمة الجانبية');
  if (entry.nav.includes('portal')) where.push('الكونسول');
  if (entry.nav.includes('url') || where.length === 0) where.push('بالرابط بس');
  return <span className="smap-badge smap-badge-nav">{where.join(' · ')}</span>;
}

function Entry({ entry }: { entry: MapEntry }) {
  return (
    <article className="smap-entry" id={entry.href.replace(/[^a-z0-9]+/gi, '-')}>
      <header className="smap-entry-head">
        <div>
          <h3>{entry.ar}</h3>
          <code className="smap-path">{entry.href}</code>
        </div>
        <div className="smap-badges">
          <span className={`smap-badge smap-write-${entry.write}`}>{WRITE_LABEL[entry.write]}</span>
          <NavBadge entry={entry} />
          {entry.status === 'legacy' && <span className="smap-badge smap-badge-legacy">قديمة</span>}
          {entry.status === 'duplicate' && <span className="smap-badge smap-badge-dup">مكرّرة</span>}
        </div>
      </header>

      <p className="smap-what">{entry.what}</p>

      <div className="smap-cols">
        <div>
          <h4>بتعدل فيها إيه</h4>
          {entry.edits.length > 0 ? (
            <ul>
              {entry.edits.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="smap-muted">مفيش تعديل. الشاشة بتقرا بس.</p>
          )}
        </div>
        <div>
          <h4>التعديل بيروح فين</h4>
          <ul className="smap-lands">
            {entry.lands.map((t) => (
              <li key={`${t.kind}-${t.label}`}>
                <span className={`smap-kind smap-kind-${t.kind}`}>
                  {t.kind === 'table' ? 'جدول' : t.kind === 'service' ? 'خدمة' : 'مفيش'}
                </span>
                <span className="smap-target">{t.label}</span>
                <span className="smap-note">{t.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {entry.warning && <p className="smap-warning">{entry.warning}</p>}
    </article>
  );
}

export default function SystemMapPage() {
  const links = connections();
  const counts = {
    pages: SYSTEM_MAP.length,
    write: SYSTEM_MAP.filter((e) => e.write === 'write').length,
    mixed: SYSTEM_MAP.filter((e) => e.write === 'mixed').length,
    read: SYSTEM_MAP.filter((e) => e.write === 'read').length,
  };

  return (
    <main className="smap" dir="rtl">
      {/* Mirrors the admin's stored theme and language onto <html>, so the map
          follows the same dark/light switch as the rest of the console. */}
      <AdminThemeSync />
      <header className="smap-hero">
        <p className="smap-kicker">Sierra Estates · الأدمن</p>
        <h1>خريطة النظام</h1>
        <p className="smap-lead">
          كل صفحة في الأدمن، وبتعدل فيها إيه، والتعديل بيروح فين. الغرض إن أي حد يشتغل يعرف هو بيكتب في أنهي
          حاجة قبل ما يلمسها.
        </p>
        <ul className="smap-stats">
          <li>
            <b>{counts.pages}</b> صفحة
          </li>
          <li>
            <b>{counts.write}</b> بتكتب
          </li>
          <li>
            <b>{counts.mixed}</b> قراءة وتعديل
          </li>
          <li>
            <b>{counts.read}</b> قراءة فقط
          </li>
        </ul>
        <p className="smap-source">
          الخريطة دي مكتوبة من الكود نفسه: كل صفحة اتقريت مع الـAPI بتاعها والجداول اللي بيقراها أو بيكتبها.
          آخر مراجعة ١٨ ديسمبر ٢٠٢٦. لو الصفحة اللي بتشتغل عليها مش موجودة هنا، يبقى ليها صفحة مالهاش وجود.
        </p>
      </header>

      <nav className="smap-index" aria-label="فهرس الخريطة">
        {MAP_GROUPS.map((g) => (
          <a key={g.id} href={`#group-${g.id}`}>
            {g.ar}
          </a>
        ))}
        <a href="#connections">اللي بيوصل ببعضه</a>
      </nav>

      {MAP_GROUPS.map((group) => {
        const entries = SYSTEM_MAP.filter((e) => e.group === group.id);
        return (
          <section key={group.id} id={`group-${group.id}`} className="smap-group">
            <div className="smap-group-head">
              <h2>{group.ar}</h2>
              <p>{group.note}</p>
            </div>
            <div className="smap-entries">
              {entries.map((entry) => (
                <Entry key={entry.href} entry={entry} />
              ))}
            </div>
          </section>
        );
      })}

      <section id="connections" className="smap-connections">
        <div className="smap-group-head">
          <h2>اللي بيوصل ببعضه</h2>
          <p>
            نفس الجدول أو الخدمة لما بتيجي من أكتر من صفحة، معناها إن التعديل من أي واحدة فيهم بيبان في
            التانية. الأرقام دي متجمّعة من الخريطة نفسها.
          </p>
        </div>
        <div className="smap-table-wrap">
          <table className="smap-table">
            <thead>
              <tr>
                <th scope="col">الجدول أو الخدمة</th>
                <th scope="col">الصفحات اللي بتلمسه</th>
              </tr>
            </thead>
            <tbody>
              {links.map((row) => (
                <tr key={row.label}>
                  <td>
                    <span className={`smap-kind smap-kind-${row.kind}`}>
                      {row.kind === 'table' ? 'جدول' : 'خدمة'}
                    </span>
                    <span className="smap-target">{row.label}</span>
                  </td>
                  <td>
                    <span className="smap-shared">
                      {row.pages.map((p) => p.ar).join(' · ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="smap-foot">
        <p>
          الخريطة دي جزء من الكود: لو غيّرت صفحة أو غيّرت الجدول اللي بتكتب فيه، عدّل{' '}
          <code>lib/admin/system-map.ts</code> في نفس الكوميت. خريطة بتقدم أسوأ من مفيش خريطة، لأن الناس بتثق
          فيها.
        </p>
      </footer>
    </main>
  );
}
