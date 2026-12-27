/**
 * focus-screen.ts — "what is actually waiting on him right now", in one shape.
 *
 * The screen is not a second task list: it is a filter over the same board the
 * office page renders (lib/server/task-board.ts, reading public.followups), so a
 * task closed anywhere disappears here on its own and nothing has to be kept in
 * step by hand.
 *
 * WHAT EARNS A PLACE ON THE SCREEN
 *   Late first (most late at the top), then what is due soonest, then what is
 *   waiting on a decision. Six rows. The rest of the board is one tap away and
 *   deliberately not on screen: the whole reason he asked for this is that a wall
 *   of 115 rows is the thing that stops working for him.
 */

import { loadTaskBoard, type BoardRow } from './task-board';

export const FOCUS_LIMIT = 6;

export interface FocusItem {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  daysLate: number | null;
  priority: string | null;
  assigneeName: string;
  /** True when the ball is in his court rather than a machine's. */
  onMe: boolean;
  lastReport: string | null;
}

export interface FocusData {
  generatedAt: string;
  viewerName: string;
  items: FocusItem[];
  counts: { late: number; waiting: number; open: number; total: number };
  boardTotal: number;
  /** Present when the board could not be read; the screen says so instead of pretending to be empty. */
  note: string | null;
}

function toItem(row: BoardRow, viewerId: string | null): FocusItem {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    dueAt: row.dueAt,
    daysLate: row.daysLate,
    priority: row.priority,
    assigneeName: row.assigneeName,
    onMe: !row.assigneeId || (viewerId !== null && row.assigneeId === viewerId),
    lastReport: row.lastReport,
  };
}

/**
 * Order matters more than anything else on this screen, so it is written once,
 * here, and both the server render and the client refresh use it.
 */
export function pickFocusRows(board: Awaited<ReturnType<typeof loadTaskBoard>>, viewerId: string | null): FocusItem[] {
  const late = board.lanes.find((lane) => lane.key === 'late')?.rows ?? [];
  const waiting = board.lanes.find((lane) => lane.key === 'waiting')?.rows ?? [];
  const open = board.lanes.find((lane) => lane.key === 'open')?.rows ?? [];

  const dueSoon = [...open].sort((a, b) => {
    const aDue = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
    const bDue = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
    return aDue - bDue;
  });

  const seen = new Set<string>();
  const ordered: BoardRow[] = [];
  for (const row of [...late, ...dueSoon, ...waiting]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    ordered.push(row);
    if (ordered.length >= FOCUS_LIMIT) break;
  }
  return ordered.map((row) => toItem(row, viewerId));
}

export async function loadFocusItems(options: {
  viewerId: string | null;
  viewerName: string;
  now?: Date;
}): Promise<FocusData> {
  const board = await loadTaskBoard({ view: 'owner', viewerId: options.viewerId, now: options.now });
  return {
    generatedAt: new Date().toISOString(),
    viewerName: options.viewerName,
    items: pickFocusRows(board, options.viewerId),
    counts: board.counts,
    boardTotal: board.boardTotal,
    note: board.available ? null : (board.note ?? 'The task board could not be read.'),
  };
}
