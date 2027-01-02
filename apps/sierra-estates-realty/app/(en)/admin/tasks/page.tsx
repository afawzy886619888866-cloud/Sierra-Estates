import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'المهام · Sierra Estates Admin',
  description: 'بورد المهام، جوه مكتب الوكلاء والبوتات.',
};

/**
 * /admin/tasks — moved into the office.
 *
 * He said the tasks live in the agents and bots office and are reached from the
 * board through its one door (2026-12-24, 01:43). Keeping a second route would
 * mean two task boards drifting apart, which is the thing the whole queue work
 * exists to prevent. So this route redirects: the page, the loader and the
 * three views all live at /admin/office.
 *
 * The redirect carries no view: the office resolves it from the caller's role
 * (owner, manager, employee), so an employee who follows an old link still lands
 * on their own list rather than on everything.
 */
export default function TasksPage() {
  redirect('/admin/office');
}
