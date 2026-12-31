import React from 'react';
import type { TaskBoardData, TaskView } from '@/lib/server/task-board';
import type { Lang } from '../dashboard/Board';

/**
 * TaskBoard — the task board, inside the agents and bots office.
 *
 * It is not a separate page any more. He said the tasks live in the office, and
 * the board on /admin/dashboard opens the office through its one door, so this
 * is where a person lands when they click it.
 *
 * THREE VIEWS, ONE PAGE
 * The tabs are the same board filtered by owner and lane, not three different
 * pages: owner (his work, plus anything a claim has stopped), manager (the work
 * their people are carrying, with names), employee (only theirs). The levels
 * are not enforced yet — every row already carries an owner and a lane, so
 * applying them later is a permission check on this same query.
 *
 * ORDER ON SCREEN, WHICH IS THE POINT
 * Late first, then waiting, then open. Someone who reads the first three rows
 * has done the right thing; the rest can wait for a scroll.
 */

const DAY = (iso: string | null, lang: Lang) => {
  if (!iso) return lang === 'ar' ? 'بدون موعد' : 'no date';
  return iso.slice(0, 10);
};

const VIEWS: { key: TaskView; en: string; ar: string }[] = [
  { key: 'owner', en: 'Mine & waiting on me', ar: 'شغلي واللي مستني قراري' },
  { key: 'manager', en: 'The team', ar: 'الفريق' },
  { key: 'employee', en: 'Only mine', ar: 'شغلي أنا بس' },
];

export default function TaskBoard({ data, lang }: { data: TaskBoardData; lang: Lang }) {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);

  // An empty lane must not take a third of the screen to say "0". It collapses
  // to one line and its width goes to the lanes that have rows.
  const populated = data.lanes.filter((lane) => lane.rows.length > 0);
  const emptyLanes = data.lanes.filter((lane) => lane.rows.length === 0);

  // The most useful sentence on the page, when the numbers say it: if almost
  // every open task is his, this is his list and not a team board.
  const mine = data.viewerId
    ? data.lanes.reduce((sum, lane) => sum + lane.rows.filter((row) => row.assigneeId === data.viewerId).length, 0)
    : 0;
  // Against the whole board, not against the view: "36 of 36" would be true and
  // useless, and the useful sentence is that the board is one person's list.
  const boardTotal = data.boardTotal || data.counts.total;
  const ownShare = boardTotal > 0 ? mine / boardTotal : 0;
  const finding =
    data.view === 'owner' && boardTotal > 0 && ownShare >= 0.8
      ? t(
          `${mine} of ${boardTotal} open tasks are yours, so this is your list rather than the team's.`,
          `${mine} من ${boardTotal} مهمة مفتوحة بتاعتك، يعني دي ليستتك مش ليستة الفريق.`,
        )
      : null;

  const laneTitle: Record<string, { en: string; ar: string }> = {
    late: { en: 'LATE', ar: 'متأخرة' },
    waiting: { en: 'WAITING ON SOMEONE', ar: 'مستنية حد' },
    open: { en: 'OPEN', ar: 'مفتوحة' },
  };
  const laneEmpty: Record<string, { en: string; ar: string }> = {
    late: { en: 'Nothing is late. That is the whole answer.', ar: 'مفيش حاجة متأخرة. ده الجواب كله.' },
    waiting: { en: 'Nothing is waiting on anyone.', ar: 'مفيش حاجة مستنية حد.' },
    open: { en: 'Nothing else is open.', ar: 'مفيش حاجة تانية مفتوحة.' },
  };

  return (
    <section className="iq-panel tb-panel">
      <div className="iq-panel-inner">
        <div className="tb-head">
          <div>
            <span className="tb-label">{t('TASKS · WHAT TO DO TODAY', 'المهام · اللي بيتعمل النهاردة')}</span>
            <div className="tb-verdict">
              <b dir="ltr">{data.owedToday}</b>
              <span>
                {t(
                  data.owedToday === 1 ? 'task needs you today' : 'tasks need you today',
                  'مهمة مستنياك النهاردة',
                )}
              </span>
            </div>
            {finding ? <p className="tb-finding">{finding}</p> : null}
          </div>
          <nav className="tb-views" aria-label={t('Task views', 'عرض المهام')}>
            {VIEWS.map((view) => (
              <a
                key={view.key}
                href={`/admin/office?view=${view.key}`}
                className={`tb-view ${data.view === view.key ? 'is-active' : ''}`}
                aria-current={data.view === view.key ? 'page' : undefined}
              >
                {lang === 'ar' ? view.ar : view.en}
              </a>
            ))}
          </nav>
        </div>

        {!data.available ? (
          <p className="tb-note">{data.note ?? t('The task store could not be read.', 'مخزن المهام ماتقريش.')}</p>
        ) : data.counts.total === 0 ? (
          <p className="tb-note">
            {t(
              'Nothing is open in this view. If that is wrong, the filter is wrong, not the work.',
              'مفيش حاجة مفتوحة في العرض ده. لو ده غلط، الفلتر هو الغلط مش الشغل.',
            )}
          </p>
        ) : (
          <div className={`tb-lanes tb-lanes-${populated.length || 1}`}>
            {populated.map((lane) => (
              <div className={`tb-lane tb-lane-${lane.key}`} key={lane.key}>
                <div className="tb-lane-hd">
                  <span>{lang === 'ar' ? laneTitle[lane.key].ar : laneTitle[lane.key].en}</span>
                  <b dir="ltr">{lane.rows.length}</b>
                </div>
                {(
                  <ul className="tb-rows">
                    {lane.rows.slice(0, lane.key === 'late' ? 8 : 5).map((row) => (
                      <li key={row.id} className="tb-row">
                        <span className="tb-row-title">{row.title}</span>
                        <span className="tb-row-meta">
                          <em>{row.assigneeName}</em>
                          <span dir="ltr">
                            {row.daysLate !== null && row.daysLate > 0
                              ? t(`${row.daysLate}d late`, `متأخرة ${row.daysLate} يوم`)
                              : DAY(row.dueAt, lang)}
                          </span>
                          {row.claimedBy ? (
                            <span className="tb-claim" dir="ltr">
                              {t('claimed by', 'مأخوذة بواسطة')} {row.claimedBy}
                            </span>
                          ) : null}
                          {row.lastReport ? (
                            <span className={`tb-report ${row.lastReportDone ? 'is-done' : 'is-open'}`}>
                              {row.lastReport.slice(0, 90)}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                    {lane.rows.length > (lane.key === 'late' ? 8 : 5) ? (
                      <li className="tb-more">
                        {t(`+${lane.rows.length - (lane.key === 'late' ? 8 : 5)} more in this lane`, `+${lane.rows.length - (lane.key === 'late' ? 8 : 5)} كمان في نفس الحالة`)}
                      </li>
                    ) : null}
                  </ul>
                )}
              </div>
            ))}
            {emptyLanes.length > 0 ? (
              <div className="tb-empty-lanes">
                {emptyLanes.map((lane) => (
                  <p className="tb-empty-line" key={lane.key}>
                    <b>{lang === 'ar' ? laneTitle[lane.key].ar : laneTitle[lane.key].en}</b>
                    <span>{lang === 'ar' ? laneEmpty[lane.key].ar : laneEmpty[lane.key].en}</span>
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
