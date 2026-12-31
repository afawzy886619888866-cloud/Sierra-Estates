import type { Metadata } from 'next';
import QueueBoard from './QueueBoard';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'الطابور · Sierra Estates Admin',
  description: 'طابور شغل واحد: اللي بيتشتغل دلوقتي، اللي خلص، واللي مستني — ومعاه السبب مكتوب.',
};

/**
 * /admin/queue — the one work queue.
 *
 * He asked at 02:30 on 22 December why three running bots still left 58 tasks
 * undone. The answer was that nothing walked the list. This screen is the part
 * of the fix he can look at: what is being worked on now, what finished, and
 * what is waiting on him — with the reason written on every row, so nothing is
 * sitting in silence.
 *
 * Auth is enforced by app/(en)/admin/layout.tsx (server-gated session cookie) and
 * /api/admin/queue re-checks the caller.
 */
export default function QueuePage() {
  // Content only: the shell in app/(en)/admin/layout.tsx owns the rail, the header
  // and the padding. This page used to be its own page with its own header.
  return (
    <div className="iq-content">
      <QueueBoard />
    </div>
  );
}
