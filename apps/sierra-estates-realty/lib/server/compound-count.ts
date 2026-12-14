import { countRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

/**
 * Exact number of compounds in the table, or null when the read fails.
 *
 * Counting in the database rather than reading rows: PostgREST caps a list
 * response, and a capped count is how a "total" ends up frozen at 1,000.
 */
export async function countCompounds(): Promise<number | null> {
  try {
    const total = await countRecords('compounds');
    return total > 0 ? total : null;
  } catch (err) {
    logger.warn('[compounds] count failed, falling back to the local list:', err);
    return null;
  }
}
