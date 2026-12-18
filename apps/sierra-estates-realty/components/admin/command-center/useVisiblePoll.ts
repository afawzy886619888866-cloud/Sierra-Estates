/**
 * One polling rule for the whole console.
 *
 * Six independent timers used to fire in the admin — 15, 20 and 30 seconds,
 * none of them coordinated and none of them aware of whether anybody was
 * looking. A tab left open in the background kept fetching: the leads screen
 * alone asked for 500 full lead rows three times a minute, which is about
 * 53 MB an hour per tab, and that is most of the unattributed egress.
 *
 * The rule here is deliberately small:
 *   1. Nothing is fetched while the tab is hidden, and the interval is stopped
 *      rather than left ticking.
 *   2. Coming back to the tab fetches once, immediately, so the screen is
 *      current the moment it is seen.
 *   3. No poller runs faster than `floorMs`. A poller that asks for less than
 *      that is asking more often than any of this data changes.
 *
 * `run` may be sync or async; a rejection is swallowed here because the callers
 * already surface their own errors and an unhandled rejection would stop the
 * interval for good.
 */
export function pollWhileVisible(
  run: () => void | Promise<void>,
  intervalMs: number,
  floorMs = 30_000,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const period = Math.max(intervalMs, floorMs);
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const result = run();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {});
      }
    } catch {
      /* the caller owns its own error state */
    }
  };

  const start = () => {
    if (timer !== null) return;
    timer = setInterval(tick, period);
  };

  const stop = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      tick();
      start();
    } else {
      stop();
    }
  };

  document.addEventListener('visibilitychange', onVisibility);
  if (document.visibilityState === 'visible') start();

  return () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** The default floor: nothing in the console changes faster than this. */
export const POLL_FLOOR_MS = 30_000;
