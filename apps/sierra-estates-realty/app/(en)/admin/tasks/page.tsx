import type { Metadata } from 'next';
import TasksShell from './TasksShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'المهام · Sierra Estates Admin',
  description: 'مهام كل فرد في الفريق بمواعيدها وتنبيهاتها، مع تسجيل سريع من رسالة.',
};

/**
 * /admin/tasks — the staff task board.
 *
 * Auth is enforced by app/admin/layout.tsx (server-gated session cookie) and
 * every data route re-checks the caller (lib/tasks/task-access): managers see
 * the whole team, everyone else sees their own tasks.
 */
export default function TasksPage() {
  return <TasksShell />;
}
