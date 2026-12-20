import { createBrowserClient } from '@supabase/ssr'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
// The deploy provides NEXT_PUBLIC_SUPABASE_ANON_KEY (it is the publishable key).
// This read NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY alone, which is set nowhere, so the
// value was undefined at runtime and createBrowserClient() threw "supabaseKey is
// required" on the client - which is why /todos rendered an error boundary for every
// visitor while the server render was fine.
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

/**
 * Cookie-backed browser client (@supabase/ssr).
 *
 * Unlike the legacy localStorage clients (`lib/supabaseClient.ts` and
 * `@sierra-estates/db`'s `createLazyBrowserClient`), sessions are stored in
 * cookies, so Server Components using `utils/supabase/server` see the same
 * session and the proxy boundary can refresh it. New browser features that
 * rely on server-side session reads should use this client.
 */
export const createClient = () =>
  createBrowserClient(
    supabaseUrl!,
    supabaseKey!,
  )
