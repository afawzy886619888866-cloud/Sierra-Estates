import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { brain } from '@/lib/brain';
import './brain.css';

export const metadata: Metadata = {
  title: 'البرين · Sierra Estates Admin',
  description:
    'BRAIN.md كما هو في الإصدار اللي شغّال: الموجود، والشغّال، والمكسور، ومين بيملك إيه، والقواعد. متولّد من النظام نفسه.',
};

/**
 * /admin/brain — the Brain, readable without GitHub.
 *
 * Owner order 2026-12-20 (Telegram anchor 196813816): "ليه محدش بيقرا من
 * البرين؟ محتاج يتفعل أكتر من كده". The document already existed and was
 * already generated; what was missing was a door to it. This page is that
 * door: the same BRAIN.md the build shipped, parsed by lib/brain at build
 * time, so it cannot show a second copy that has drifted.
 *
 * Read-only by construction: no fetch, no database client, no form. The only
 * thing it can do is render the document.
 */

function inline(text: string): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <span key={index}>{part}</span>;
  });
}

const isRuleRow = (cells: string[]) => cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));

function Blocks({ body }: { body: string }) {
  const lines = body.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.startsWith('```')) {
      const buffer: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        buffer.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(
        <pre key={key} className="brn-code">
          {buffer.join('\n')}
        </pre>,
      );
      key += 1;
      continue;
    }

    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        rows.push(
          lines[i]
            .split('|')
            .slice(1, -1)
            .map((cell) => cell.trim()),
        );
        i += 1;
      }
      const header = rows[0] ?? [];
      const rest = rows.slice(1).filter((cells) => !isRuleRow(cells));
      out.push(
        <div key={key} className="brn-table-wrap">
          <table className="brn-table">
            <thead>
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={cellIndex}>{inline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rest.map((cells, rowIndex) => (
                <tr key={rowIndex}>
                  {cells.map((cell, cellIndex) => (
                    <td key={cellIndex}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      key += 1;
      continue;
    }

    if (/^###\s+/.test(line)) {
      out.push(<h4 key={key}>{inline(line.replace(/^###\s+/, ''))}</h4>);
      key += 1;
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ''));
        i += 1;
      }
      out.push(
        <ul key={key}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{inline(item)}</li>
          ))}
        </ul>,
      );
      key += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('|') &&
      !lines[i].startsWith('```') &&
      !/^[-*]\s+/.test(lines[i]) &&
      !/^###\s+/.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i += 1;
    }
    out.push(<p key={key}>{inline(paragraph.join(' '))}</p>);
    key += 1;
  }

  return <>{out}</>;
}

const shortSha = (sha: string | null) => (sha ? sha.slice(0, 8) : 'غير متاح');

export default function BrainPage() {
  const sections = brain.sections;
  const unreadable = sections.filter((section) => section.unreadable);
  const measured = sections.filter((section) => section.measured).length;

  return (
    <main className="brn" dir="rtl">
      <header className="brn-hero">
        <p className="brn-kicker">Sierra Estates · الأدمن</p>
        <h1>البرين</h1>
        <p className="brn-lead">
          الخريطة اللي أي حد بيشتغل على النظام بيفتحها قبل ما يلمس حاجة: الموجود، والشغّال، والمكسور، ومين
          بيملك إيه، والقواعد. متولّد من النظام نفسه — مفيش رقم مكتوب بإيد.
        </p>
        <ul className="brn-stats">
          <li>
            <b>{sections.length}</b> قسم
          </li>
          <li>
            <b>{measured}</b> بأرقام مقيسة
          </li>
          <li>
            <b>{brain.sourcesRead ?? 0}</b> من {brain.sourcesTotal ?? 0} مصدر مقروء
          </li>
          <li className={unreadable.length ? 'brn-stat-bad' : undefined}>
            <b>{unreadable.length}</b> قسم مش مقروء
          </li>
        </ul>
        <p className="brn-meta">
          آخر بناء: <code>{brain.rebuiltAt ?? 'غير متاح'}</code> · الكوميت:{' '}
          <code>{shortSha(brain.commit)}</code>
          {brain.commitSubject ? <span className="brn-meta-subject"> — {brain.commitSubject}</span> : null}
        </p>
      </header>

      <nav className="brn-index" aria-label="فهرس البرين">
        {sections.map((section, index) => (
          <a key={section.title} href={`#brn-section-${index}`}>
            {section.title}
          </a>
        ))}
      </nav>

      <div className="brn-sections">
        {sections.map((section, index) => (
          <section key={section.title} id={`brn-section-${index}`} className="brn-section">
            <header className="brn-section-head">
              <h2>{section.title}</h2>
              <div className="brn-badges">
                {section.measured ? <span className="brn-badge brn-badge-measured">أرقام مقيسة</span> : null}
                {section.unreadable ? <span className="brn-badge brn-badge-bad">مصدر مش مقروء</span> : null}
              </div>
            </header>
            {section.source ? <p className="brn-source">المصدر: {section.source}</p> : null}
            {section.unreadable && section.unreadableReason ? (
              <p className="brn-warning">{section.unreadableReason}</p>
            ) : null}
            {section.summaries.map((summary) => (
              <p key={summary} className="brn-summary">
                {summary}
              </p>
            ))}
            <div className="brn-body" dir="ltr">
              <Blocks body={section.body} />
            </div>
          </section>
        ))}
      </div>

      <footer className="brn-foot">
        <p>
          الملف ده متولّد: <code>scripts/brain/build.mjs</code> بيبنيه و<code>.github/workflows/brain.yml</code>{' '}
          بيحفظه. عشان تغيّره، ضيف سطر في <code>brain/decisions.jsonl</code> — متعدّلش الملف بإيدك.
        </p>
        <p>
          أي وكيل بيشتغل على الريبو لازم يقراه قبل ما يبدأ: <code>node agents/read-brain.mjs --agent &lt;id&gt;</code>{' '}
          بيسجّل القراءة، والـrunner بيرفض يشتغل من غيرها. الفهرس الكامل للصفحات في{' '}
          <Link href="/admin/system-map">خريطة النظام</Link>.
        </p>
      </footer>
    </main>
  );
}
