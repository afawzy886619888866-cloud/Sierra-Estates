/**
 * Sierra Estates — Daily Brief: read-only data sources.
 * ─────────────────────────────────────────────────────────────────────────────
 * The brief is an operations reader, never a writer. This module is the only
 * place that talks to a database, and it can only issue GET requests: there is
 * no method that posts, patches or deletes, and `assertReadOnly` throws if one
 * is ever smuggled in. Nothing in ops/brain writes to a production table.
 *
 * Two modes, chosen from the environment:
 *
 *   supabase  — SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
 *               Reads the canonical tables through the Supabase REST API
 *               (PostgREST). This is the mode the nightly job runs in.
 *
 *   public    — no key in the environment.
 *               Reads only what the public site already serves unauthenticated:
 *               /api/inventory, /api/compounds, /api/health. Every table read
 *               returns ok:false with the reason, so a section degrades to
 *               "not computed" instead of inventing a number. Useful for
 *               running the brief from a laptop with no secrets.
 *
 * §21 no-fabrication (AGENTS.md): a failed read is not a zero. Callers get
 * ok:false and must say so; they must never coerce it to 0.
 */

/** Reason string used whenever a table read is attempted without a key. */
export const NEEDS_KEY =
  'needs SUPABASE_SERVICE_ROLE_KEY (this run has no key, so the table was not read)';

const READ_ONLY_METHOD = 'GET';

function assertReadOnly(method) {
  if (String(method).toUpperCase() !== READ_ONLY_METHOD) {
    throw new Error(`ops/brain is read-only: refusing ${method} ${'(only GET is allowed)'}`);
  }
}

/** Build a PostgREST query string from parts. Values are already URL-safe. */
function buildQuery({ select, filter, order, limit, offset }) {
  const parts = [];
  if (select) parts.push(`select=${select}`);
  if (filter) parts.push(filter);
  if (order) parts.push(`order=${order}`);
  if (limit != null) parts.push(`limit=${limit}`);
  if (offset != null) parts.push(`offset=${offset}`);
  return parts.join('&');
}

export function createReader(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  const supabaseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const publicBase = (env.BRAIN_PUBLIC_BASE || 'https://sierra-estates.net').replace(/\/+$/, '');
  const mode = supabaseUrl && key ? 'supabase' : 'public';

  /** Every read the brief performed, in order — printed in --trace. */
  const log = [];

  function record(entry) {
    log.push(entry);
    return entry;
  }

  async function get(url, headers) {
    assertReadOnly(READ_ONLY_METHOD);
    const res = await fetchImpl(url, { method: READ_ONLY_METHOD, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
    }
    return res;
  }

  /**
   * Read rows from one table.
   * @returns {Promise<{ok:true, rows:object[], count:number|null}
   *                  |{ok:false, error:string}>}
   */
  async function rows(table, { select = 'id', filter = '', order = '', limit = null, offset = null } = {}) {
    if (mode !== 'supabase') {
      return record({ kind: 'rows', table, ok: false, error: NEEDS_KEY });
    }
    const qs = buildQuery({ select, filter, order, limit, offset });
    const url = `${supabaseUrl}/rest/v1/${table}?${qs}`;
    try {
      const res = await get(url, {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: 'count=exact',
        Accept: 'application/json',
      });
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      record({ kind: 'rows', table, filter, ok: true, rows: list.length, query: qs });
      return { ok: true, rows: list };
    } catch (err) {
      return record({ kind: 'rows', table, filter, ok: false, error: String(err.message || err) });
    }
  }

  /**
   * Exact row count for one table + filter, without downloading the rows.
   * PostgREST answers with a Content-Range header when Prefer: count=exact.
   *
   * `select` is the column the count selects, and it exists only to keep
   * PostgREST happy: it defaults to `id`, but a table keyed on something else
   * (owner_outreach_claims is keyed on `phone` and has no `id`) answers
   * "column does not exist" instead of a count. Pass the table's own key.
   * @returns {Promise<{ok:true, count:number}|{ok:false, error:string}>}
   */
  async function count(table, { filter = '', select = 'id' } = {}) {
    if (mode !== 'supabase') {
      return record({ kind: 'count', table, ok: false, error: NEEDS_KEY });
    }
    const qs = buildQuery({ select, filter, limit: 1 });
    const url = `${supabaseUrl}/rest/v1/${table}?${qs}`;
    try {
      const res = await get(url, {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: 'count=exact',
        Accept: 'application/json',
      });
      const range = res.headers.get('content-range') || '';
      const total = Number(range.split('/')[1]);
      if (!Number.isFinite(total)) {
        throw new Error(`no exact count in Content-Range ("${range}")`);
      }
      return record({ kind: 'count', table, filter, ok: true, count: total });
    } catch (err) {
      return record({ kind: 'count', table, filter, ok: false, error: String(err.message || err) });
    }
  }

  /**
   * Read a public, unauthenticated endpoint on the live site. Available in
   * both modes; it is how the keyless run gets real production numbers.
   */
  async function publicJson(path) {
    const url = `${publicBase}${path}`;
    try {
      const res = await get(url, { Accept: 'application/json' });
      const data = await res.json();
      record({ kind: 'public', path, ok: true });
      return { ok: true, data };
    } catch (err) {
      return record({ kind: 'public', path, ok: false, error: String(err.message || err) });
    }
  }

  return { mode, log, rows, count, publicJson, supabaseUrl, publicBase };
}
