/**
 * Sierra Estates, owner fleet: the one read-only API client.
 *
 * Every owner reads production through this module and nothing else. It is
 * built so that the roster is the permission, not the code:
 *
 *   - the endpoints an owner may call come from its `api_access` block in
 *     .github/agents/roster.yml; a path that is not listed is refused here,
 *     before any request leaves the machine;
 *   - only GET is issued. There is no method that posts, patches, puts or
 *     deletes, and `assertReadOnly` throws if a caller tries;
 *   - the credential is read from the environment at call time and never
 *     logged, printed or written. A missing credential returns
 *     `{ ok: false, error: NEEDS_KEY(...) }` so the caller prints "NOT
 *     COMPUTED" instead of a number.
 *
 * Auth classes, all of which already exist in the app (see the roster):
 *
 *   public      no credential. The site's own unauthenticated read endpoints.
 *   internal    X-SBR-SECRET-KEY, checked by proxy.ts for /api/internal/*.
 *   admin       the sierra_sess session cookie minted by POST /api/admin/auth.
 *   cron        Authorization: Bearer <CRON_SECRET>, checked by verifyCronRequest.
 *   postgrest   Supabase REST: apikey + Bearer <SUPABASE_SERVICE_ROLE_KEY>.
 */

/** Reason string used whenever a read is attempted without its credential. */
export function NEEDS_KEY(envName) {
  return `needs ${envName} (this run has no ${envName}, so the read did not happen)`;
}

const READ_ONLY_METHOD = 'GET';

function assertReadOnly(method) {
  if (String(method).toUpperCase() !== READ_ONLY_METHOD) {
    throw new Error(`ops/owners is read-only: refusing ${method} (only GET is allowed)`);
  }
}

/** Redact anything that looks like a credential out of a value we might print. */
export function redact(value) {
  if (value == null) return value;
  const text = String(value);
  if (text.length <= 8) return '***';
  return `${text.slice(0, 2)}***${text.slice(-2)}`;
}

/**
 * @param {object} owner  one entry from loadRoster().owners
 * @param {object} env    process.env or a test double
 * @param {{fetchImpl?: Function, baseUrl?: string}} [options]
 */
export function createOwnerClient(owner, env = process.env, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || env.SIERRA_BASE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
  const supabaseUrl = (env[owner.urlEnv] || env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseKey = (owner.keyEnv ? env[owner.keyEnv] : '') || '';

  const allowed = new Map();
  for (const endpoint of owner.endpoints) {
    allowed.set(`${endpoint.method} ${endpoint.path}`, endpoint);
  }

  /** Every read this run performed, in order. Printed by --trace. */
  const trace = [];

  function record(entry) {
    trace.push(entry);
    return entry;
  }

  function credentialFor(auth) {
    switch (auth) {
      case 'public':
        return { ok: true, headers: {} };
      case 'internal': {
        const key = (env.SBR_SECRET_KEY || '').trim();
        return key
          ? { ok: true, headers: { 'X-SBR-SECRET-KEY': key } }
          : { ok: false, error: NEEDS_KEY('SBR_SECRET_KEY') };
      }
      case 'cron': {
        const key = (env.CRON_SECRET || '').trim();
        return key
          ? { ok: true, headers: { Authorization: `Bearer ${key}` } }
          : { ok: false, error: NEEDS_KEY('CRON_SECRET') };
      }
      case 'admin': {
        const session = (env.SIERRA_SESSION_COOKIE || '').trim();
        return session
          ? { ok: true, headers: { Cookie: `sierra_sess=${session}` } }
          : { ok: false, error: NEEDS_KEY('SIERRA_SESSION_COOKIE') };
      }
      case 'postgrest':
        return supabaseUrl && supabaseKey
          ? { ok: true, headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } }
          : { ok: false, error: NEEDS_KEY(owner.keyEnv || 'SUPABASE_SERVICE_ROLE_KEY') };
      default:
        return { ok: false, error: `unknown auth class "${auth}"` };
    }
  }

  /**
   * GET one app endpoint the owner is allowed to call.
   * @returns {Promise<{ok:true, data:any, request:string}|{ok:false, error:string, request:string}>}
   */
  async function get(routePath, { query = null, auth = null } = {}) {
    assertReadOnly(READ_ONLY_METHOD);

    const declared = auth
      ? owner.endpoints.find((e) => e.path === routePath && e.auth === auth)
      : owner.endpoints.find((e) => e.path === routePath);
    if (!declared) {
      return record({
        kind: 'refused',
        request: `${READ_ONLY_METHOD} ${routePath}`,
        ok: false,
        error: `"${routePath}" is not in this owner's api_access; the roster is the permission`,
      });
    }
    if (declared.method !== READ_ONLY_METHOD) {
      return record({
        kind: 'refused',
        request: `${declared.method} ${routePath}`,
        ok: false,
        error: `the roster allows ${declared.method} ${routePath}; this client only issues GET`,
      });
    }

    const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
    const request = `${READ_ONLY_METHOD} ${routePath}${qs}`;
    const cred = credentialFor(declared.auth);
    if (!cred.ok) {
      return record({ kind: 'endpoint', request, ok: false, error: cred.error });
    }

    try {
      const res = await fetchImpl(`${baseUrl}${routePath}${qs}`, {
        method: READ_ONLY_METHOD,
        headers: { Accept: 'application/json', ...cred.headers },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
      }
      const data = await res.json();
      return record({ kind: 'endpoint', request, ok: true, data });
    } catch (err) {
      return record({ kind: 'endpoint', request, ok: false, error: String(err.message || err) });
    }
  }

  /**
   * Read rows from one table the owner is allowed to read, through PostgREST.
   * @returns {Promise<{ok:true, rows:object[], query:string}|{ok:false, error:string, query:string}>}
   */
  async function table(name, { select = 'id', filter = '', order = '', limit = null } = {}) {
    assertReadOnly(READ_ONLY_METHOD);

    if (!owner.tables.includes(name)) {
      return record({
        kind: 'refused',
        request: `GET ${name}`,
        ok: false,
        error: `table "${name}" is not in this owner's api_access.postgrest.tables`,
      });
    }

    const parts = [`select=${select}`];
    if (filter) parts.push(filter);
    if (order) parts.push(`order=${order}`);
    if (limit != null) parts.push(`limit=${limit}`);
    const qs = parts.join('&');
    const request = `GET ${name}?${qs}`;

    const cred = credentialFor('postgrest');
    if (!cred.ok) {
      return record({ kind: 'rows', request, ok: false, error: cred.error });
    }

    try {
      const res = await fetchImpl(`${supabaseUrl}/rest/v1/${name}?${qs}`, {
        method: READ_ONLY_METHOD,
        headers: { Accept: 'application/json', ...cred.headers },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
      }
      const data = await res.json();
      const rows = Array.isArray(data) ? data : [];
      return record({ kind: 'rows', request, ok: true, rows });
    } catch (err) {
      return record({ kind: 'rows', request, ok: false, error: String(err.message || err) });
    }
  }

  return {
    ownerId: owner.id,
    baseUrl,
    mode: supabaseUrl && supabaseKey ? 'postgrest' : 'public',
    trace,
    get,
    table,
  };
}
