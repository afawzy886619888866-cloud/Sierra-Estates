/**
 * The shapes the focus screen exchanges between server and client.
 *
 * They live in their own module because the client component needs them and
 * lib/server/focus-screen.ts must never be pulled into a browser bundle: that
 * module reads the database. Types only, no runtime import.
 */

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
