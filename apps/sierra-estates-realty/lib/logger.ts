export const logger = {
  info: (...args: unknown[]) => console.info('[Sierra]', ...args),
  warn: (...args: unknown[]) => console.warn('[Sierra]', ...args),
  error: (...args: unknown[]) => console.error('[Sierra]', ...args),
  debug: (...args: unknown[]) => console.debug('[Sierra]', ...args),
};
